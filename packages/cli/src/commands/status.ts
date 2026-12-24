import type { Approval, Bundle, ConfigVersion, Scan } from "../api";
import { approvalUrl, scriptUrl } from "../defaults";
import type { Outcome, Runtime } from "../runtime";
import {
  type Args,
  bundleSummary,
  connect,
  fetchFindings,
  fetchSiteStatus,
  findingLines,
  footerLinkLines,
  getSite,
  notesLine,
  resolveSiteId,
  scanningLines,
  sitePath,
  statusLines,
  summarize,
  summaryLine,
  unheldData,
} from "./shared";

/** Site, published version and its bundle, draft, open approvals and the latest findings. */
export async function status(runtime: Runtime, args: Args): Promise<Outcome> {
  const { client, settings, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);

  const site = await getSite(client, siteId);
  const siteStatus = await fetchSiteStatus(client, siteId);
  const draft = await client.getOptional<ConfigVersion>(
    `${sitePath(siteId)}/draft`,
  );
  const { bundles } = await client.get<{ bundles: Bundle[] }>(
    `${sitePath(siteId)}/bundles`,
    { limit: 1 },
  );
  const { approvals } = await client.get<{ approvals: Approval[] }>(
    "/approvals",
    { siteId, status: "pending" },
  );
  const { scans } = await client.get<{ scans: Scan[] }>(
    `${sitePath(siteId)}/scans`,
    { limit: 1 },
  );
  const latest = scans[0] ?? null;
  const { findings, unheld, serviceNotesLine } =
    latest?.status === "done"
      ? await fetchFindings(client, siteId, latest.id)
      : { findings: [], unheld: [] };
  const owner = notesLine(serviceNotesLine);
  // The banner visitors get once one is published, else the one the setup works on.
  const banner =
    site.currentPublishedVersion === null
      ? draft
      : await client.getOptional<ConfigVersion>(
          `${sitePath(siteId)}/versions/${site.currentPublishedVersion}`,
        );
  const footerLink = footerLinkLines(banner?.footerLinkWarning);
  const bundle = bundles[0] ?? null;

  const openApprovals = approvals.map((approval) => ({
    id: approval.id,
    kind: approval.kind,
    createdAt: approval.createdAt,
    approvalUrl:
      approval.approvalUrl ??
      approvalUrl(
        settings.dashboardUrl,
        credentials.organizationId,
        approval.id,
      ),
  }));
  const url = scriptUrl(settings.cdnUrl, site.id);
  // Pausing does not change a site's status in the API, but nothing of it is served.
  const paused = site.paused === true;
  const shown = (status: string) =>
    paused && status === "live" ? "paused" : status;

  const lines = [
    `${site.name} (${site.id}): ${shown(site.status)}, domains ${site.domains.join(", ")}`,
    ...statusLines(siteStatus),
    ...(paused
      ? [
          "Paused after a downgrade: its script is no longer served. Remove its code from its pages; an upgrade turns it back on.",
        ]
      : []),
    `Published version: ${site.currentPublishedVersion ?? "none"}; draft: ${draft ? draft.number : "none"}`,
    ...scanningLines(site),
    bundle
      ? `Latest publication: #${bundle.number} (${bundle.kind} of version ${bundle.configVersionNumber}), ${shown(bundle.status)}${bundle.error ? `: ${bundle.error}` : ""}${bundle.warning ? ` (warning: ${bundle.warning})` : ""}`
      : "Latest publication: none",
    `Script: ${url}`,
    openApprovals.length === 0
      ? "Open approvals: none"
      : `Open approvals: ${openApprovals.length}`,
    ...openApprovals.map((a) => `  ${a.kind}: ${a.approvalUrl}`),
    latest
      ? `Latest scan: ${latest.type} ${latest.id}, ${latest.status}${latest.status === "done" ? `, ${summaryLine(findings)}` : ""}`
      : "Latest scan: none",
    ...findingLines(findings, [], unheld),
    ...owner.lines,
    ...footerLink.lines,
  ];

  return {
    data: {
      site: {
        id: site.id,
        name: site.name,
        domains: site.domains,
        status: site.status,
        paused,
        publishedVersion: site.currentPublishedVersion,
        ...(site.domainVerification && {
          domainVerification: site.domainVerification,
        }),
        ...(site.scheduledScans && { scheduledScans: site.scheduledScans }),
      },
      status: siteStatus,
      scriptUrl: url,
      draft: draft ? { number: draft.number, revision: draft.revision } : null,
      bundle: bundle ? bundleSummary(bundle) : null,
      approvals: openApprovals,
      latestScan: latest
        ? {
            id: latest.id,
            type: latest.type,
            status: latest.status,
            finishedAt: latest.finishedAt,
            summary: summarize(findings),
          }
        : null,
      findings,
      ...unheldData(unheld),
      ...owner.data,
      ...footerLink.data,
    },
    text: lines.join("\n"),
  };
}
