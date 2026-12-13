import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_API_URL,
  DEFAULT_CDN_URL,
  DEFAULT_DASHBOARD_URL,
  ENV,
  PRODUCT,
} from "./defaults";
import { CliError, type Runtime } from "./runtime";

/** What `login` keeps in the user config file. */
export interface StoredConfig {
  apiKey?: string;
  organizationId?: string;
  apiUrl?: string;
  cdnUrl?: string;
  dashboardUrl?: string;
}

export interface Settings {
  apiUrl: string;
  cdnUrl: string;
  dashboardUrl: string;
  apiKey: string | undefined;
  organizationId: string | undefined;
}

/** Values from the command line that take part in resolving settings. */
export interface SettingFlags {
  "api-url"?: string | undefined;
  "cdn-url"?: string | undefined;
  "dashboard-url"?: string | undefined;
  organization?: string | undefined;
  "api-key"?: string | undefined;
}

function configDir(runtime: Pick<Runtime, "env">): string {
  const { env } = runtime;
  const explicit = env[ENV.configDir];
  if (explicit) return explicit;
  if (process.platform === "win32" && env.APPDATA) {
    return join(env.APPDATA, PRODUCT);
  }
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), PRODUCT);
}

const configPath = (runtime: Pick<Runtime, "env">) =>
  join(configDir(runtime), "config.json");

export async function readStoredConfig(
  runtime: Pick<Runtime, "env">,
): Promise<StoredConfig> {
  let raw: string;
  try {
    raw = await readFile(configPath(runtime), "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const stored: StoredConfig = {};
      for (const key of [
        "apiKey",
        "organizationId",
        "apiUrl",
        "cdnUrl",
        "dashboardUrl",
      ] as const) {
        const value = (parsed as Record<string, unknown>)[key];
        if (typeof value === "string" && value) stored[key] = value;
      }
      return stored;
    }
  } catch {
    // fall through
  }
  throw new CliError(
    "invalid_config",
    `${configPath(runtime)} is not valid JSON. Fix or delete it, then run \`${PRODUCT} login\` again.`,
  );
}

/** Writes the config file readable by the user only (directory 0700, file 0600). */
export async function writeStoredConfig(
  runtime: Pick<Runtime, "env">,
  config: StoredConfig,
): Promise<string> {
  const dir = configDir(runtime);
  const path = configPath(runtime);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  });
  // The mode of writeFile only applies to new files.
  await chmod(path, 0o600);
  return path;
}

/** Precedence: command line, then environment, then the stored file, then the defaults. */
export async function resolveSettings(
  runtime: Pick<Runtime, "env">,
  flags: SettingFlags,
): Promise<Settings> {
  const stored = await readStoredConfig(runtime);
  const { env } = runtime;
  return {
    apiUrl:
      flags["api-url"] || env[ENV.apiUrl] || stored.apiUrl || DEFAULT_API_URL,
    cdnUrl:
      flags["cdn-url"] || env[ENV.cdnUrl] || stored.cdnUrl || DEFAULT_CDN_URL,
    dashboardUrl:
      flags["dashboard-url"] ||
      env[ENV.dashboardUrl] ||
      stored.dashboardUrl ||
      DEFAULT_DASHBOARD_URL,
    // The environment variable overrides the stored key.
    apiKey: env[ENV.apiKey] || stored.apiKey,
    organizationId:
      flags.organization || env[ENV.organization] || stored.organizationId,
  };
}

export interface Credentials {
  apiKey: string;
  organizationId: string;
}

export function requireApiKey(settings: Settings): string {
  if (!settings.apiKey) {
    throw new CliError(
      "not_logged_in",
      `No API key. Run \`${PRODUCT} login\`, or set ${ENV.apiKey}.`,
    );
  }
  return settings.apiKey;
}
