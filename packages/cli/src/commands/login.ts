import { type AgentSignInKey, ApiClient } from "../api";
import { DEFAULT_API_URL, ENV, PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  readStoredConfig,
  resolveSettings,
  type SettingFlags,
  type Settings,
  type StoredConfig,
  sameApiUrl,
  storedConfigPath,
  storedKeyMatchesAddress,
  writeStoredConfig,
} from "../settings";
import { type Args, flag, settingFlags } from "./shared";
import {
  loginRestartCommand,
  type NamedNow,
  pendingSignInOf,
  SIGN_IN_WAIT_DEFAULT_SECONDS,
  signInMismatch,
  signInPendingError,
  signInPrompt,
  waitForSignIn,
} from "./sign-in";

/** The organization and API address this run names by flag or environment. */
function namedNow(runtime: Runtime, flags: SettingFlags): NamedNow {
  const fromEnv = runtime.env[ENV.organization];
  const organization = flags.organization
    ? { id: flags.organization, from: "--organization" }
    : fromEnv
      ? { id: fromEnv, from: ENV.organization }
      : undefined;
  const apiUrl = runtime.env[ENV.apiUrl];
  return {
    ...(organization ? { organization } : {}),
    ...(apiUrl ? { apiUrl } : {}),
  };
}

function organizationMismatch(
  organizationId: string,
  explicit: string,
): CliError {
  return new CliError(
    "organization_mismatch",
    `This API key belongs to organization ${organizationId}, not ${explicit}.`,
    { organizationId },
  );
}

function withoutPendingSignIn(stored: StoredConfig): StoredConfig {
  const next = { ...stored };
  delete next.signIn;
  return next;
}

/** Stores the API address a key or waiting request belongs to; the default is not written. */
function setStoredApiAddress(next: StoredConfig, apiUrl: string): void {
  if (sameApiUrl(apiUrl, DEFAULT_API_URL)) delete next.apiUrl;
  else next.apiUrl = apiUrl;
}

async function organizationName(
  runtime: Runtime,
  settings: Settings,
  apiKey: string,
  organizationId: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (signal.aborted) return null;
  try {
    const organization = await new ApiClient(
      settings,
      { apiKey, organizationId },
      runtime,
    ).get<{ id: string; name?: string }>("", undefined, signal);
    return organization.name ?? null;
  } catch {
    // The key is stored already; naming the organization is a nicety.
    return null;
  }
}

/**
 * Stores an API key and the organization it belongs to. A key comes from
 * `--api-key` or `OKCONSENT_API_KEY`; without one, a working stored key stops
 * the command unless `--new` asks for a new sign-in. Otherwise it starts a
 * browser sign-in: the owner allows a link and code in the dashboard, and a
 * later run collects the key from it. The key name is printed, never the key.
 */
