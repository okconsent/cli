import type { ConfigVersion, OwnerWaits } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import type { Settings } from "../settings";
import {
  OWNER_WAIT_DEFAULT_SECONDS,
  ownerPendingError,
  ownerPublicationOutcome,
  retryCommand,
  waitForOwner,
} from "./owner-wait";
import {
  type PublishAnswer,
  publishOutcome,
  waitForBundle,
} from "./publish-result";
import {
  type Args,
  connect,
  flag,
  getSite,
  resolveSiteId,
  secondsOption,
  sitePath,
  text,
} from "./shared";

async function finishPublish(
  runtime: Runtime,
  client: Awaited<ReturnType<typeof connect>>["client"],
  settings: Settings,
  siteId: string,
  args: Args,
  published: PublishAnswer,
  bundleTimeoutSeconds: number,
): Promise<Outcome> {
  let bundle = published.bundle;
  let site = published.site;
  if (bundle?.status === "pending" && !flag(args, "no-wait")) {
    bundle = await waitForBundle(
      runtime,
      client,
      siteId,
      bundle,
      bundleTimeoutSeconds,
    );
    // The answer to the request came before the bundle was live: only now does
    // the site say what went live.
    site = await getSite(client, siteId);
  }
  return publishOutcome(settings, site, published.version, bundle, false);
}

/**
 * Publishes the current draft (or `--version n`) and waits until the worker
 * has made the bundle live. The API asks for an owner's approval on every
 * publish by an API key: the command then exits 2 with the approval link, and
 * running it again after the owner decided publishes. In a setup an agent
 * runs, it waits for the owner's decisions and their publication for up to
 * 90 s (or `--timeout`), then exits 1 with the command to run again.
 */
export async function publish(runtime: Runtime, args: Args): Promise<Outcome> {
  const { client, settings, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);
  const noWait = flag(args, "no-wait");
  const ownerTimeoutSeconds = secondsOption(args, OWNER_WAIT_DEFAULT_SECONDS);
  const bundleTimeoutSeconds = secondsOption(args, 300);

  let version: number;
  const requested = text(args, "version");
  if (requested !== undefined) {
    version = Number(requested);
    if (!Number.isInteger(version) || version < 1) {
      throw new CliError("usage_error", "--version takes a version number.");
    }
  } else {
    const draft = await client.getOptional<ConfigVersion>(
      `${sitePath(siteId)}/draft`,
    );
    if (!draft) {
      let waits: OwnerWaits | null = null;
      try {
        waits = await client.get<OwnerWaits>(`${sitePath(siteId)}/waiting`);
      } catch (error) {
        if (!(error instanceof CliError && error.code === "not_found")) {
          throw error;
        }
      }
      const publication = waits?.state.publication ?? null;
      if (
        waits &&
        !waits.waiting &&
        waits.state.publishGoesLive &&
        publication &&
        (publication.status === "live" || publication.status === "pending")
      ) {
        return ownerPublicationOutcome(
          runtime,
          client,
          settings,
          siteId,
          publication.version,
          bundleTimeoutSeconds,
          !noWait,
        );
      }
      throw new CliError(
        "no_draft",
        `There is no draft to publish. Create one with \`${PRODUCT} scan --create-draft\`, or pass --version <n>.`,
      );
    }
    version = draft.number;
  }

  let published: PublishAnswer;
  try {
    published = await client.post<PublishAnswer>(
      `${sitePath(siteId)}/publish`,
      { version },
    );
  } catch (error) {
    if (
      error instanceof CliError &&
      error.code === "owner_decisions_pending" &&
      error.details
    ) {
      const waits = error.details as unknown as OwnerWaits;
      if (noWait) {
        throw ownerPendingError(
          waits,
          retryCommand(args, siteId, version),
          flag(args, "links-sent"),
        );
      }
      const waited = await waitForOwner(
        runtime,
        client,
        siteId,
        args,
        version,
        waits,
        ownerTimeoutSeconds,
        true,
      );
      if (waited.kind === "owner") {
        return ownerPublicationOutcome(
          runtime,
          client,
          settings,
          siteId,
          waited.version,
          bundleTimeoutSeconds,
          true,
        );
      }
      published = waited.published;
    } else {
      throw error;
    }
  }
  return finishPublish(
    runtime,
    client,
    settings,
    siteId,
    args,
    published,
    bundleTimeoutSeconds,
  );
}
