/**
 * What every open-source unit must ship: its license (MIT text with the one
 * copyright holder from open-source.json, or Apache-2.0), a README and a
 * changelog, and for npm units the metadata that makes a clean package.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type OpenSourceConfig, type Unit, workspacePackages } from "./config";

export interface UnitProblem {
  unit: string;
  message: string;
}

export function mitLicense(config: OpenSourceConfig): string {
  return `MIT License

Copyright (c) ${config.copyrightYear} ${config.copyrightHolder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

const APACHE_COPYRIGHT =
  /^( *Copyright )(\[yyyy\] \[name of copyright owner\]|\d{4} .+)$/m;

/**
 * The Apache License 2.0 text with the copyright line of its appendix filled
 * from open-source.json. The rest of the text is kept as it is in the file.
 */
export function apacheLicense(
  current: string,
  config: OpenSourceConfig,
): string {
  return current.replace(
    APACHE_COPYRIGHT,
    (_match, lead: string) =>
      `${lead}${config.copyrightYear} ${config.copyrightHolder}`,
  );
}

/** The license file a unit must have; Apache's long text is taken from the file now. */
function expectedLicense(
  unit: Unit,
  current: string | null,
  config: OpenSourceConfig,
): string | null {
  if (unit.license === "MIT") return mitLicense(config);
  return current === null ? null : apacheLicense(current, config);
}

/** Writes the license file of every unit from open-source.json; returns the files changed. */
export function writeLicenses(
  root: string,
  config: OpenSourceConfig,
): string[] {
  const changed: string[] = [];
  for (const unit of config.units) {
    const file = path.join(root, unit.path, "LICENSE");
    const current = existsSync(file) ? readFileSync(file, "utf8") : null;
    const text = expectedLicense(unit, current, config);
    if (text === null || text === current) continue;
    writeFileSync(file, text);
    changed.push(path.join(unit.path, "LICENSE"));
  }
  return changed;
}

interface PackageJson {
  name?: string;
  version?: string;
  private?: boolean;
  description?: string;
  license?: string;
  files?: string[];
  engines?: { node?: string };
  publishConfig?: { access?: string };
}

export function checkUnits(
  root: string,
  config: OpenSourceConfig,
): UnitProblem[] {
  const problems: UnitProblem[] = [];
  for (const unit of config.units) {
    const add = (message: string) =>
      problems.push({ unit: unit.path, message });
    const dir = path.join(root, unit.path);
    for (const name of ["README.md", "CHANGELOG.md"]) {
      if (!existsSync(path.join(dir, name))) add(`${name} is missing`);
    }
    checkLicenseFile(dir, unit, config, add);
    const manifestPath = path.join(dir, "package.json");
    if (!existsSync(manifestPath)) {
      if (unit.kind === "npm") add("package.json is missing");
      continue;
    }
    const manifest = JSON.parse(
      readFileSync(manifestPath, "utf8"),
    ) as PackageJson;
    if (manifest.license !== unit.license) {
      add(
        `package.json license is "${manifest.license}", open-source.json says "${unit.license}"`,
      );
    }
    if (unit.kind === "npm") checkNpmManifest(manifest, add);
    else if (unit.kind !== "fixtures" && manifest.private !== true) {
      add("package.json must stay private: only npm units are published");
    }
  }
  return problems;
}

/**
 * Release safety: only the npm units can ever be published, and the Changesets
 * `ignore` list names every other workspace package, so a new package is never
 * versioned or published by accident.
 */
export function checkReleaseSafety(
  root: string,
  config: OpenSourceConfig,
): string[] {
  const problems: string[] = [];
  const npmDirs = new Set(
    config.units.filter((unit) => unit.kind === "npm").map((unit) => unit.path),
  );
  const others = workspacePackages(root).filter(
    (workspace) => !npmDirs.has(workspace.dir),
  );
  for (const workspace of others) {
    const manifest = JSON.parse(
      readFileSync(path.join(root, workspace.dir, "package.json"), "utf8"),
    ) as PackageJson;
    if (manifest.private !== true) {
      problems.push(`${workspace.dir}/package.json must be private`);
    }
  }
  const configFile = path.join(root, ".changeset/config.json");
  if (!existsSync(configFile))
    return [...problems, ".changeset/config.json is missing"];
  const { ignore = [] } = JSON.parse(readFileSync(configFile, "utf8")) as {
    ignore?: string[];
  };
  for (const workspace of others) {
    if (!ignore.includes(workspace.name)) {
      problems.push(`.changeset/config.json must ignore ${workspace.name}`);
    }
  }
  for (const name of ignore) {
    if (!others.some((workspace) => workspace.name === name)) {
      problems.push(
        `.changeset/config.json ignores ${name}, which is not a non-published workspace package`,
      );
    }
  }
  return problems;
}

function checkLicenseFile(
  dir: string,
  unit: Unit,
  config: OpenSourceConfig,
  add: (message: string) => void,
) {
  const file = path.join(dir, "LICENSE");
  if (!existsSync(file)) {
    add("LICENSE is missing");
    return;
  }
  const text = readFileSync(file, "utf8");
  if (
    unit.license === "Apache-2.0" &&
    (!text.includes("Apache License") || !text.includes("Version 2.0"))
  ) {
    add("LICENSE is not the Apache License 2.0");
  } else if (text !== expectedLicense(unit, text, config)) {
    add(
      `LICENSE differs from the ${unit.license} text for open-source.json (run \`bun run oss:licenses\`)`,
    );
  }
}

/**
 * The source manifest of an npm unit stays `private` for good: only the staged
 * copy that `bun run release:dry-run` builds can be published, and only when
 * open-source.json approves it (CONTRIBUTING.md, "Releasing").
 */
function checkNpmManifest(manifest: PackageJson, add: (m: string) => void) {
  if (manifest.private !== true) {
    add(
      'package.json must have "private": true (only the staged copy is published)',
    );
  }
  for (const field of ["name", "version", "description"] as const) {
    if (!manifest[field]) add(`package.json has no ${field}`);
  }
  if (!manifest.files?.length) add("package.json has no files list");
  if (!manifest.engines?.node) add("package.json has no engines.node");
  if (manifest.publishConfig?.access !== "public") {
    add('package.json needs publishConfig.access "public"');
  }
}
