import type { ApiClient, Bundle, ConfigVersion, Site } from "../api";
import { PRODUCT, scriptUrl } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import type { Settings } from "../settings";
import {
  bundleSummary,
  complianceWarningsOf,
  footerLinkLines,
  sitePath,
} from "./shared";

export type PublishAnswer = {
  site: Site;
  version: ConfigVersion;
  bundle: Bundle | null;
};

/**
 * Polls the site's publications until the bundle is `live`, or has `failed`
 * or been overtaken. Counted in poll intervals, like the scan wait.
 */
export async function waitForBundle(
  runtime: Runtime,
  client: ApiClient,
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

export function publishOutcome(
  settings: Settings,
  site: Site,
  version: ConfigVersion,
  bundle: Bundle | null,
  ownerPublication: boolean,
): Outcome {
  const url = scriptUrl(settings.cdnUrl, site.id);
  const warnings = complianceWarningsOf(version);
  const footerLink = footerLinkLines(version.footerLinkWarning);
  const data = {
    site: {
      id: site.id,
      status: site.status,
      publishedVersion: site.currentPublishedVersion,
    },
    version: {
      number: version.number,
      revision: version.revision,
    },
    bundle: bundle ? bundleSummary(bundle) : null,
    scriptUrl: url,
    ...warnings.data,
    ...footerLink.data,
  };
  const label = ownerPublication
    ? `The owner's publication of version ${version.number} of site ${site.id}`
    : `Published version ${version.number} of site ${site.id}`;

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
  let firstLine: string;
  if (!ownerPublication) {
    firstLine = `${label}; ${state}.`;
  } else if (!bundle) {
    firstLine = `${label} is published.`;
  } else if (bundle.status === "pending") {
    firstLine = `${label} is published; its bundle is pending (the worker is building it).`;
  } else {
    firstLine = `${label} is live${bundle.liveAt ? ` since ${bundle.liveAt}` : ""}.`;
  }
  return {
    data,
    text: [
      firstLine,
      ...(bundle?.warning ? [`Warning: ${bundle.warning}`] : []),
      ...warnings.lines,
      ...footerLink.lines,
      `Script: ${url}`,
      `Run \`${PRODUCT} verify\` to check the install.`,
    ].join("\n"),
  };
}
