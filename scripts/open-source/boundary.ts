/**
 * The open-source boundary: an open-source unit depends only on open-source
 * code (CONTRIBUTING.md). Checked for every file of every unit, including
 * tests, scripts and build configurations:
 *
 * - an import of a workspace package outside the open-source set, or of a
 *   path outside it, fails;
 * - `package.json` dependencies on workspace packages outside the set fail,
 *   and so do relative paths in scripts that leave the set;
 * - `tsconfig` files may extend only inside the set (or the shared base) and
 *   may not reference or map paths outside it;
 * - an import of an open-source workspace package that the importing
 *   package.json does not declare fails (it would break once published);
 * - a module load whose target is not a string literal fails, because it
 *   cannot be checked.
 *
 * Paths that tests read at run time (`new URL("../catalog", import.meta.url)`)
 * are reported as warnings: they are data, not imports, but they tie the unit
 * to files outside the set.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  type OpenSourceConfig,
  type Unit,
  unitOf,
  type WorkspacePackage,
  workspacePackages,
} from "./config";
import {
  isScannable,
  parseJsonc,
  type ReferenceKind,
  scanSource,
} from "./source-scan";

export interface Finding {
  file: string;
  line?: number;
  rule:
    | "outside-package"
    | "outside-set"
    | "undeclared-dependency"
    | "unresolvable"
    | "outside-dependency"
    | "outside-script-path"
    | "tsconfig"
    | "data-reference";
  message: string;
}

export interface BoundaryResult {
  violations: Finding[];
  warnings: Finding[];
  scannedFiles: number;
}

/** Directories that hold generated or installed files, never source. */
const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  ".svelte-kit",
  ".astro",
  ".next",
  ".nuxt",
  ".output",
  ".react-router",
  ".release",
  "coverage",
  "playwright-report",
  "test-results",
  "vendor",
  ".git",
]);

/** Shared files at the repository root that open-source units may extend. */
const SHARED_ROOT_FILES = new Set(["tsconfig.base.json"]);

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const posix = (value: string) => value.split(path.sep).join("/");

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) {
        yield* walk(path.join(dir, entry.name));
      }
    } else if (entry.isFile()) yield path.join(dir, entry.name);
  }
}

/** `@scope/name/sub` → `@scope/name`; `name/sub` → `name`; relative paths → null. */
function packageNameOf(specifier: string): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return null;
  const parts = specifier.split("/");
  return parts.slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

interface Manifest {
  name?: string;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

const readManifest = (file: string): Manifest =>
  JSON.parse(readFileSync(file, "utf8")) as Manifest;

function declaredDependencies(manifest: Manifest): Set<string> {
  const names = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    const block = manifest[field] as Record<string, string> | undefined;
    for (const name of Object.keys(block ?? {})) names.add(name);
  }
  return names;
}

