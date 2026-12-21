import type { ApiClient, Bundle, ConfigVersion, OwnerWaits } from "../api";
import { CliError, type Outcome, type Runtime } from "../runtime";
import type { Settings } from "../settings";
import {
  type PublishAnswer,
  publishOutcome,
  waitForBundle,
} from "./publish-result";
import { type Args, flag, getSite, sitePath, text } from "./shared";

export const OWNER_POLL_INTERVAL_MS = 10_000;
const OWNER_PROGRESS_INTERVAL_MS = 30_000;
export const OWNER_WAIT_DEFAULT_SECONDS = 90;

const SAFE_VALUE = /^[A-Za-z0-9._:/=@+-]+$/;

function shellQuote(value: string): string {
  if (SAFE_VALUE.test(value)) return value;
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function unsafeUrlOverride(value: string): boolean {
  if (value.includes("?")) return true;
  try {
    const url = new URL(value);
    return url.username !== "" || url.password !== "";
  } catch {
    return value.includes("@");
  }
}

export function retryCommand(
  args: Args,
  siteId: string,
  version: number,
): string {
  const flags = [
    "--site",
    shellQuote(siteId),
    "--version",
    shellQuote(String(version)),
    "--links-sent",
  ];
  if (flag(args, "json")) flags.push("--json");
  const timeout = text(args, "timeout");
  if (timeout !== undefined) flags.push("--timeout", shellQuote(timeout));
  const addUrl = (name: string) => {
    const value = text(args, name);
    if (value !== undefined && !unsafeUrlOverride(value)) {
      flags.push(`--${name}`, shellQuote(value));
    }
  };
  addUrl("api-url");
  addUrl("cdn-url");
  addUrl("dashboard-url");
  const organization = text(args, "organization");
  if (organization !== undefined) {
    flags.push("--organization", shellQuote(organization));
  }
  // Never --no-wait, never --api-key (a secret).
  return ["npx", "--yes", "@okconsent/cli", "publish", ...flags].join(" ");
}

type OwnerMessageMode =
  | { kind: "initial"; timeoutSeconds: number }
  | { kind: "final"; timedOut: boolean };

function ownerMessage(
  waits: OwnerWaits,
  next: string,
  mode: OwnerMessageMode,
): string {
  const onlyDetails = Boolean(waits.details) && !waits.publishAfterDetails;
  const detailsThenPublish =
    Boolean(waits.details) &&
    waits.publishAfterDetails === true &&
    (waits.items?.length ?? 0) === 0 &&
    (waits.approvals?.length ?? 0) === 0;
  let sentence: string;
  if (mode.kind === "initial") {
    sentence = onlyDetails
      ? "The owner has to fill in what the banner still lacks in the dashboard and save it. Send them the link below once, with its sentence, and tell them that saving it completes their part and you carry on by yourself. This command now waits until they have saved, publishes then, and ends with exit 0 when the banner is live."
      : detailsThenPublish
        ? `The owner has to fill in what the banner still lacks in the dashboard and save it, then make the banner available once. Send them the link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after saving it. This command now waits until they have published, up to ${mode.timeoutSeconds} s, and ends with exit 0 when the banner is live.`
        : `The owner has to decide in the dashboard, then make the banner available once. Send them each link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after their last answer. This command now waits until they have published, up to ${mode.timeoutSeconds} s, and ends with exit 0 when the banner is live.`;
  } else {
    sentence = onlyDetails
      ? `The owner has to fill in what the banner still lacks in the dashboard and save it. Send them the link below once, with its sentence, and tell them that saving it completes their part and you carry on by yourself. Then run \`${next}\`: it publishes once they have saved and ends with exit 0 when the banner is live.`
      : detailsThenPublish
        ? `The owner has to fill in what the banner still lacks in the dashboard and save it, then make the banner available once. Send them the link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after saving it. Then run \`${next}\`: it waits until they have published and ends with exit 0 when the banner is live.`
        : `The owner has to decide in the dashboard, then make the banner available once. Send them each link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after their last answer. Then run \`${next}\`: it waits until they have published and ends with exit 0 when the banner is live.`;
  }
  const timeoutSentence =
    mode.kind === "final" && mode.timedOut
      ? " If you sent them the links already, do not send them again. Run it again while it answers this, for up to about 30 minutes in all; then tell the owner you carry on once they say so."
      : "";
  const links = [
    ...(waits.items ?? []),
    ...(waits.approvals ?? []),
    ...(waits.details ? [waits.details] : []),
    ...(waits.publish ? [waits.publish] : []),
  ].map((link) => `\n- ${link.sentence} ${link.url}`);
  const overview =
    mode.kind === "initial" && detailsThenPublish
      ? `\nOverview: ${waits.overviewUrl}`
      : "";
  return `${sentence}${timeoutSentence}${links.join("")}${overview}`;
}

export function ownerPendingError(
  waits: OwnerWaits,
  next: string,
  linksSent: boolean,
  timeoutSeconds?: number,
): CliError {
  let message: string;
  if (linksSent) {
    const lead =
      timeoutSeconds === undefined
        ? ""
        : `Still waiting for the owner after ${timeoutSeconds} s. `;
    message = `${lead}You sent them the links already: do not write to them again. Run \`${next}\` again right away, for up to about 30 minutes in all; then tell the owner you carry on once they say so.`;
  } else {
    message =
      timeoutSeconds === undefined
        ? ownerMessage(waits, next, { kind: "final", timedOut: false })
        : `Still waiting for the owner after ${timeoutSeconds} s. ${ownerMessage(waits, next, { kind: "final", timedOut: true })}`;
  }
  return new CliError("owner_decisions_pending", message, {
    ...waits,
    next,
  });
}

export type OwnerWaitResult =
  | { kind: "published"; published: PublishAnswer }
  | { kind: "owner"; version: number };

/**
 * Waits for the owner: polls what waits every 10 s, publishes again when the
 * owner saved what the banner lacks, and returns once their publication of
 * the waited-for version is live or pending, or the agent's publish went
 * through.
 */
export async function waitForOwner(
  runtime: Runtime,
  client: ApiClient,
  siteId: string,
  args: Args,
  version: number,
  initial: OwnerWaits,
  timeoutSeconds: number,
  announce: boolean,
): Promise<OwnerWaitResult> {
  const next = retryCommand(args, siteId, version);
  const linksSent = flag(args, "links-sent");
  if (announce) {
    runtime.stderr(
      linksSent
        ? `Still waiting for the owner, up to ${timeoutSeconds} s. You sent them the links already: do not write to them again.\n`
        : `${ownerMessage(initial, next, { kind: "initial", timeoutSeconds })}\n`,
    );
  }

  const timeoutMs = timeoutSeconds * 1000;
  let waits = initial;
  let waited = 0;
  let nextProgressAt = OWNER_PROGRESS_INTERVAL_MS;
  while (true) {
    // The owner's publication counts also when it shows on the last poll; only
    // a publish of our own never starts once the budget has run out.
    const publication = waits.state.publication;
    if (
      !waits.waiting &&
      publication?.version === version &&
      (publication.status === "live" || publication.status === "pending")
    ) {
      return { kind: "owner", version };
    }
    if (waited >= timeoutMs) {
      throw ownerPendingError(waits, next, linksSent, timeoutSeconds);
    }
    if (!waits.waiting) {
      if (waits.state.next === "publish") {
        try {
          const published = await client.post<PublishAnswer>(
            `${sitePath(siteId)}/publish`,
            { version },
          );
          return { kind: "published", published };
        } catch (error) {
          if (
            error instanceof CliError &&
            error.code === "owner_decisions_pending" &&
            error.details
          ) {
            waits = error.details as unknown as OwnerWaits;
          } else {
            throw error;
          }
        }
      }
    }
    const remaining = timeoutMs - waited;
    if (waited >= nextProgressAt) {
      runtime.stderr(`Still waiting for the owner (${waited / 1000} s).\n`);
      nextProgressAt += OWNER_PROGRESS_INTERVAL_MS;
    }
    const sleepMs = Math.min(OWNER_POLL_INTERVAL_MS, remaining);
    await runtime.sleep(sleepMs);
    waited += sleepMs;
    waits = await client.get<OwnerWaits>(`${sitePath(siteId)}/waiting`);
  }
}

export async function ownerPublicationOutcome(
  runtime: Runtime,
  client: ApiClient,
  settings: Settings,
  siteId: string,
  versionNumber: number,
  bundleTimeoutSeconds: number,
  waitForPendingBundle: boolean,
): Promise<Outcome> {
  const { bundles } = await client.get<{ bundles: Bundle[] }>(
    `${sitePath(siteId)}/bundles`,
    { limit: 100 },
  );
  let bundle =
    bundles.find(
      (candidate) => candidate.configVersionNumber === versionNumber,
    ) ?? null;
  if (bundle?.status === "pending" && waitForPendingBundle) {
    bundle = await waitForBundle(
      runtime,
      client,
      siteId,
      bundle,
      bundleTimeoutSeconds,
    );
  }
  const site = await getSite(client, siteId);
  const version = await client.get<ConfigVersion>(
    `${sitePath(siteId)}/versions/${versionNumber}`,
  );
  return publishOutcome(settings, site, version, bundle, true);
}
