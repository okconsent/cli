import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

type UnitKind = "npm" | "skill" | "template" | "plugin" | "fixtures";
type LicenseId = "MIT" | "Apache-2.0";

/** One open-source part of the repository: a directory with its own license. */
export interface Unit {
  /** Directory relative to the repository root. */
  path: string;
  kind: UnitKind;
  license: LicenseId;
  /**
   * npm units only. Publishing is skipped until this is true (and the release
   * workflow has an NPM_TOKEN); see CONTRIBUTING.md, "Releasing".
   */
  publishApproved?: boolean;
}

export interface OpenSourceConfig {
  copyrightHolder: string;
  copyrightYear: number;
  repository: { type: string; url: string };
  homepage: string;
  bugs: string;
  units: Unit[];
}

export function loadConfig(root: string): OpenSourceConfig {
  const file = path.join(root, "open-source.json");
  return JSON.parse(readFileSync(file, "utf8")) as OpenSourceConfig;
}

export interface WorkspacePackage {
  name: string;
  /** Directory relative to the repository root, with forward slashes. */
  dir: string;
}

/** The workspace packages named by the root `workspaces` globs (`dir/*`). */
export function workspacePackages(root: string): WorkspacePackage[] {
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as { workspaces?: string[] };
  const result: WorkspacePackage[] = [];
  for (const glob of manifest.workspaces ?? []) {
    const parent = glob.replace(/\/\*$/, "");
    const parentDir = path.join(root, parent);
    if (!existsSync(parentDir)) continue;
    for (const entry of readdirSync(parentDir).sort()) {
      const manifestPath = path.join(parentDir, entry, "package.json");
      if (!existsSync(manifestPath)) continue;
      const name = (
        JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: string }
      ).name;
      if (name) result.push({ name, dir: `${parent}/${entry}` });
    }
  }
  return result;
}

/** True when `dir` (relative, forward slashes) is the unit's directory or inside it. */
export function isInside(dir: string, unitPath: string): boolean {
  return dir === unitPath || dir.startsWith(`${unitPath}/`);
}

export function unitOf(
  config: OpenSourceConfig,
  dir: string,
): Unit | undefined {
  return config.units.find((unit) => isInside(dir, unit.path));
}
