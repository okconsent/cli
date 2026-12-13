import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli";
import type { Runtime } from "../runtime";
import { type MockApi, ORGANIZATION } from "./mock-api";

export const API_KEY = "okc_test_key";
export const CDN = "https://cdn.test";
const DASHBOARD = "https://app.test";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  /** Parsed `stdout` when it is JSON. */
  json: Record<string, unknown>;
}

const temporary: string[] = [];

export async function makeTempDir(prefix = "okc-cli-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporary.push(dir);
  return dir;
}

export async function cleanupTempDirs(): Promise<void> {
  await Promise.all(
    temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
}

/** Copies a test site to a temporary directory, without installed dependencies. */
export async function copyTestSite(name: string): Promise<string> {
  const target = await makeTempDir(`okc-site-${name}-`);
  await cp(new URL(`../../../../test-sites/${name}`, import.meta.url), target, {
    recursive: true,
    filter: (source) => !source.includes("node_modules"),
  });
  return target;
}

/** Copies a consent-tool fixture project (`fixtures/consent-tools/<name>`) to a temporary directory. */
export async function copyFixture(name: string): Promise<string> {
  const target = await makeTempDir(`okc-fixture-${name}-`);
  await cp(
    new URL(`../../fixtures/consent-tools/${name}`, import.meta.url),
    target,
    { recursive: true },
  );
  return target;
}

export interface RunOptions {
  api: MockApi;
  cwd: string;
  configDir: string;
  env?: Record<string, string | undefined>;
  answers?: string[];
  sleeps?: number[];
}

/** Runs the CLI against the mock API, with the key and addresses the tests share. */
export async function runCli(
  argv: string[],
  options: RunOptions,
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";
  const answers = [...(options.answers ?? [])];
  const runtime: Runtime = {
    env: {
      OKCONSENT_CONFIG_DIR: options.configDir,
      OKCONSENT_API_URL: options.api.url,
      OKCONSENT_CDN_URL: CDN,
      OKCONSENT_DASHBOARD_URL: DASHBOARD,
      OKCONSENT_API_KEY: API_KEY,
      OKCONSENT_ORGANIZATION: ORGANIZATION,
      ...options.env,
    },
    cwd: options.cwd,
    fetch,
    sleep: async (ms) => {
      options.sleeps?.push(ms);
    },
    pollIntervalMs: 1000,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    prompt: async () => answers.shift(),
  };
  const code = await run(argv, runtime);
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    // text output
  }
  return { code, stdout, stderr, json };
}
