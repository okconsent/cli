import { holdsByAddress } from "../config/holding";
import type { CatalogEntry } from "./entry";
import { platformFamilyMember } from "./family";
import { matchedByNamedOnly } from "./named-only";
import { matchesPattern } from "./patterns";

/**
 * Sample values for one catalog entry, taken from the vendor's documentation.
 * Every entry must detect them; only an entry held by address
 * (`holdsByAddress`) must also hold or clean up each one.
 */
export interface CatalogFixture {
  service: string;
  sources: string[];
  samples: {
    /**
     * Script URLs the service loads. Must be detected and blocked, or matched
     * by `corroborated` (the proposal then holds the address the scan saw).
     * Every `corroborated` rule needs a script or request sample.
     */
    scripts?: string[];
    /**
     * Network calls it makes (beacons, XHR, pixels). Must be blocked, or
     * matched by `corroborated` on a server a script sample of it comes from.
     */
    requests?: string[];
    /** Embed iframe URLs. Must match `embed` and be blocked. */
    iframes?: string[];
    /** Cookie names it sets. Must be detected and cleaned up. */
    cookies?: string[];
    /**
     * Cookie names it sets only on its own domain, from its frame or its
     * server (Vimeo's `vuid` on `.vimeo.com`). Must be detected, and no
     * cleanup rule may name them: no page of the site can delete them.
     */
    vendorCookies?: string[];
    /**
     * Storage keys it writes. Must be detected and cleaned up; by a hosted
     * platform's held part, which cannot detect one, blocked and cleaned up.
     */
    storageKeys?: string[];
    /** Global names it defines. Must be detected. */
    globals?: string[];
  };
}

const any = (patterns: readonly string[], value: string) =>
  patterns.some((pattern) => matchesPattern(pattern, value));

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
};

/**
 * Checks that the entry's detection, blocking and cleanup rules cover every
 * sample of its fixture. Returns one message per uncovered sample; empty means
 * the fixture passes. An entry that holds nothing by address
 * (`holdsByAddress`: a necessary one, or one its platform's consent interface
 * holds) owes only the detection of its samples. A part of a hosted platform's
 * family (`inFamily`), held by address or by its platform's consent
 * interface, has no storage key in `detect`, as an embed could write one: its
 * storage samples owe `block.storageKeys` and `cleanup.storageKeys` instead.
 */
export function fixtureCoverageProblems(
  entry: CatalogEntry,
  fixture: CatalogFixture,
  /** Whether the entry is of a hosted platform's family (one with `implies` or `consentInterface`, or one another entry implies). */
  options: { inFamily?: boolean } = {},
): string[] {
  const corroborated = entry.corroborated ?? { hosts: [], scriptUrls: [] };
  const byCorroborated = (url: string) =>
    any(corroborated.scriptUrls, url) || any(corroborated.hosts, hostOf(url));
  const inFamily = options.inFamily ?? false;
  const problems = holdsByAddress(entry)
    ? heldProblems(entry, fixture, byCorroborated, inFamily)
    : detectedProblems(entry, fixture, byCorroborated, inFamily);
  const { samples } = fixture;
  const urls = [...(samples.scripts ?? []), ...(samples.requests ?? [])];
  for (const pattern of corroborated.scriptUrls) {
    if (!urls.some((url) => matchesPattern(pattern, url))) {
      problems.push(`corroborated rule without a sample: ${pattern}`);
    }
  }
  for (const pattern of corroborated.hosts) {
    if (!urls.some((url) => matchesPattern(pattern, hostOf(url)))) {
      problems.push(`corroborated rule without a sample: ${pattern}`);
    }
  }
  for (const name of samples.globals ?? []) {
    if (!entry.detect.globals.includes(name)) {
      problems.push(`global not detected: ${name}`);
    }
  }
  for (const name of samples.vendorCookies ?? []) {
    if (!any(entry.detect.cookies, name)) {
      problems.push(`cookie not detected: ${name}`);
    }
    if (any(entry.cleanup.cookies, name)) {
      problems.push(`cookie of the vendor's own domain cleaned up: ${name}`);
    }
  }
  return problems;
}

/**
 * The block rules (`block.resources`, `block.network`, `embed.iframeUrls`) of
 * any entry that hold a sample address (a script, request or iframe of its
 * fixture) of an entry of a hosted platform's family (one with `implies` or
 * `consentInterface`, or one another entry implies) that is never held by
 * address (`holdsByAddress` false: the platform's necessary part, a part its
 * consent interface holds). Such an address is the platform's own, which the
 * site needs: a rule that holds it would break the site. A part of
 * the family that our script holds by its addresses (Wix's monitoring) may
 * hold its own samples, and any entry may hold them; its rules are checked
 * against the samples of every other member of the family, held ones too. One
 * message per rule and address; empty means none. `fixtures` by service id.
 */
export function platformAddressHolders(
  entries: readonly CatalogEntry[],
  fixtures: ReadonlyMap<string, CatalogFixture>,
): string[] {
  const inFamily = platformFamilyMember(entries);
  const heldPart = (entry: CatalogEntry) =>
    inFamily(entry) && holdsByAddress(entry);
  const addresses = entries.filter(inFamily).flatMap((member) => {
    const samples = fixtures.get(member.id)?.samples ?? {};
    return [
      ...(samples.scripts ?? []),
      ...(samples.requests ?? []),
      ...(samples.iframes ?? []),
    ].map((address) => ({
      member: member.id,
      held: holdsByAddress(member),
      address,
    }));
  });
  return entries.flatMap((holder) =>
    (
      [
        ["block.resources", holder.block.resources.map((r) => r.pattern)],
        ["block.network", holder.block.network.map((r) => r.pattern)],
        ["embed.iframeUrls", holder.embed?.iframeUrls ?? []],
      ] as const
    ).flatMap(([list, patterns]) =>
      patterns.flatMap((pattern) =>
        addresses
          .filter(
            ({ member, held, address }) =>
              member !== holder.id &&
              (!held || heldPart(holder)) &&
              matchesPattern(pattern, address),
          )
          .map(
            ({ member, address }) =>
              `${holder.id}: ${list} ${pattern} holds ${address}, an address of ${member} (a hosted platform's family)`,
          ),
      ),
    ),
  );
}

