import { randomUUID } from "node:crypto";
import type { UnknownTracker } from "@okconsent/schema/tracker";
import type { Scan } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  connect,
  fetchFindings,
  fetchResult,
  fetchSiteStatus,
  findingLines,
  getSite,
  notesLine,
  reportNotes,
  resolveSiteId,
  scanningLines,
  secondsOption,
  sitePath,
  statusLines,
  summarize,
  summaryLine,
  text,
  unheldData,
  waitForScan,
} from "./shared";

/**
 * Runs the verification scan against a page of the site and reports it. It
 * passes (exit 0) when no finding is a problem; otherwise it exits 1 with the
 * findings, so an agent can fix the install and run it again. The API's site
 * status is carried beside them as `status`.
 */
export async function verify(runtime: Runtime, args: Args): Promise<Outcome> {
  const { client, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);

  let url = text(args, "url");
  if (!url) {
    const [domain] = (await getSite(client, siteId)).domains;
    if (!domain || domain === "localhost") {
      throw new CliError(
        "url_required",
        "Pass --url <page> (the site's first domain is localhost or missing, so there is no address to guess).",
      );
    }
    url = `https://${domain}`;
  }

  const started = await client.post<Scan>(
    `${sitePath(siteId)}/scans`,
    { type: "verification", options: { url } },
    { "idempotency-key": randomUUID() },
  );
  const finished = await waitForScan(
    runtime,
    client,
    siteId,
    started,
    secondsOption(args, 300),
  );
  const { findings, unheld, serviceNotesLine } = await fetchFindings(
    client,
    siteId,
    finished.id,
  );
  const owner = notesLine(serviceNotesLine);
  const result = await fetchResult(client, siteId, finished.id);
  const notes = reportNotes(result);

  // Only observed facts decide; legal assessments are opinions and never fail a run.
  // The API's site status is carried as the added `status` field, not what
  // decides this run: the run's own findings do.
  const summary = summarize(findings);
  // The service's own verification just ran: say whether it found the site's
  // script on the domain, which is what lets the scheduled scans run.
  const [site, siteStatus] = await Promise.all([
    getSite(client, siteId),
    fetchSiteStatus(client, siteId),
  ]);
  const passed = summary.technical.problem === 0;
  // Trackers no service accounts for whose identifying cookie's value was
  // carried to another company (the ones that fail it), each with the command
  // that blocks it. A suspected one is a warning in the findings and stays in
  // the report.
  const trackers = Array.isArray(result.trackers)
    ? (result.trackers as UnknownTracker[])
        .filter((tracker) => tracker.confidence === "confirmed")
        .map((tracker) => ({
          id: tracker.id,
          confidence: tracker.confidence,
          domain: tracker.domain,
          cookies: tracker.cookies,
          storageKeys: tracker.storageKeys,
          origins: tracker.origins,
          category: tracker.category,
          evidence: tracker.evidence,
          add: `${PRODUCT} service add --tracker ${tracker.id}`,
        }))
    : [];
  return {
    exitCode: passed ? 0 : 1,
    data: {
      url,
      passed,
      status: siteStatus,
      scan: finished,
      findings,
      ...unheldData(unheld),
      ...owner.data,
      summary,
      notes,
      ...(trackers.length > 0 && { trackers }),
      report: result,
      ...(site.domainVerification && {
        domainVerification: site.domainVerification,
      }),
      ...(site.scheduledScans && { scheduledScans: site.scheduledScans }),
    },
    text: [
      `Verification of ${url} ${passed ? "passed" : "failed"}: ${summaryLine(findings)}.`,
      ...statusLines(siteStatus),
      ...scanningLines(site),
      ...findingLines(findings, notes, unheld),
      ...trackers.map(
        (tracker) =>
          `Unknown tracker (${tracker.confidence}) ${tracker.id}: ${tracker.evidence} Block it until consent: ${tracker.add}`,
      ),
      ...owner.lines,
    ].join("\n"),
  };
}
