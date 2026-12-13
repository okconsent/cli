import { randomUUID } from "node:crypto";
import type { ConfigVersion, Scan } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  connect,
  fetchFindings,
  fetchResult,
  findingLines,
  flag,
  notesLine,
  reportNotes,
  resolveSiteId,
  secondsOption,
  sitePath,
  summarize,
  summaryLine,
  text,
  unheldData,
  waitForScan,
} from "./shared";

interface Proposal {
  config: { services?: { id?: string }[] };
  pending: { kind: string; id: string }[];
}

async function proposalOf(
  client: Awaited<ReturnType<typeof connect>>["client"],
  siteId: string,
): Promise<Proposal | null> {
  try {
    return await client.get<Proposal>(`${sitePath(siteId)}/proposal`);
  } catch (error) {
    if (
      error instanceof CliError &&
      (error.code === "proposal_not_found" ||
        error.code === "proposal_not_ready")
    ) {
      return null;
    }
    throw error;
  }
}

/** Starts a discovery scan, waits for it and prints the findings and the proposal. */
export async function scan(runtime: Runtime, args: Args): Promise<Outcome> {
  const { client, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);

  const options: Record<string, unknown> = {};
  const url = text(args, "url");
  if (url) options.url = url;
  const maxPages = text(args, "max-pages");
  if (maxPages) options.maxPages = Number(maxPages);

  const started = await client.post<Scan>(
    `${sitePath(siteId)}/scans`,
    { type: "discovery", options },
    { "idempotency-key": randomUUID() },
  );
  if (flag(args, "no-wait")) {
    return {
      data: { scan: started },
      text: `Started discovery scan ${started.id} (${started.status}). Check it with \`${PRODUCT} status\`.`,
    };
  }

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
  const notes = reportNotes(await fetchResult(client, siteId, finished.id));
  const proposal = await proposalOf(client, siteId);

  let draft: { number: number; created: boolean } | null = null;
  if (flag(args, "create-draft")) {
    if (!proposal) {
      throw new CliError(
        "proposal_not_ready",
        "The scan produced no proposal to create a draft from.",
      );
    }
    const existing = await client.getOptional<ConfigVersion>(
      `${sitePath(siteId)}/draft`,
    );
    if (existing) {
      draft = { number: existing.number, created: false };
    } else {
      const created = await client.post<ConfigVersion>(
        `${sitePath(siteId)}/draft`,
        { fromProposal: true },
      );
      draft = { number: created.number, created: true };
    }
  }

  const services = (proposal?.config.services ?? []).flatMap((service) =>
    service.id ? [service.id] : [],
  );
  const lines = [
    `Discovery scan ${finished.id} finished: ${summaryLine(findings)}.`,
    ...findingLines(findings, notes, unheld),
    ...owner.lines,
  ];
  if (proposal) {
    lines.push(
      `Proposal: ${services.length} services${services.length ? ` (${services.join(", ")})` : ""}; ${proposal.pending.length} items need a decision from an owner.`,
    );
  }
  if (draft) {
    lines.push(
      draft.created
        ? `Created draft ${draft.number} from the proposal.`
        : `Draft ${draft.number} exists already; left unchanged.`,
    );
  }

  return {
    data: {
      scan: finished,
      findings,
      ...unheldData(unheld),
      ...owner.data,
      summary: summarize(findings),
      notes,
      proposal: proposal ? { services, pending: proposal.pending } : null,
      ...(draft ? { draft } : {}),
    },
    text: lines.join("\n"),
  };
}
