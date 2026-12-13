/**
 * Pure helpers of the release staging: the manifest that is published, and the
 * checks that a staged package holds only code of the open-source set.
 */
import type { OpenSourceConfig } from "./config";
import { isInside, type WorkspacePackage } from "./config";

interface SourceManifest {
  name: string;
  version: string;
  description?: string;
  keywords?: string[];
  license?: string;
  type?: string;
  sideEffects?: boolean;
  bin?: Record<string, string> | string;
  files?: string[];
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  publishConfig?: {
    access?: string;
    main?: string;
    types?: string;
    exports?: unknown;
  };
}

type Versions = Record<string, string>;

const DEPENDENCY_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/** `workspace:*` becomes `^<version>`, like `bun pm pack` and pnpm do. */
function resolveWorkspaceRanges(
  block: Record<string, string>,
  versions: Versions,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(block).map(([name, range]) => {
      if (!range.startsWith("workspace:")) return [name, range];
      const version = versions[name];
      if (!version) throw new Error(`${name} is not a workspace package`);
      const kind = range.slice("workspace:".length);
      return [name, kind === "~" ? `~${version}` : `^${version}`];
    }),
  );
}

/**
 * The manifest of the staged package: an allowlist of the source fields, the
 * `publishConfig` overrides for entry points (as pnpm applies them), the
 * repository facts from open-source.json, and no `"private"` flag, scripts or
 * dev dependencies.
 */
export function stagedManifest(
  source: SourceManifest,
  config: OpenSourceConfig,
  versions: Versions,
  /** The package's directory in the repository, for `repository.directory`. */
  directory: string,
): Record<string, unknown> {
  const manifest: Record<string, unknown> = {
    name: source.name,
    version: source.version,
    description: source.description,
    keywords: source.keywords,
    license: source.license,
    type: source.type,
    sideEffects: source.sideEffects,
    homepage: config.homepage,
    bugs: { url: config.bugs },
    repository: { ...config.repository, directory },
    bin: source.bin,
    main: source.publishConfig?.main,
    types: source.publishConfig?.types,
    exports: source.publishConfig?.exports,
    files: source.files,
    engines: source.engines,
  };
  for (const field of DEPENDENCY_FIELDS) {
    const block = source[field];
    if (block && Object.keys(block).length > 0) {
      manifest[field] = resolveWorkspaceRanges(block, versions);
    }
  }
  manifest.publishConfig = { access: "public", provenance: true };
  return Object.fromEntries(
    Object.entries(manifest).filter(([, value]) => value !== undefined),
  );
}

/** What a published file may never mention: workspace packages and paths outside the open-source set. */
export function outsideMarkers(
  workspaces: WorkspacePackage[],
  config: OpenSourceConfig,
): { label: string; pattern: RegExp }[] {
  const escapeRegex = (text: string) =>
    text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return workspaces
    .filter(
      (workspace) =>
        !config.units.some((unit) => isInside(workspace.dir, unit.path)),
    )
    .flatMap((workspace) => [
      {
        label: `package outside the open-source set ${workspace.name}`,
        pattern: new RegExp(`${escapeRegex(workspace.name)}(?![\\w-])`),
      },
      {
        label: `path outside the open-source set ${workspace.dir}`,
        pattern: new RegExp(
          `(?<![\\w-])${escapeRegex(workspace.dir)}(?![\\w-])`,
        ),
      },
    ]);
}

/** The markers found in `text`, for one staged file. */
export function findOutsideCode(
  text: string,
  markers: ReturnType<typeof outsideMarkers>,
): string[] {
  return markers
    .filter(({ pattern }) => pattern.test(text))
    .map((m) => m.label);
}

const RELATIVE_SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}(?:\/[^"']*)?)\2/g;

/**
 * Makes the relative specifiers of a declaration file explicit, as Node's ESM
 * resolution (`moduleResolution: nodenext`) requires: `./x` becomes `./x.js`
 * and `./x` that is a directory becomes `./x/index.js`. `exists` tells whether
 * a file (a path relative to the declaration file's directory) is in the
 * package. A specifier that matches neither is an error.
 */
export function explicitDeclarationImports(
  source: string,
  exists: (relativePath: string) => boolean,
): string {
  return source.replace(
    RELATIVE_SPECIFIER,
    (_match, lead: string, quote: string, specifier: string) => {
      if (/\.[cm]?js$|\.json$/.test(specifier)) return _match;
      const base = specifier.replace(/\/$/, "");
      const target = exists(`${base}.d.ts`)
        ? `${base}.js`
        : exists(`${base}/index.d.ts`)
          ? `${base}/index.js`
          : null;
      if (!target)
        throw new Error(`${specifier} does not resolve to a declaration file`);
      return `${lead}${quote}${target.startsWith(".") ? target : `./${target}`}${quote}`;
    },
  );
}

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(strings)
      : [];

const UNWANTED_FILES =
  /(^|\/)(src|tests?|fixtures|node_modules)\/|\.(test|e2e)\.|(^|\/)tsconfig[^/]*\.json$|\.map$/;

/**
 * Problems with the files `npm pack` would publish: the documents are there,
 * every entry point of the manifest exists, and no source, test or build
 * configuration slipped in.
 */
export function verifyPackedFiles(
  manifest: Record<string, unknown>,
  files: string[],
): string[] {
  const problems: string[] = [];
  const present = new Set(files);
  for (const required of [
    "package.json",
    "LICENSE",
    "README.md",
    "CHANGELOG.md",
  ]) {
    if (!present.has(required)) problems.push(`${required} is missing`);
  }
  const entries = [
    ...strings(manifest.main),
    ...strings(manifest.types),
    ...strings(manifest.bin),
    ...strings(manifest.exports),
  ];
  for (const entry of entries) {
    const file = entry.replace(/^\.\//, "");
    if (!present.has(file))
      problems.push(`entry point ${entry} is not in the package`);
  }
  for (const file of files) {
    if (UNWANTED_FILES.test(file))
      problems.push(`${file} should not be published`);
  }
  return problems;
}

/**
 * Checks the inputs a bundler read: every one must be inside the open-source
 * set or a third-party package. `cwd` is the build's working directory, and
 * `rootDir` the repository root; paths are made relative to the root.
 */
export function outsideInputs(
  inputs: string[],
  resolve: (input: string) => string,
  config: OpenSourceConfig,
): string[] {
  return inputs
    .map(resolve)
    .filter(
      (file) =>
        !file.split("/").includes("node_modules") &&
        !config.units.some((unit) => isInside(file, unit.path)),
    );
}
