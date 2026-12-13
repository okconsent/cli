/**
 * Builds the publishable form of every npm unit into `.release/<name>/` and
 * checks it: the source manifests keep `"private": true` and point at
 * TypeScript source, so what npm receives is assembled here: built `dist/`,
 * the docs, and a generated manifest. Runs under Bun.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type OpenSourceConfig, type Unit, workspacePackages } from "./config";
import {
  explicitDeclarationImports,
  findOutsideCode,
  outsideInputs,
  outsideMarkers,
  stagedManifest,
} from "./manifest";

export interface StagedPackage {
  unit: Unit;
  name: string;
  version: string;
  /** Absolute path of the staged directory. */
  dir: string;
  /** The manifest that is published. */
  manifest: Record<string, unknown>;
  /** Code that uses the package, compiled against its declarations. */
  consumer?: string;
}

const RELEASE_DIR = ".release";

/** Builds a unit into its staged directory and returns the files it read. */
export type Build = (context: BuildContext) => Promise<string[]>;

/** An npm unit's build, in `builds/<the unit's folder>.ts`. */
export interface UnitBuild {
  build: Build;
  /**
   * TypeScript that imports the published package as a user would, compiled
   * after staging; it may use what the consumers of the units staged before it
   * export.
   */
  consumer?: string;
}

export interface BuildContext {
  root: string;
  config: OpenSourceConfig;
  unitDir: string;
  /** Staged directory of this package. */
  outDir: string;
  /** Staged directories by unit path, for the packages built before this one. */
  staged: Map<string, string>;
}

const walkFiles = (dir: string, base = dir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory()
      ? walkFiles(full, base)
      : [path.relative(base, full).split(path.sep).join("/")];
  });

/** Rewrites the relative imports of every declaration file in `dist` to explicit `.js` paths. */
function makeImportsExplicit(dist: string) {
  for (const file of walkFiles(dist).filter((name) => name.endsWith(".d.ts"))) {
    const full = path.join(dist, file);
    const directory = path.dirname(full);
    writeFileSync(
      full,
      explicitDeclarationImports(readFileSync(full, "utf8"), (relative) =>
        existsSync(path.join(directory, relative)),
      ),
    );
  }
}

/**
 * Runs the repository's `tsc` to write declaration files for the given entry
 * points into `dist/`. With `followsWorkspace`, the entry points import another
 * workspace package (types only), which tsc follows to its source: the output
 * then holds that package's declarations too, and only this package's are kept.
 * The imports stay as they are, so consumers resolve them to the published
 * dependency.
 */
