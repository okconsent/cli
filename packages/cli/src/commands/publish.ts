import type { Bundle, ConfigVersion, Site } from "../api";
import { PRODUCT, scriptUrl } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  bundleSummary,
  complianceWarningsOf,
  connect,
  flag,
  footerLinkLines,
  getSite,
  resolveSiteId,
  secondsOption,
  sitePath,
  text,
} from "./shared";

/**
 * Polls the site's publications until the bundle is `live`, or has `failed`
 * or been overtaken. Counted in poll intervals, like the scan wait.
 */
async function waitForBundle(
  runtime: Runtime,
  client: Awaited<ReturnType<typeof connect>>["client"],
  siteId: string,
  first: Bundle,
  timeoutSeconds: number,
): Promise<Bundle> {
  let current = first;
  let waited = 0;
  while (current.status === "pending") {
    if (waited >= timeoutSeconds * 1000) {
      throw new CliError(
        "publish_timeout",
        `Version ${current.configVersionNumber} is published, but its bundle is still pending after ${timeoutSeconds} s. Check it later with \`${PRODUCT} status\`.`,
        { bundleId: current.id, status: current.status },
      );
    }
    await runtime.sleep(runtime.pollIntervalMs);
    waited += runtime.pollIntervalMs;
    const { bundles } = await client.get<{ bundles: Bundle[] }>(
      `${sitePath(siteId)}/bundles`,
      { limit: 100 },
    );
    current = bundles.find((bundle) => bundle.id === first.id) ?? current;
  }
  return current;
}

/**
 * Publishes the current draft (or `--version n`) and waits until the worker
 * has made the bundle live. The API asks for an owner's approval on every
 * publish by an API key: the command then exits 2 with the approval link, and
 * running it again after the owner decided publishes.
 */
export async function publish(runtime: Runtime, args: Args): Promise<Outcome> {
  const { client, settings, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);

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
      throw new CliError(
        "no_draft",
        `There is no draft to publish. Create one with \`${PRODUCT} scan --create-draft\`, or pass --version <n>.`,
      );
    }
    version = draft.number;
  }

  const published = await client.post<{
    site: Site;
    version: ConfigVersion;
    bundle: Bundle | null;
  }>(`${sitePath(siteId)}/publish`, { version });
  const url = scriptUrl(settings.cdnUrl, published.site.id);
  const warnings = complianceWarningsOf(published.version);
  const footerLink = footerLinkLines(published.version.footerLinkWarning);

  let bundle = published.bundle;
  let site = published.site;
  if (bundle?.status === "pending" && !flag(args, "no-wait")) {
    bundle = await waitForBundle(
      runtime,
      client,
      siteId,
      bundle,
      secondsOption(args, 300),
    );
    // The answer to the request came before the bundle was live: only now does
    // the site say what went live.
    site = await getSite(client, siteId);
  }

  const data = {
    site: {
      id: site.id,
      status: site.status,
      publishedVersion: site.currentPublishedVersion,
    },
    version: {
      number: published.version.number,
      revision: published.version.revision,
    },
    bundle: bundle ? bundleSummary(bundle) : null,
    scriptUrl: url,
    ...warnings.data,
    ...footerLink.data,
  };
  const label = `Published version ${published.version.number} of site ${published.site.id}`;

  // `superseded` after going live only means a later publication replaced it.
  if (
    bundle?.status === "failed" ||
    (bundle?.status === "superseded" && !bundle.liveAt)
  ) {
    throw new CliError(
      bundle.status === "failed" ? "bundle_failed" : "bundle_superseded",
      bundle.status === "failed"
        ? `${label}, but its bundle failed${bundle.error ? `: ${bundle.error}` : ""}. Run \`${PRODUCT} publish\` again to retry.`
        : `${label}, but a later publication replaced its bundle before it went live.`,
      data,
    );
  }

  const state = !bundle
    ? "no bundle was returned"
    : bundle.status === "pending"
      ? "its bundle is pending (the worker is building it)"
      : `its bundle #${bundle.number} is live${bundle.liveAt ? ` since ${bundle.liveAt}` : ""}`;
  return {
    data,
    text: [
      `${label}; ${state}.`,
      ...(bundle?.warning ? [`Warning: ${bundle.warning}`] : []),
      ...warnings.lines,
      ...footerLink.lines,
      `Script: ${url}`,
      `Run \`${PRODUCT} verify\` to check the install.`,
    ].join("\n"),
  };
}
