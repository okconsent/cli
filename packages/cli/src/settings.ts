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

/**
 * A browser sign-in request waiting for its owner, as the API answered its
 * start, kept until it is collected or ends. Its organization and address are
 * the API's, never this computer's.
 */
export interface PendingSignIn {
  requestId: string;
  code: string;
  url: string;
  expiresAt: string;
  interval: number;
  /** The organization the API stored for the request; `null`: the owner chooses one when allowing it. */
  organizationId: string | null;
  /** The API address the API stored for the request: it is collected there. */
  apiUrl: string;
  /** When the API allows the next collection after the last one. */
  nextPollAt?: string;
}

/** What `login` keeps in the user config file. */
export interface StoredConfig {
  apiKey?: string;
  organizationId?: string;
  apiUrl?: string;
  cdnUrl?: string;
  dashboardUrl?: string;
  /**
   * The waiting sign-in. Its earlier form (`pendingSignIn`, which kept this
   * computer's organization and address instead of the API's) is never read.
   */
  signIn?: PendingSignIn;
}

/** Where the API key a command uses came from. */
export type ApiKeySource = "flag" | "env" | "stored";

export interface Settings {
  apiUrl: string;
  cdnUrl: string;
  dashboardUrl: string;
  apiKey: string | undefined;
  apiKeySource: ApiKeySource | undefined;
  organizationId: string | undefined;
}

/** Values from the command line that take part in resolving settings. */
export interface SettingFlags {
  organization?: string | undefined;
  "api-key"?: string | undefined;
}

/** API addresses are compared without trailing slashes. */
export function sameApiUrl(a: string, b: string): boolean {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

/**
 * A stored key is sent only to the API address it was stored for: its stored
 * `apiUrl`, or the default when none was kept.
 */
export function storedKeyMatchesAddress(
  stored: StoredConfig,
  apiUrl: string,
): boolean {
  return sameApiUrl(stored.apiUrl ?? DEFAULT_API_URL, apiUrl);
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

export const storedConfigPath = (runtime: Pick<Runtime, "env">) =>
  join(configDir(runtime), "config.json");

const pendingSignInOf = (value: unknown): PendingSignIn | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const text = (name: string) =>
    typeof record[name] === "string" && record[name] !== ""
      ? (record[name] as string)
      : undefined;
  const requestId = text("requestId");
  const code = text("code");
  const url = text("url");
  const expiresAt = text("expiresAt");
  const apiUrl = text("apiUrl");
  // What the API stored: an organization, or `null` for none, never left out.
  const organizationId =
    record.organizationId === null ? null : text("organizationId");
  const nextPollAt = text("nextPollAt");
  const interval = record.interval;
  if (
    !requestId ||
    !code ||
    !url ||
    !expiresAt ||
    !apiUrl ||
    organizationId === undefined ||
    typeof interval !== "number" ||
    !Number.isFinite(interval) ||
    interval <= 0
  ) {
    return undefined;
  }
  return {
    requestId,
    code,
    url,
    expiresAt,
    interval,
    organizationId,
    apiUrl,
    ...(nextPollAt ? { nextPollAt } : {}),
  };
};

export async function readStoredConfig(
  runtime: Pick<Runtime, "env">,
): Promise<StoredConfig> {
  let raw: string;
  try {
    raw = await readFile(storedConfigPath(runtime), "utf8");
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
      const signIn = pendingSignInOf(
        (parsed as Record<string, unknown>).signIn,
      );
      if (signIn) stored.signIn = signIn;
      return stored;
    }
  } catch {
    // fall through
  }
  throw new CliError(
    "invalid_config",
    `${storedConfigPath(runtime)} is not valid JSON. Fix or delete it, then run \`${PRODUCT} login\` again.`,
  );
}

/** Writes the config file readable by the user only (directory 0700, file 0600). */
export async function writeStoredConfig(
  runtime: Pick<Runtime, "env">,
  config: StoredConfig,
): Promise<string> {
  const dir = configDir(runtime);
  const path = storedConfigPath(runtime);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  });
  // The mode of writeFile only applies to new files.
  await chmod(path, 0o600);
  return path;
}

/**
 * Precedence: command line, then environment, then the stored file, then the
 * defaults. The API, CDN and dashboard addresses have no flag: only our own
 * tests' variables change them.
 */
export async function resolveSettings(
  runtime: Pick<Runtime, "env">,
  flags: SettingFlags,
): Promise<Settings> {
  const stored = await readStoredConfig(runtime);
  const { env } = runtime;
  const apiUrl = env[ENV.apiUrl] || stored.apiUrl || DEFAULT_API_URL;
  const storedKeyUsable =
    Boolean(stored.apiKey) && storedKeyMatchesAddress(stored, apiUrl);
  const apiKey =
    flags["api-key"] ||
    env[ENV.apiKey] ||
    (storedKeyUsable ? stored.apiKey : undefined);
  const apiKeySource: ApiKeySource | undefined = flags["api-key"]
    ? "flag"
    : env[ENV.apiKey]
      ? "env"
      : storedKeyUsable
        ? "stored"
        : undefined;
  return {
    apiUrl,
    cdnUrl: env[ENV.cdnUrl] || stored.cdnUrl || DEFAULT_CDN_URL,
    dashboardUrl:
      env[ENV.dashboardUrl] || stored.dashboardUrl || DEFAULT_DASHBOARD_URL,
    apiKey,
    apiKeySource,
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
      `No access to OKConsent. Run \`${PRODUCT} login\` and send the owner the link it prints.`,
    );
  }
  return settings.apiKey;
}