export function emitDeclarations(
  { root, unitDir, outDir }: BuildContext,
  entries: string[],
  followsWorkspace = false,
) {
  const file = path.join(unitDir, "tsconfig.release.json");
  const dist = path.join(outDir, "dist");
  const scratch = path.join(outDir, ".declarations");
  writeFileSync(
    file,
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: {
        noEmit: false,
        declaration: true,
        emitDeclarationOnly: true,
        rootDir: followsWorkspace ? ".." : "src",
        outDir: followsWorkspace ? scratch : dist,
      },
      include: [],
      files: entries,
    }),
  );
  try {
    execFileSync(
      path.join(root, "node_modules/.bin/tsc"),
      ["-p", "tsconfig.release.json"],
      { cwd: unitDir, stdio: "pipe" },
    );
    if (followsWorkspace) {
      cpSync(path.join(scratch, path.basename(unitDir), "src"), dist, {
        recursive: true,
      });
    }
    makeImportsExplicit(dist);
  } catch (error) {
    const output = (error as { stdout?: Buffer }).stdout?.toString() ?? "";
    throw new Error(`Declaration build failed for ${unitDir}:\n${output}`);
  } finally {
    rmSync(file, { force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Bundles Node entry points with esbuild, one self-contained file per entry
 * point, and returns every input file, relative to the repository root. (Bun's
 * bundler dropped the code of a re-export-only entry point of the schema, which
 * the smoke test caught.)
 */
export async function nodeBundle(
  { root, unitDir, outDir }: BuildContext,
  entries: string[],
  options: { external: boolean },
): Promise<string[]> {
  const result = await build({
    absWorkingDir: root,
    entryPoints: entries.map((entry) => path.join(unitDir, entry)),
    outdir: path.join(outDir, "dist"),
    outbase: path.join(unitDir, "src"),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    ...(options.external ? { packages: "external" as const } : {}),
    metafile: true,
    logLevel: "silent",
  });
  return Object.keys(result.metafile.inputs);
}

/**
 * The build of an npm unit, from `builds/<the unit's folder>.ts`: a repository
 * holds the builds of the units it has, and names no other.
 */
async function loadBuild(unitPath: string): Promise<UnitBuild> {
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "builds",
    `${path.basename(unitPath)}.ts`,
  );
  if (!existsSync(file)) throw new Error(`No build is defined for ${unitPath}`);
  // boundary: computed-load - one build module per unit, named by its folder
  return (await import(file)) as UnitBuild;
}

function copyFiles(unitDir: string, outDir: string, files: string[]) {
  for (const entry of files) {
    if (entry === "dist") continue;
    const from = path.join(unitDir, entry);
    if (existsSync(from))
      cpSync(from, path.join(outDir, entry), { recursive: true });
  }
}

export async function stageAll(
  root: string,
  config: OpenSourceConfig,
): Promise<StagedPackage[]> {
  const workspaces = workspacePackages(root);
  const versions: Record<string, string> = {};
  for (const workspace of workspaces) {
    const manifest = JSON.parse(
      readFileSync(path.join(root, workspace.dir, "package.json"), "utf8"),
    ) as { version: string };
    versions[workspace.name] = manifest.version;
  }
  const markers = outsideMarkers(workspaces, config);
  const releaseDir = path.join(root, RELEASE_DIR);
  rmSync(releaseDir, { recursive: true, force: true });
  const staged = new Map<string, string>();
  const result: StagedPackage[] = [];

  for (const unit of config.units.filter((u) => u.kind === "npm")) {
    const unitDir = path.join(root, unit.path);
    const source = JSON.parse(
      readFileSync(path.join(unitDir, "package.json"), "utf8"),
    ) as Parameters<typeof stagedManifest>[0];
    const outDir = path.join(releaseDir, path.basename(unit.path));
    mkdirSync(outDir, { recursive: true });
    const { build, consumer } = await loadBuild(unit.path);
    const inputs = await build({ root, config, unitDir, outDir, staged });
    const strays = outsideInputs(
      inputs,
      (input) => input.split(path.sep).join("/"),
      config,
    );
    if (strays.length > 0) {
      throw new Error(
        `${source.name}: the bundle was built from code outside the open-source set:\n  ${strays.join("\n  ")}`,
      );
    }
    copyFiles(unitDir, outDir, source.files ?? []);
    const manifest = stagedManifest(source, config, versions, unit.path);
    writeFileSync(
      path.join(outDir, "package.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    staged.set(unit.path, outDir);

    const leaks = walkFiles(outDir).flatMap((file) => {
      if (file === "LICENSE") return [];
      return findOutsideCode(
        readFileSync(path.join(outDir, file), "utf8"),
        markers,
      ).map((label) => `${file}: mentions ${label}`);
    });
    if (leaks.length > 0) {
      throw new Error(
        `${source.name} mentions code outside the open-source set:\n  ${leaks.join("\n  ")}`,
      );
    }
    result.push({
      unit,
      name: source.name,
      version: source.version,
      dir: outDir,
      manifest,
      ...(consumer ? { consumer } : {}),
    });
  }
  return result;
}

export interface PackedFile {
  path: string;
  size: number;
}

/** `npm pack --dry-run --json`: the tarball's file list, nothing written. */
export function packDryRun(pkg: StagedPackage): PackedFile[] {
  const output = execFileSync(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    { cwd: pkg.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const [entry] = JSON.parse(output) as { files: PackedFile[] }[];
  if (!entry) throw new Error(`npm pack produced no result for ${pkg.name}`);
  return entry.files;
}

/**
 * Installs the staged packages into a scratch directory the way a consumer has
 * them (third-party dependencies linked from the repository's install) and
 * loads every entry point; runs the CLI. Returns what failed.
 */
export function smokeTest(root: string, staged: StagedPackage[]): string[] {
  const problems: string[] = [];
  const scratch = path.join(root, RELEASE_DIR, ".smoke");
  const modules = path.join(scratch, "node_modules");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(modules, { recursive: true });
  const own = new Set(staged.map((pkg) => pkg.name));
  for (const pkg of staged) {
    const target = path.join(modules, ...pkg.name.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(pkg.dir, target, { recursive: true });
    const require = createRequire(
      path.join(root, pkg.unit.path, "package.json"),
    );
    const dependencies = (pkg.manifest.dependencies ?? {}) as Record<
      string,
      string
    >;
    for (const dependency of Object.keys(dependencies)) {
      if (own.has(dependency)) continue;
      const link = path.join(modules, ...dependency.split("/"));
      if (existsSync(link)) continue;
      mkdirSync(path.dirname(link), { recursive: true });
      symlinkSync(
        path.dirname(require.resolve(`${dependency}/package.json`)),
        link,
        "dir",
      );
    }
  }
  for (const pkg of staged) {
    const exportsMap = (pkg.manifest.exports ?? {}) as Record<string, unknown>;
    const entries = Object.entries(exportsMap)
      .filter(([, value]) => typeof value === "object")
      .map(([key]) => pkg.name + key.slice(1));
    for (const specifier of entries) {
      try {
        execFileSync(
          "node",
          [
            "--input-type=module",
            "-e",
            `await import(${JSON.stringify(specifier)})`,
          ],
          { cwd: scratch, stdio: "pipe" },
        );
      } catch (error) {
        const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim();
        problems.push(
          `${specifier} does not load: ${stderr?.split("\n")[0] ?? error}`,
        );
      }
    }
    const bin = pkg.manifest.bin as Record<string, string> | undefined;
    for (const file of Object.values(bin ?? {})) {
      try {
        execFileSync(
          "node",
          [path.join(modules, ...pkg.name.split("/"), file), "--version"],
          { cwd: scratch, stdio: "pipe" },
        );
      } catch (error) {
        problems.push(`${pkg.name}: ${file} --version fails: ${error}`);
      }
    }
  }
  // The consumers of the staged units, in the order they were staged.
  const consumer = staged.flatMap((pkg) => pkg.consumer ?? []).join("\n");
  if (consumer) problems.push(...typecheckConsumer(root, scratch, consumer));
  rmSync(scratch, { recursive: true, force: true });
  return problems;
}

/**
 * Compiles a small TypeScript consumer of the staged packages (declaration
 * files checked, not skipped) with both module resolutions a consumer may use.
 */
function typecheckConsumer(
  root: string,
  scratch: string,
  consumer: string,
): string[] {
  const problems: string[] = [];
  writeFileSync(path.join(scratch, "package.json"), '{"type":"module"}\n');
  writeFileSync(path.join(scratch, "consumer.ts"), consumer);
  for (const [name, options] of Object.entries({
    nodenext: { module: "nodenext", moduleResolution: "nodenext" },
    bundler: { module: "esnext", moduleResolution: "bundler" },
  })) {
    writeFileSync(
      path.join(scratch, `tsconfig.${name}.json`),
      JSON.stringify({
        compilerOptions: {
          ...options,
          target: "es2022",
          lib: ["es2022", "dom"],
          types: [],
          strict: true,
          skipLibCheck: false,
          noEmit: true,
        },
        files: ["consumer.ts"],
      }),
    );
    try {
      execFileSync(
        path.join(root, "node_modules/.bin/tsc"),
        ["-p", `tsconfig.${name}.json`],
        { cwd: scratch, stdio: "pipe" },
      );
    } catch (error) {
      const output = (error as { stdout?: Buffer }).stdout?.toString().trim();
      problems.push(
        `TypeScript consumer (${name}) does not compile:\n${output}`,
      );
    }
  }
  return problems;
}
