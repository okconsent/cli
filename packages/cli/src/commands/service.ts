import {
  addTrackerService,
  findTrackerService,
  type SharedHostPatterns,
  type UnknownTracker,
} from "@okconsent/schema/tracker";
import type { SiteConfig } from "@okconsent/schema/types";
import type { Bundle, ConfigVersion, Scan } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  complianceWarningsOf,
  connect,
  fetchReport,
  resolveSiteId,
  sitePath,
  text,
} from "./shared";

const CATEGORIES = ["functional", "analytics", "marketing", "media"] as const;

/** The trackers of the site's newest verification, as its report lists them, and the hosts a hosted platform shares. */
async function latestTrackers(
  client: Awaited<ReturnType<typeof connect>>["client"],
  siteId: string,
): Promise<{ trackers: UnknownTracker[]; sharedHosts: SharedHostPatterns }> {
  const { scans } = await client.get<{ scans: Scan[] }>(
    `${sitePath(siteId)}/scans`,
    { type: "verification", limit: 1 },
  );
  const [latest] = scans;
  if (latest?.status !== "done") {
    throw new CliError(
      "no_verification",
      `There is no finished verification to take a tracker from. Run \`${PRODUCT} verify\` first.`,
    );
  }
  const { result, sharedHosts } = await fetchReport(client, siteId, latest.id);
  const { trackers } = result;
  return {
    trackers: Array.isArray(trackers) ? (trackers as UnknownTracker[]) : [],
    sharedHosts,
  };
}

/**
 * Adds a tracker the newest verification found as a custom service that needs
 * consent, to the draft (made from the published version when there is none).
 * The runtime then holds back its cookie, storage keys and requests until the
 * visitor accepts; an inline tracker's script does not change, a tag in the
 * page's own HTML is changed to explicit markup by hand. A service the draft
 * does not have yet needs an owner's approval (exit 2); run it again after.
 */
export async function service(runtime: Runtime, args: Args): Promise<Outcome> {
  const [action] = args.positionals;
  if (action !== "add") {
    throw new CliError(
      "usage_error",
      `Usage: ${PRODUCT} service add --tracker <id> [--category <category>]`,
    );
  }
  const trackerId = text(args, "tracker");
  if (!trackerId) {
    throw new CliError(
      "usage_error",
      `service add takes --tracker <id>, an id from the \`trackers\` of \`${PRODUCT} verify\`.`,
    );
  }
  const requested = text(args, "category");
  if (requested && !CATEGORIES.includes(requested as never)) {
    throw new CliError(
      "usage_error",
      `--category is one of ${CATEGORIES.join(", ")}.`,
    );
  }

  const { client, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);
  const { trackers, sharedHosts } = await latestTrackers(client, siteId);
  const tracker = trackers.find((candidate) => candidate.id === trackerId);
  if (!tracker) {
    // Only the ones this command would add.
    const confirmed = trackers
      .filter((t) => t.confidence === "confirmed")
      .map((t) => t.id);
    throw new CliError(
      "unknown_tracker",
      `The newest verification did not find ${trackerId}.${confirmed.length ? ` It found: ${confirmed.join(", ")}.` : " It found no confirmed unknown trackers."}`,
      { trackers: confirmed },
    );
  }

  if (tracker.confidence !== "confirmed") {
    throw new CliError(
      "suspected_tracker",
      `${tracker.id} is only suspected: verify did not see the value of a cookie that identifies the visitor go to that company, so it reports a warning and does not fail on it, and nothing is added. Tell the owner.`,
    );
  }

  const path = `${sitePath(siteId)}/draft`;
  // A draft someone changed between the read and the write is read again, once.
  for (let attempt = 1; ; attempt += 1) {
    const read = await client.getOptionalWithEtag<ConfigVersion>(path);
    const draft = read?.body ?? null;
    let base = draft?.config;
    if (!base) {
      // The version of the newest publication, live, on its way or failed, so
      // that what the owner last asked to publish does not vanish.
      const { bundles } = await client.get<{ bundles: Bundle[] }>(
        `${sitePath(siteId)}/bundles`,
        { limit: 1 },
      );
      const newest = bundles[0];
      const published = newest
        ? await client.getOptional<ConfigVersion>(
            `${sitePath(siteId)}/versions/${newest.configVersionNumber}`,
          )
        : null;
      base = published?.config;
    }
    if (!base) {
      throw new CliError(
        "no_draft",
        `There is no draft or published version to add the service to. Create the draft with \`${PRODUCT} scan --create-draft\`.`,
      );
    }
    const config = base as unknown as SiteConfig;

    const category = (requested ??
      tracker.category) as UnknownTracker["category"];
    const present = findTrackerService(config, tracker, sharedHosts);
    if (present) {
      return {
        data: {
          added: false,
          service: summary(present),
          draft: draft ? draftOf(draft) : null,
        },
        text: `${tracker.id} is already blocked by the service ${present.id}${draft ? ` in draft ${draft.number}` : " of the published version"}. Nothing changed.`,
      };
    }
    const { config: next, service: added } = addTrackerService(
      config,
      tracker,
      category,
    );
    let written: ConfigVersion;
    try {
      written = draft
        ? await client.request<ConfigVersion>("PUT", path, {
            body: { config: next },
            ...(read?.etag && { headers: { "if-match": read.etag } }),
          })
        : await client.post<ConfigVersion>(path, { config: next });
    } catch (error) {
      if (
        attempt === 1 &&
        error instanceof CliError &&
        error.code === "precondition_failed"
      ) {
        continue;
      }
      throw error;
    }

    const warnings = complianceWarningsOf(written);
    return {
      data: {
        added: true,
        service: summary(added),
        draft: draftOf(written),
        ...warnings.data,
        placeholders: ["provider", "privacyPolicyUrl", "disclosure"],
        next: `If the tracker has tags in the page's HTML, change them by hand to OKConsent's explicit markup using the service ID \`${added.id}\`. Then publish, deploy and verify again. Tell the owner what was added: ${added.id} (${added.category}), which blocks ${blocks(added)}, and that its provider and purpose are placeholders to fill in (dashboard: Services): until the owner names its company and purpose, the banner does not offer it to visitors, and after that it waits for consent. A cookie the server sets or a request the server makes is out of the runtime's reach: if verify still lists the tracker, tell the owner.`,
      },
      text: [
        `Added the custom service ${added.id} (${added.category}, needs consent) to draft ${written.number}: it blocks ${blocks(added)}, and the banner offers it to visitors only once the owner has named its company and purpose.`,
        "Its provider, privacy policy link and purpose are placeholders: the owner fills them in under Services in the dashboard.",
        ...warnings.lines,
        `Next: change any tracker tags in the page's HTML to explicit markup using \`${added.id}\`, then publish, deploy and verify again.`,
      ].join("\n"),
    };
  }
}

const draftOf = (version: ConfigVersion) => ({
  number: version.number,
  revision: version.revision,
});

type Added = ReturnType<typeof addTrackerService>["service"];

const summary = (added: Added) => ({
  id: added.id,
  name: added.name,
  category: added.category,
  requiresConsent: added.requiresConsent,
  cookies: added.block.cookies.map((rule) => rule.pattern),
  storageKeys: added.block.storageKeys.map((rule) => rule.pattern),
  requests: added.block.network.map((rule) => rule.pattern),
});

function blocks(added: Added): string {
  const parts = summary(added);
  return [
    parts.cookies.length ? `cookie ${parts.cookies.join(", ")}` : "",
    parts.storageKeys.length
      ? `storage key ${parts.storageKeys.join(", ")}`
      : "",
    parts.requests.length ? `requests to ${parts.requests.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