export function checkBoundary(
  root: string,
  config: OpenSourceConfig,
): BoundaryResult {
  const workspaces = workspacePackages(root);
  const byName = new Map<string, WorkspacePackage>(
    workspaces.map((workspace) => [workspace.name, workspace]),
  );
  const isOpenDir = (dir: string) => unitOf(config, dir) !== undefined;
  const violations: Finding[] = [];
  const warnings: Finding[] = [];
  let scannedFiles = 0;

  const relative = (file: string) => posix(path.relative(root, file));

  /** Nearest package.json at or above the file, within its unit. */
  const nearestManifest = (file: string, unit: Unit) => {
    let dir = path.dirname(file);
    const stop = path.join(root, unit.path);
    for (;;) {
      const candidate = path.join(dir, "package.json");
      if (existsSync(candidate)) return candidate;
      if (dir === stop || dir === root) return null;
      dir = path.dirname(dir);
    }
  };

  /** Where a relative reference lands, as a path relative to the root. */
  const landing = (from: string, specifier: string) =>
    posix(path.relative(root, path.resolve(path.dirname(from), specifier)));

  const checkSpecifier = (
    file: string,
    unit: Unit,
    given: string,
    line: number,
    kind: ReferenceKind,
  ) => {
    const where = { file: relative(file), line };
    // A glob pattern is judged by the directory it starts in: every file it can
    // match lies below it.
    let specifier = given;
    if (kind === "glob") {
      const pattern = given.replace(/^!/, "");
      if (!pattern.startsWith(".")) {
        violations.push({
          ...where,
          rule: "outside-set",
          message: `glob "${given}" does not start with a relative directory, so it cannot be verified`,
        });
        return;
      }
      specifier = pattern.split(/[*?[{(]/)[0] as string;
    }
    if (specifier.startsWith("node:") || specifier.startsWith("bun:")) return;
    if (specifier.startsWith("file:") || specifier.startsWith("/")) {
      if (kind === "url") return;
      violations.push({
        ...where,
        rule: "outside-set",
        message: `absolute path "${specifier}" cannot be verified`,
      });
      return;
    }
    if (specifier.startsWith(".")) {
      const target = landing(file, specifier);
      if (isOpenDir(target)) return;
      if (kind === "url") {
        warnings.push({
          ...where,
          rule: "data-reference",
          message: `reads "${target || "(the repository root)"}", outside the open-source set`,
        });
        return;
      }
      violations.push({
        ...where,
        rule: "outside-set",
        message: `"${specifier}" resolves to ${target || "the repository root"}, outside the open-source set`,
      });
      return;
    }
    const name = packageNameOf(specifier);
    if (!name) return;
    const workspace = byName.get(name);
    if (!workspace) return; // external package or builtin
    if (!isOpenDir(workspace.dir)) {
      violations.push({
        ...where,
        rule: "outside-package",
        message: `imports "${specifier}", outside the open-source set (${workspace.dir})`,
      });
      return;
    }
    const manifestPath = nearestManifest(file, unit);
    const manifest = manifestPath ? readManifest(manifestPath) : null;
    if (manifest?.name === name) return; // self-import
    if (!manifest || !declaredDependencies(manifest).has(name)) {
      violations.push({
        ...where,
        rule: "undeclared-dependency",
        message: `imports "${specifier}" but ${manifestPath ? relative(manifestPath) : unit.path} does not declare ${name}`,
      });
    }
  };

  const checkPackageJson = (file: string) => {
    const manifest = readManifest(file);
    const where = { file: relative(file) };
    for (const field of DEPENDENCY_FIELDS) {
      const block = manifest[field] as Record<string, string> | undefined;
      for (const [name, version] of Object.entries(block ?? {})) {
        const workspace = byName.get(name);
        if (workspace && !isOpenDir(workspace.dir)) {
          violations.push({
            ...where,
            rule: "outside-dependency",
            message: `${field} lists ${name}, outside the open-source set (${workspace.dir})`,
          });
        }
        // An alias (`npm:@scope/name@1`) can hide the real package.
        const aliased = version.startsWith("npm:")
          ? byName.get(
              packageNameOf(version.slice(4).replace(/@[^/@]*$/, "")) ?? "",
            )
          : undefined;
        if (aliased && !isOpenDir(aliased.dir)) {
          violations.push({
            ...where,
            rule: "outside-dependency",
            message: `${field} aliases ${name} to ${aliased.name}, outside the open-source set (${aliased.dir})`,
          });
        }
        // A path dependency (`file:../x`) reaches code by directory.
        const local = /^(?:file|link|portal):(.*)$/.exec(version)?.[1];
        if (local !== undefined && !isOpenDir(landing(file, local))) {
          violations.push({
            ...where,
            rule: "outside-dependency",
            message: `${field} lists ${name} as "${version}", outside the open-source set`,
          });
        }
      }
    }
    for (const [script, command] of Object.entries(manifest.scripts ?? {})) {
      for (const token of command.split(/\s+/)) {
        if (!/^\.\.?\//.test(token)) continue;
        const target = landing(file, token);
        if (!isOpenDir(target)) {
          violations.push({
            ...where,
            rule: "outside-script-path",
            message: `script "${script}" uses "${token}", outside the open-source set`,
          });
        }
      }
    }
  };

  const checkTsconfig = (file: string) => {
    const where = { file: relative(file) };
    let config: {
      extends?: string | string[];
      references?: { path: string }[];
      compilerOptions?: { paths?: Record<string, string[]> };
    };
    try {
      config = parseJsonc(readFileSync(file, "utf8")) as typeof config;
    } catch {
      violations.push({
        ...where,
        rule: "tsconfig",
        message: "cannot be parsed, so its paths cannot be checked",
      });
      return;
    }
    const targets: string[] = [
      ...[config.extends ?? []].flat(),
      ...(config.references ?? []).map((reference) => reference.path),
      ...Object.values(config.compilerOptions?.paths ?? {}).flat(),
    ];
    for (const target of targets) {
      if (!target.startsWith(".")) {
        // `extends` may name a package; one outside the open-source set is not allowed.
        const workspace = byName.get(packageNameOf(target) ?? "");
        if (workspace && !isOpenDir(workspace.dir)) {
          violations.push({
            ...where,
            rule: "tsconfig",
            message: `"${target}" is outside the open-source set (${workspace.dir})`,
          });
        }
        continue;
      }
      const resolved = landing(file, target);
      if (isOpenDir(resolved) || SHARED_ROOT_FILES.has(resolved)) continue;
      violations.push({
        ...where,
        rule: "tsconfig",
        message: `"${target}" resolves to ${resolved || "the repository root"}, outside the open-source set`,
      });
    }
  };

  for (const unit of config.units) {
    const unitDir = path.join(root, unit.path);
    if (!existsSync(unitDir) || !statSync(unitDir).isDirectory()) {
      violations.push({
        file: unit.path,
        rule: "outside-set",
        message: "listed in open-source.json but does not exist",
      });
      continue;
    }
    for (const file of walk(unitDir)) {
      const base = path.basename(file);
      if (base === "package.json") {
        scannedFiles++;
        checkPackageJson(file);
      } else if (/^tsconfig(\..+)?\.json$/.test(base)) {
        scannedFiles++;
        checkTsconfig(file);
      } else if (isScannable(path.extname(file))) {
        scannedFiles++;
        const scan = scanSource(readFileSync(file, "utf8"), path.extname(file));
        for (const reference of scan.references) {
          checkSpecifier(
            file,
            unit,
            reference.specifier,
            reference.line,
            reference.kind,
          );
        }
        for (const item of scan.unresolvable) {
          violations.push({
            file: relative(file),
            line: item.line,
            rule: "unresolvable",
            message: `module load with a computed target cannot be checked: ${item.text}`,
          });
        }
      }
    }
  }
  return { violations, warnings, scannedFiles };
}

export function formatFinding(finding: Finding): string {
  const location = finding.line
    ? `${finding.file}:${finding.line}`
    : finding.file;
  return `${location}  [${finding.rule}] ${finding.message}`;
}