/**
 * What an entry that holds nothing by address leaves undetected of its
 * samples; a part of a family its platform's consent interface holds owes
 * its storage samples holding and deleting instead.
 */
function detectedProblems(
  entry: CatalogEntry,
  fixture: CatalogFixture,
  byCorroborated: (url: string) => boolean,
  inFamily: boolean,
): string[] {
  const { detect, embed } = entry;
  const { samples } = fixture;
  const problems: string[] = [];
  // Of the parts that hold nothing by address, only the one its platform's
  // consent interface holds owes its storage samples holding and deleting;
  // the necessary part owes their detection, as any entry does.
  const holdsStorage = inFamily && entry.consentInterface !== undefined;
  const detected = (url: string) =>
    any(detect.scriptUrls, url) ||
    any(detect.hosts, hostOf(url)) ||
    byCorroborated(url);
  for (const url of samples.scripts ?? []) {
    if (!detected(url)) problems.push(`script not detected: ${url}`);
  }
  for (const url of samples.requests ?? []) {
    if (!detected(url)) problems.push(`request not detected: ${url}`);
  }
  for (const url of samples.iframes ?? []) {
    if (!any(embed?.iframeUrls ?? [], url)) {
      problems.push(`iframe not in embed: ${url}`);
    }
  }
  for (const name of samples.cookies ?? []) {
    if (!any(detect.cookies, name))
      problems.push(`cookie not detected: ${name}`);
  }
  for (const key of samples.storageKeys ?? []) {
    if (holdsStorage) {
      if (
        !any(
          entry.block.storageKeys.map((r) => r.pattern),
          key,
        )
      ) {
        problems.push(`storage key not blocked: ${key}`);
      }
      if (!any(entry.cleanup.storageKeys, key)) {
        problems.push(`storage key not cleaned up: ${key}`);
      }
    } else if (!any(detect.storageKeys, key)) {
      problems.push(`storage key not detected: ${key}`);
    }
  }
  return problems;
}

/** What an entry held by address leaves undetected, unheld or not cleaned up of its samples. */
function heldProblems(
  entry: CatalogEntry,
  fixture: CatalogFixture,
  byCorroborated: (url: string) => boolean,
  inFamily: boolean,
): string[] {
  const { detect, block, cleanup, embed } = entry;
  const resources = block.resources.map((r) => r.pattern);
  const network = block.network.map((r) => r.pattern);
  const { samples } = fixture;
  const problems: string[] = [];

  // A sample a named-only rule matches (`namedOnly`) is named and never held.
  const named = (url: string) => matchedByNamedOnly(entry.namedOnly ?? [], url);
  const heldAnyhow = (url: string) =>
    any(resources, url) ||
    any(network, url) ||
    any(embed?.iframeUrls ?? [], url);
  for (const [kind, urls] of [
    ["script", samples.scripts ?? []],
    ["request", samples.requests ?? []],
  ] as const) {
    for (const url of urls.filter(named)) {
      if (heldAnyhow(url)) problems.push(`named-only ${kind} held: ${url}`);
    }
  }

  // A sample the second tier matches is held at the address the scan saw: the
  // proposal adds that address to the service's rules.
  for (const url of (samples.scripts ?? []).filter((url) => !named(url))) {
    if (any(detect.scriptUrls, url) || any(detect.hosts, hostOf(url))) {
      if (!any(resources, url)) problems.push(`script not blocked: ${url}`);
    } else if (!byCorroborated(url)) {
      problems.push(`script not detected: ${url}`);
      if (!any(resources, url)) problems.push(`script not blocked: ${url}`);
    }
  }
  // A request only the second tier matches is held only on a server that also
  // served a script it matches, as the scan attributes it.
  const servers = new Set(
    (samples.scripts ?? []).filter(byCorroborated).map(originOf),
  );
  const onServer = (url: string) =>
    byCorroborated(url) && servers.has(originOf(url));
  for (const url of (samples.requests ?? []).filter((url) => !named(url))) {
    if (!(any(network, url) || any(resources, url) || onServer(url))) {
      problems.push(`request not blocked: ${url}`);
    }
  }
  for (const url of samples.iframes ?? []) {
    if (!any(embed?.iframeUrls ?? [], url)) {
      problems.push(`iframe not in embed: ${url}`);
    }
    if (!any(resources, url)) problems.push(`iframe not blocked: ${url}`);
  }
  for (const name of samples.cookies ?? []) {
    if (!any(detect.cookies, name))
      problems.push(`cookie not detected: ${name}`);
    if (!any(cleanup.cookies, name)) {
      problems.push(`cookie not cleaned up: ${name}`);
    }
  }
  for (const key of samples.storageKeys ?? []) {
    // A family's part cannot detect a storage key: it holds and deletes it.
    if (inFamily) {
      if (
        !any(
          block.storageKeys.map((r) => r.pattern),
          key,
        )
      ) {
        problems.push(`storage key not blocked: ${key}`);
      }
    } else if (!any(detect.storageKeys, key)) {
      problems.push(`storage key not detected: ${key}`);
    }
    if (!any(cleanup.storageKeys, key)) {
      problems.push(`storage key not cleaned up: ${key}`);
    }
  }
  return problems;
}