export async function login(runtime: Runtime, args: Args): Promise<Outcome> {
  const flags = settingFlags(args);
  const now = () => runtime.now?.() ?? Date.now();
  const deadline = now() + SIGN_IN_WAIT_DEFAULT_SECONDS * 1000;
  const remainingSignal = () => {
    const remaining = deadline - now();
    return remaining > 0 ? AbortSignal.timeout(remaining) : AbortSignal.abort();
  };
  const settings = await resolveSettings(runtime, flags);
  const explicitKey = (
    flags["api-key"] ||
    runtime.env[ENV.apiKey] ||
    ""
  ).trim();
  const named = namedNow(runtime, flags);
  const requestedOrganization = named.organization?.id;

  if (explicitKey) {
    const identity = await new ApiClient(
      settings,
      { apiKey: explicitKey },
      runtime,
    ).identity(remainingSignal());
    // The key decides; an organization given on purpose must agree with it.
    if (
      requestedOrganization &&
      requestedOrganization !== identity.organizationId
    ) {
      throw organizationMismatch(
        identity.organizationId,
        requestedOrganization,
      );
    }
    const name = await organizationName(
      runtime,
      settings,
      explicitKey,
      identity.organizationId,
      remainingSignal(),
    );

    const stored = await readStoredConfig(runtime);
    const next: StoredConfig = {
      ...withoutPendingSignIn(stored),
      apiKey: explicitKey,
      organizationId: identity.organizationId,
    };
    setStoredApiAddress(next, settings.apiUrl);
    const path = await writeStoredConfig(runtime, next);

    return {
      data: {
        organization: { id: identity.organizationId, name },
        apiKey: identity.apiKey,
        configPath: path,
        apiUrl: settings.apiUrl,
      },
      text: [
        `Logged in to ${name ?? identity.organizationId} (${identity.organizationId}) with the key "${identity.apiKey.name ?? identity.apiKey.id}".`,
        `Credentials saved to ${path} (readable by you only).`,
        `${ENV.apiKey} overrides the stored key; run \`${PRODUCT} init\` in a project next.`,
      ].join("\n"),
    };
  }

  const stored = await readStoredConfig(runtime);
  const newSignIn = flag(args, "new");
  let config = stored;
  let pending = config.signIn;
  // Before anything is sent: a waiting sign-in resumes only as the API stored it.
  const mismatch = pending && signInMismatch(pending, named);
  if (mismatch) {
    if (!newSignIn) throw mismatch;
    pending = undefined;
  }
  // A waiting sign-in is resumed without checking the stored key, which it replaces.
  if (
    !pending &&
    stored.apiKey &&
    !newSignIn &&
    storedKeyMatchesAddress(stored, settings.apiUrl)
  ) {
    try {
      const identity = await new ApiClient(
        settings,
        { apiKey: stored.apiKey },
        runtime,
      ).identity(remainingSignal());
      if (
        requestedOrganization &&
        requestedOrganization !== identity.organizationId
      ) {
        throw organizationMismatch(
          identity.organizationId,
          requestedOrganization,
        );
      }
      const name = await organizationName(
        runtime,
        settings,
        stored.apiKey,
        identity.organizationId,
        remainingSignal(),
      );
      return {
        data: {
          organization: { id: identity.organizationId, name },
          apiKey: identity.apiKey,
          configPath: storedConfigPath(runtime),
          apiUrl: settings.apiUrl,
        },
        text: [
          `Already signed in to ${name ?? identity.organizationId} (${identity.organizationId}) as "${identity.apiKey.name ?? identity.apiKey.id}".`,
          `Run \`${PRODUCT} login --new\` to sign in again, for another organization.`,
        ].join("\n"),
      };
    } catch (error) {
      // A stored key the API no longer accepts starts a sign-in instead.
      if (!(error instanceof CliError && error.code === "unauthenticated")) {
        throw error;
      }
    }
  }

  const json = flag(args, "json");
  if (!pending) {
    // The API stores the organization asked for; from here on only its answer counts.
    const start = await new ApiClient(settings, {}, runtime).startAgentSignIn(
      requestedOrganization,
      remainingSignal(),
    );
    pending = pendingSignInOf(start);
    config = { ...config, signIn: pending };
    await writeStoredConfig(runtime, config);
    if (json || !runtime.terminal) {
      throw signInPendingError(pending);
    }
  }
  // Collected where the API stored the request, never at an address this computer names.
  const atRequest: Settings = { ...settings, apiUrl: pending.apiUrl };
  const client = new ApiClient(atRequest, {}, runtime);
  const inTerminal = runtime.terminal && !json;
  runtime.stderr(
    `${inTerminal ? `${signInPrompt(pending)}\n` : ""}Waiting for the owner, up to ${SIGN_IN_WAIT_DEFAULT_SECONDS} s.\n`,
  );

  let collected: AgentSignInKey;
  try {
    collected = await waitForSignIn(
      runtime,
      client,
      pending,
      SIGN_IN_WAIT_DEFAULT_SECONDS,
      loginRestartCommand(Boolean(stored.apiKey)),
      async (updated) => {
        config = { ...config, signIn: updated };
        await writeStoredConfig(runtime, config);
      },
      deadline,
    );
  } catch (error) {
    if (
      error instanceof CliError &&
      (error.code === "sign_in_refused" || error.code === "sign_in_expired")
    ) {
      await writeStoredConfig(runtime, withoutPendingSignIn(config));
    }
    throw error;
  }

  // The key is the API's answer for the organization it stored: nothing to check here.
  const saved: StoredConfig = {
    ...withoutPendingSignIn(config),
    apiKey: collected.key,
    organizationId: collected.organizationId,
  };
  setStoredApiAddress(saved, pending.apiUrl);
  const path = await writeStoredConfig(runtime, saved);
  const name = await organizationName(
    runtime,
    atRequest,
    collected.key,
    collected.organizationId,
    remainingSignal(),
  );
  return {
    data: {
      organization: { id: collected.organizationId, name },
      apiKey: { name: collected.name, expiresAt: collected.expiresAt },
      configPath: path,
      apiUrl: pending.apiUrl,
    },
    text: [
      `Signed in to ${name ?? collected.organizationId} (${collected.organizationId}) as "${collected.name}".`,
      `Credentials saved to ${path} (readable by you only).`,
      `The key works until ${collected.expiresAt}. Run \`${PRODUCT} init\` in a project next.`,
    ].join("\n"),
  };
}
