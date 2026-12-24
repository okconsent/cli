import { UNHELD_ADVICE } from "@okconsent/schema/holding";
import {
  type SharedHostPatterns,
  sharedHostPatternsOf,
} from "@okconsent/schema/tracker";
import {
  ApiClient,
  type Bundle,
  type ConfigVersion,
  type Finding,
  type Scan,
  type ScanFindings,
  type Site,
  type SiteStatus,
} from "../api";
import { PRODUCT } from "../defaults";
import { findProjectLink } from "../project";
import { CliError, type Runtime } from "../runtime";
import {
  type Credentials,
  requireApiKey,
  resolveSettings,
  type SettingFlags,
  type Settings,
} from "../settings";

/** Parsed command line of one command. */
export interface Args {
  values: Record<string, string | boolean | undefined>;
  positionals: string[];
}

export function text(args: Args, name: string): string | undefined {
  const value = args.values[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

export const flag = (args: Args, name: string): boolean =>
  args.values[name] === true;

export function settingFlags(args: Args): SettingFlags {
  const flags: SettingFlags = {};
  for (const name of ["organization", "api-key"] as const) {
    const value = text(args, name);
    if (value !== undefined) flags[name] = value;
  }
  return flags;
}

export interface Connection {
  client: ApiClient;
  settings: Settings;
  credentials: Credentials;
}

export async function connect(
  runtime: Runtime,
  args: Args,
): Promise<Connection> {
  const settings = await resolveSettings(runtime, settingFlags(args));
  const apiKey = requireApiKey(settings);
  // A key knows its organization; only ask when it was not given or stored.
  const organizationId =
    settings.organizationId ??
    (await new ApiClient(settings, { apiKey }, runtime).identity())
      .organizationId;
  const credentials = { apiKey, organizationId };
  return {
    client: new ApiClient(settings, credentials, runtime),
    settings,
    credentials,
  };
}

/** The site a command works on: `--site`, else the project file found from the current directory. */
export async function resolveSiteId(
  runtime: Runtime,
  args: Args,
  credentials: Credentials,
): Promise<string> {
  const link = await findProjectLink(runtime.cwd);
  if (link && link.link.organizationId !== credentials.organizationId) {
    throw new CliError(
      "organization_mismatch",
      `${link.root} is linked to organization ${link.link.organizationId}, but you are logged in to ${credentials.organizationId}.`,
    );
  }
  const siteId = text(args, "site") ?? link?.link.siteId;
  if (!siteId) {
    throw new CliError(
      "no_site",
      `No site. Run \`${PRODUCT} init\` in the project, or pass --site <id>.`,
    );
  }
  return siteId;
}

export const getSite = (client: ApiClient, siteId: string) =>
  client.get<Site>(`/sites/${encodeURIComponent(siteId)}`);

/** The site's one status and counts, as the API's `site-overview` answer has them. */
export async function fetchSiteStatus(
  client: ApiClient,
  siteId: string,
): Promise<SiteStatus | null> {
  const { sites } = await client.get<{
    sites: { site: Site; status: SiteStatus | null }[];
  }>("/site-overview", { siteId });
  return sites.find((row) => row.site.id === siteId)?.status ?? null;
}

/** The API's status and counts as lines of text; nothing when it has no status. */
export function statusLines(status: SiteStatus | null): string[] {
  if (!status) return [];
  const next = status.actor === "nobody" ? "no one" : status.actor;
  return [
    `Site status: ${status.state}${status.checked ? `, check ${status.checked}` : ""}${status.checkSaid ? `, ${status.checkSaid}` : ""}; next: ${next}`,
    `Open points: ${status.counts.total} (${status.counts.attention} need attention, ${status.counts.canWait} can wait, ${status.counts.setup} in setup, ${status.counts.decide} to settle, ${status.counts.ownerDecisions} owner decisions)`,
  ];
}

/**
 * What a site says about its domain verification and scheduled scans, as lines
 * of text: whether the service found the site's own script on a host, and, if
 * the scheduled scans are paused, why. Nothing for an API that does not say.
 */
export function scanningLines(site: Site): string[] {
  const lines: string[] = [];
  const { domainVerification, scheduledScans } = site;
  if (domainVerification) {
    lines.push(
      domainVerification.status === "verified"
        ? `Domain: verified (${domainVerification.hosts.map((entry) => entry.host).join(", ")}), last confirmed ${domainVerification.verifiedAt}`
        : "Domain: not verified",
    );
  }
  if (scheduledScans) {
    lines.push(
      scheduledScans.status === "active"
        ? "Scheduled scans: running"
        : `Scheduled scans: paused. ${scheduledScans.message ?? ""}`.trim(),
    );
  }
  return lines;
}

export function sitePath(siteId: string): string {
  return `/sites/${encodeURIComponent(siteId)}`;
}

export function secondsOption(args: Args, fallback: number): number {
  const raw = text(args, "timeout");
  if (raw === undefined) return fallback;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new CliError("usage_error", "--timeout takes a number of seconds.");
  }
  return seconds;
}

/**
 * Polls a scan until it is done or failed. The wait is counted in poll
 * intervals, so it is deterministic and independent of the clock.
 */
export async function waitForScan(
  runtime: Runtime,
  client: ApiClient,
  siteId: string,
  scan: Scan,
  timeoutSeconds: number,
): Promise<Scan> {
  let current = scan;
  let waited = 0;
  while (current.status !== "done" && current.status !== "failed") {
    if (waited >= timeoutSeconds * 1000) {
      throw new CliError(
        "scan_timeout",
        `The ${current.type} scan is still ${current.status} after ${timeoutSeconds} s. Check it later with \`${PRODUCT} status\`.`,
        { scanId: current.id, status: current.status },
      );
    }
    await runtime.sleep(runtime.pollIntervalMs);
    waited += runtime.pollIntervalMs;
    current = await client.get<Scan>(
      `${sitePath(siteId)}/scans/${encodeURIComponent(scan.id)}`,
    );
  }
  if (current.status === "failed") {
    throw new CliError(
      "scan_failed",
      `The ${current.type} scan failed${current.error ? `: ${current.error}` : "."}`,
      { scanId: current.id },
    );
  }
  return current;
}

/**
 * A scan's findings, with the services they name that OKConsent's script holds
 * nothing of (the API's `unheld`): for those, `UNHELD_ADVICE` applies, not
 * their findings' recommendation.
 */
export async function fetchFindings(
  client: ApiClient,
  siteId: string,
  scanId: string,
): Promise<{
  findings: Finding[];
  unheld: string[];
  serviceNotesLine?: string;
}> {
  const { findings, unheld, serviceNotesLine } = await client.get<ScanFindings>(
    `${sitePath(siteId)}/scans/${encodeURIComponent(scanId)}/findings`,
  );
  return {
    findings,
    unheld: unheld ?? [],
    ...(serviceNotesLine && { serviceNotesLine }),
  };
}

/** `unheld` with what to do about it, for a command's JSON; nothing where there are none. */
export const unheldData = (unheld: readonly string[]) =>
  unheld.length > 0 ? { unheld: [...unheld], unheldAdvice: UNHELD_ADVICE } : {};

/**
 * The API's `serviceNotesLine`, passed on as it came: for a command's JSON
 * (`data`) and as its own line of the text (`lines`); nothing without one.
 */
export const notesLine = (line: string | undefined) => ({
  data: line ? { serviceNotesLine: line } : {},
  lines: line ? [line] : [],
});

/**
 * The API's `footerLinkWarning` (a banner without its floating button needs
 * a link in the footer of every page), passed on as it came: for a command's
 * JSON (`data`) and as its own line of the text (`lines`); nothing without one.
 */
export const footerLinkLines = (line: string | undefined) => ({
  data: line ? { footerLinkWarning: line } : {},
  lines: line ? [line] : [],
});

/** What the CLI reports of a bundle. */
export function bundleSummary(bundle: Bundle) {
  return {
    id: bundle.id,
    number: bundle.number,
    kind: bundle.kind,
    status: bundle.status,
    version: bundle.configVersionNumber,
    revision: bundle.revision,
    path: bundle.path,
    error: bundle.error,
    warning: bundle.warning,
    liveAt: bundle.liveAt,
  };
}

/**
 * The compliance warnings of a configuration version (a custom service set to
 * necessary, a hidden Reject, ...) for the text of a command: they never stop
 * it. `data` has them only when there are some.
 */
export function complianceWarningsOf(version: ConfigVersion) {
  const warnings = version.complianceWarnings ?? [];
  return {
    data: warnings.length > 0 ? { warnings } : {},
    lines: warnings.map(
      (warning) => `Warning: ${warning.message} (${warning.path})`,
    ),
  };
}

/** Notes of the findings report (limits and non-fatal problems of its inputs). */
export function reportNotes(result: Record<string, unknown>): string[] {
  const report = result.findingsReport as { notes?: unknown } | undefined;
  return Array.isArray(report?.notes)
    ? report.notes.filter((note): note is string => typeof note === "string")
    : [];
}

export async function fetchResult(
  client: ApiClient,
  siteId: string,
  scanId: string,
): Promise<Record<string, unknown>> {
  return (await fetchReport(client, siteId, scanId)).result;
}

/**
 * A finished scan's result with the hosts a hosted platform shares and what
 * the latest scan's items hold each by (the answer's `sharedHosts` and
 * `sharedHostPatterns`), which `findTrackerService` needs to see a tracker
 * there held by its paths.
 */
export async function fetchReport(
  client: ApiClient,
  siteId: string,
  scanId: string,
): Promise<{
  result: Record<string, unknown>;
  sharedHosts: SharedHostPatterns;
}> {
  const answer = await client.get<{
    result: Record<string, unknown>;
    sharedHosts?: string[];
    sharedHostPatterns?: Record<string, string[]>;
  }>(`${sitePath(siteId)}/scans/${encodeURIComponent(scanId)}/result`);
  return { result: answer.result, sharedHosts: sharedHostPatternsOf(answer) };
}

interface Counts {
  problem: number;
  warning: number;
  info: number;
}

const countOf = (findings: Finding[]): Counts => ({
  problem: findings.filter((f) => f.severity === "problem").length,
  warning: findings.filter((f) => f.severity === "warning").length,
  info: findings.filter((f) => f.severity === "info").length,
});

/** Counts per kind; technical facts and legal assessments are never added together. */
export function summarize(findings: Finding[]) {
  return {
    technical: countOf(findings.filter((f) => f.kind === "technical")),
    legalAssessments: countOf(
      findings.filter((f) => f.kind === "legal-assessment"),
    ),
  };
}

const total = (counts: Counts) => counts.problem + counts.warning + counts.info;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line: technical findings and legal assessments, counted apart. */
export function summaryLine(findings: Finding[]): string {
  const { technical, legalAssessments } = summarize(findings);
  return `${plural(total(technical), "technical finding")} (${technical.problem} problems, ${technical.warning} warnings, ${technical.info} info), ${plural(total(legalAssessments), "legal assessment")} (non-binding)`;
}

function describe(finding: Finding): string[] {
  const cited = finding.requirements?.length
    ? ` (${finding.requirements.join(", ")})`
    : "";
  const sentence = (value: string) => value.trim().replace(/[.!?…]+$/u, "");
  const detail = finding.detail.trim();
  // One sentence says it already once; a detail that only announces what
  // follows („Seen:“) has nothing here to follow it.
  const head = `  [${finding.severity}] ${finding.title}${cited}`;
  const line =
    detail === "" ||
    sentence(detail) === sentence(finding.title) ||
    detail.endsWith(":")
      ? head
      : `${head}: ${finding.detail}`;
  return [
    line,
    ...(finding.recommendation
      ? [`      Recommendation: ${finding.recommendation}`]
      : []),
  ];
}

/**
 * The findings as the report orders them, in two sections: observed facts,
 * then legal assessments, which are labeled as non-binding opinions. Services
 * the script holds nothing of (`unheld`) follow the facts, with what to do
 * about them instead of their findings' recommendation.
 */
export function findingLines(
  findings: Finding[],
  notes: string[] = [],
  unheld: readonly string[] = [],
) {
  const technical = findings.filter((f) => f.kind === "technical");
  const legal = findings.filter((f) => f.kind === "legal-assessment");
  const lines: string[] = [];
  if (technical.length > 0) {
    lines.push("Technical findings:", ...technical.flatMap(describe));
  }
  if (unheld.length > 0) {
    lines.push(
      `Services OKConsent's script holds nothing of: ${unheld.join(", ")}`,
      `  ${UNHELD_ADVICE}`,
    );
  }
  if (legal.length > 0) {
    lines.push(
      "Legal assessments (non-binding opinions, not legal advice):",
      ...legal.flatMap(describe),
    );
  }
  if (notes.length > 0) lines.push("Notes:", ...notes.map((n) => `  ${n}`));
  return lines;
}
