import type { AgentSignInKey, AgentSignInStart, ApiClient } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Runtime } from "../runtime";
import { type PendingSignIn, sameApiUrl } from "../settings";

/** How long one run waits for the owner to allow the sign-in. */
export const SIGN_IN_WAIT_DEFAULT_SECONDS = 90;
const SIGN_IN_PROGRESS_INTERVAL_MS = 30_000;

/**
 * The command a later run uses to wait for the same request and collect the
 * key. It spells out no value: the waiting request keeps the organization and
 * address the API stored, and a run with a waiting request resumes it.
 */
export const LOGIN_NEXT = `${PRODUCT} login`;

/**
 * The command that starts a new sign-in after one ended: with a stored key,
 * `--new`, else that key's check would stop it.
 */
export const loginRestartCommand = (storedKey: boolean) =>
  storedKey ? `${PRODUCT} login --new` : LOGIN_NEXT;

/** The waiting request as the API answered its start: the organization and address are the API's. */
export function pendingSignInOf(start: AgentSignInStart): PendingSignIn {
  return {
    requestId: start.requestId,
    code: start.code,
    url: start.url,
    expiresAt: start.expiresAt,
    interval: start.interval,
    organizationId: start.organizationId,
    apiUrl: start.apiUrl,
  };
}

/** What this computer names now, from a flag or the environment; never the stored config's values. */
export interface NamedNow {
  organization?: { id: string; from: string };
  apiUrl?: string;
}

/**
 * A waiting sign-in resumes only for the organization and at the address the
 * API stored when it started. When this computer now names another one, this
 * is the one refusal; otherwise nothing. The stored key's organization and
 * address are not named: a sign-in replaces them.
 */
export function signInMismatch(
  request: PendingSignIn,
  named: NamedNow,
): CliError | undefined {
  const organization =
    named.organization && named.organization.id !== request.organizationId
      ? named.organization
      : undefined;
  const apiUrl =
    named.apiUrl && !sameApiUrl(named.apiUrl, request.apiUrl)
      ? named.apiUrl
      : undefined;
  if (!organization && !apiUrl) return undefined;
  const started: string[] = [];
  const now: string[] = [];
  if (organization) {
    started.push(
      request.organizationId
        ? `for organization ${request.organizationId}`
        : "without an organization (the owner chooses one when allowing it)",
    );
    now.push(`${organization.from} names ${organization.id}`);
  }
  if (apiUrl) {
    started.push(`at ${request.apiUrl}`);
    now.push(`this computer now uses the API address ${apiUrl}`);
  }
  return new CliError(
    "sign_in_mismatch",
    `This sign-in was started ${started.join(" ")}, but ${now.join(" and ")}. Run \`${PRODUCT} login\` without ${now.length > 1 ? "them" : "it"} to carry on with this sign-in, or \`${PRODUCT} login --new\` to start a new one.`,
    { organizationId: request.organizationId, apiUrl: request.apiUrl },
  );
}

/** The link and code a person opens and compares, printed in a terminal. */
export function signInPrompt(request: PendingSignIn): string {
  return [
    "Open this link in the browser and choose Allow if it shows this confirmation code:",
    `  ${request.url}`,
    `  Confirmation code: ${request.code}`,
    `The link works until ${request.expiresAt}.`,
  ].join("\n");
}

export function signInPendingError(
  request: PendingSignIn,
  timeoutSeconds?: number,
): CliError {
  const waited =
    timeoutSeconds === undefined
      ? ""
      : `Still waiting for the owner after ${timeoutSeconds} s. `;
  return new CliError(
    "sign_in_pending",
    `${waited}Send the owner this link and its confirmation code: ${request.url} (${request.code}). It works until ${request.expiresAt}. Then run \`${LOGIN_NEXT}\` to wait for the owner and collect the key.`,
    {
      url: request.url,
      code: request.code,
      expiresAt: request.expiresAt,
      next: LOGIN_NEXT,
    },
    2,
  );
}

/**
 * Polls the sign-in request until the owner allows it, refuses it, or the
 * request ends. Waits at most `timeoutSeconds` of elapsed time per run,
 * including HTTP time, never polls before the API allows it, and persists the
 * next allowed poll time for a later run. A refused or ended request names
 * `restart`, the command that starts a new one.
 */
export async function waitForSignIn(
  runtime: Runtime,
  client: ApiClient,
  request: PendingSignIn,
  timeoutSeconds: number,
  restart: string,
  persistPending?: (pending: PendingSignIn) => Promise<void>,
  deadline?: number,
): Promise<AgentSignInKey> {
  const now = () => runtime.now?.() ?? Date.now();
  const timeoutMs = timeoutSeconds * 1000;
  const startedAt = now();
  const end = deadline ?? startedAt + timeoutMs;
  let intervalMs = request.interval * 1000;
  let nextAllowedAt = request.nextPollAt ? Date.parse(request.nextPollAt) : 0;
  if (!Number.isFinite(nextAllowedAt)) nextAllowedAt = 0;
  let nextProgressAt = SIGN_IN_PROGRESS_INTERVAL_MS;
  let current = request;

  const sayProgress = () => {
    const elapsed = now() - startedAt;
    while (elapsed >= nextProgressAt && nextProgressAt < timeoutMs) {
      runtime.stderr(
        `Still waiting for the owner (${nextProgressAt / 1000} s).\n`,
      );
      nextProgressAt += SIGN_IN_PROGRESS_INTERVAL_MS;
    }
  };

  while (true) {
    const currentTime = now();
    if (currentTime >= end) {
      throw signInPendingError(current, timeoutSeconds);
    }
    sayProgress();

    if (nextAllowedAt > currentTime) {
      const progressAt = startedAt + nextProgressAt;
      const target = Math.min(nextAllowedAt, end, progressAt);
      const sleepMs = Math.max(0, target - currentTime);
      if (sleepMs > 0) {
        await runtime.sleep(sleepMs);
      }
      continue;
    }

    const remainingMs = end - now();
    let answer: AgentSignInKey | undefined;
    try {
      answer = await client.collectAgentSignIn(
        current.requestId,
        AbortSignal.timeout(Math.max(1, remainingMs)),
      );
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      if (error.code === "network_error" && now() >= end) {
        throw signInPendingError(current, timeoutSeconds);
      }
      if (error.code === "authorization_pending") {
        const interval = error.details?.interval;
        if (typeof interval === "number" && interval > 0) {
          intervalMs = interval * 1000;
        }
      } else if (error.code === "slow_down") {
        const interval = error.details?.interval;
        intervalMs =
          typeof interval === "number" && interval > 0
            ? interval * 1000
            : intervalMs + 5_000;
      } else if (error.code === "access_denied") {
        throw new CliError(
          "sign_in_refused",
          `The owner refused this sign-in. You cannot continue without access. Run \`${restart}\` again to start a new one.`,
        );
      } else if (error.code === "expired_token") {
        throw new CliError(
          "sign_in_expired",
          `This sign-in has expired. Run \`${restart}\` again to start a new one.`,
        );
      } else if (error.code === "used") {
        throw new CliError(
          "sign_in_expired",
          `This sign-in was already used. Run \`${restart}\` again to start a new one.`,
        );
      } else {
        throw error;
      }
      nextAllowedAt = now() + intervalMs;
      current = {
        ...current,
        interval: intervalMs / 1000,
        nextPollAt: new Date(nextAllowedAt).toISOString(),
      };
      if (persistPending) await persistPending(current);
      if (now() >= end) {
        throw signInPendingError(current, timeoutSeconds);
      }
      continue;
    }
    return answer;
  }
}
