/**
 * The open-source tooling. Run from the repository root with Bun:
 *
 *   bun scripts/open-source.ts check      boundary, licenses, release safety (part of `bun run check`)
 *   bun scripts/open-source.ts licenses   write the MIT LICENSE files from open-source.json
 *   bun scripts/open-source.ts dry-run    stage every npm package, verify it, `npm pack --dry-run`
 *   bun scripts/open-source.ts publish    what the release workflow runs: a dry run, and a real
 *                                         publish only when every gate in publish.ts is open
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkBoundary, formatFinding } from "./open-source/boundary";
import { loadConfig } from "./open-source/config";
import { verifyPackedFiles } from "./open-source/manifest";
import { publishPlan } from "./open-source/publish";
import { packDryRun, smokeTest, stageAll } from "./open-source/stage";
import {
  checkReleaseSafety,
  checkUnits,
  writeLicenses,
} from "./open-source/units";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = loadConfig(root);

function check(): number {
  const boundary = checkBoundary(root, config);
  const problems = [
    ...checkUnits(root, config).map((p) => `${p.unit}: ${p.message}`),
    ...checkReleaseSafety(root, config),
  ];
  for (const warning of boundary.warnings) {
    console.warn(`warning ${formatFinding(warning)}`);
  }
  for (const violation of boundary.violations) {
    console.error(`error   ${formatFinding(violation)}`);
  }
  for (const problem of problems) console.error(`error   ${problem}`);
  const failures = boundary.violations.length + problems.length;
  if (failures > 0) {
    console.error(
      `\nOpen-source check failed: ${failures} problem(s). Open-source code may depend only on open-source code (CONTRIBUTING.md).`,
    );
    return 1;
  }
  console.log(
    `Open-source check passed: ${boundary.scannedFiles} files in ${config.units.length} units (${config.units.map((unit) => unit.path).join(", ")}) import only open-source code` +
      (boundary.warnings.length > 0
        ? ` (${boundary.warnings.length} data reference(s) to files outside the open-source set, see above).`
        : "."),
  );
  return 0;
}

async function dryRun() {
  const staged = await stageAll(root, config);
  let failed = false;
  for (const pkg of staged) {
    const files = packDryRun(pkg);
    console.log(`\n${pkg.name}@${pkg.version}  (${files.length} files)`);
    for (const file of files)
      console.log(`  ${String(file.size).padStart(8)}  ${file.path}`);
    const problems = verifyPackedFiles(
      pkg.manifest,
      files.map((file) => file.path),
    );
    for (const problem of problems)
      console.error(`error   ${pkg.name}: ${problem}`);
    if (problems.length > 0) failed = true;
  }
  const smoke = smokeTest(root, staged);
  for (const problem of smoke) console.error(`error   ${problem}`);
  if (failed || smoke.length > 0) process.exit(1);
  console.log(
    `\nDry run passed: ${staged.map((pkg) => `${pkg.name}@${pkg.version}`).join(", ")} staged in .release/, each built only from open-source code (the CLI bundles the schema), every entry point loads. Nothing was published.`,
  );
  return staged;
}

function isPublished(name: string, version: string): boolean {
  try {
    execFileSync("npm", ["view", `${name}@${version}`, "version"], {
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

async function publish() {
  const staged = await dryRun();
  const plan = publishPlan(
    config,
    staged.map((pkg) => ({
      name: pkg.name,
      version: pkg.version,
      unitPath: pkg.unit.path,
      workspaceDependencies: Object.keys(
        (pkg.manifest.dependencies ?? {}) as Record<string, string>,
      ).flatMap((name) => {
        const dependency = staged.find((item) => item.name === name);
        return dependency ? [{ name, version: dependency.version }] : [];
      }),
    })),
    process.env,
    isPublished,
  );
  for (const decision of plan) {
    const label = `${decision.name}@${decision.version}`;
    if (decision.action === "skip") {
      console.log(`Not publishing ${label}: ${decision.reason}`);
      continue;
    }
    const pkg = staged.find((item) => item.name === decision.name);
    if (!pkg) throw new Error(`${label} was not staged`);
    execFileSync(
      "npm",
      ["publish", pkg.dir, "--access", "public", "--provenance"],
      {
        stdio: "inherit",
      },
    );
    execFileSync("git", ["tag", label], { cwd: root });
    console.log(`New tag: ${label}`);
  }
}

const command = process.argv[2];
switch (command) {
  case "check":
    process.exit(check());
    break;
  case "licenses": {
    const changed = writeLicenses(root, config);
    console.log(
      changed.length > 0
        ? `Wrote ${changed.join(", ")}`
        : "LICENSE files are up to date.",
    );
    break;
  }
  case "dry-run":
    await dryRun();
    break;
  case "publish":
    await publish();
    break;
  default:
    console.error(
      `Usage: bun ${path.relative(process.cwd(), fileURLToPath(import.meta.url))} check | licenses | dry-run | publish`,
    );
    process.exit(1);
}
