/**
 * What the banner's script holds of a service until consent, from its rules
 * alone. A catalog entry and a configuration's service both have these fields.
 * No Zod here, as in `placeholders.ts`, so a page can use it while editing.
 */

/** The rule lists a service's `block` carries, as both the catalog and a configuration have them. */
interface BlockRules {
  resources: readonly unknown[];
  functions: readonly unknown[];
  network: readonly unknown[];
}

/**
 * Whether the proposal holds an entry's servers by the exact addresses the
 * scan saw them at. Not for a necessary service, which is never held, nor for
 * one the banner hands to its platform's consent interface (`consentInterface`),
 * which holds it there: for these the scan attributes whole hosts beside the
 * entry's own signals, and adds no rule.
 */
export function holdsByAddress(entry: {
  legalBasisHint: "consent" | "legitimate-interest" | "necessary";
  consentInterface?: unknown;
}): boolean {
  return (
    entry.legalBasisHint !== "necessary" && entry.consentInterface === undefined
  );
}

/**
 * Whether anything can allow a service on a page: not one nobody has named
 * (`detailsMissing` in a site's script, which `liveConfig` sets on exactly
 * those). Such a service stays held as a refused one is:
 * no category, „Alle akzeptieren“, box, placeholder, JavaScript call or stored
 * choice allows it. Read in a site's script only, never on a stored
 * configuration, where the mark means its details are not entered yet.
 */
export function canBeAllowed(service: {
  detailsMissing?: true | undefined;
}): boolean {
  return service.detailsMissing !== true;
}

/**
 * Whether the banner asks the visitor about a service: one that needs consent,
 * is the site's, not a well-known player on stand-by (`standby`), which waits
 * behind its placeholder alone, and can be allowed at all (`canBeAllowed`).
 * The one rule for whether a site shows a banner (`siteRequiresConsent`), what
 * its first screen states and which services it lists.
 */
export function asksConsent(service: {
  requiresConsent: boolean;
  standby?: true | undefined;
  detailsMissing?: true | undefined;
}): boolean {
  return service.requiresConsent && !service.standby && canBeAllowed(service);
}

/**
 * The site's categories the banner offers: each but one whose services are
 * all held without an offer (`canBeAllowed`), so neither the settings show it
 * nor „Alle akzeptieren“, a choice or a stored one accepts it, and no Consent
 * Mode signal of it is granted. A category without a service of the site
 * stays, as its own box accepts it. Players on stand-by are not the site's.
 */
export function offeredCategories<Category extends string>(config: {
  categories: readonly Category[];
  services: readonly {
    category: string;
    standby?: true | undefined;
    detailsMissing?: true | undefined;
  }[];
}): Category[] {
  return config.categories.filter((category) => {
    const own = config.services.filter(
      (service) => service.category === category && !service.standby,
    );
    return own.length === 0 || own.some(canBeAllowed);
  });
}

/**
 * Whether a service always needs consent (`requiresConsent: true`), so the
 * owner cannot switch it off: its platform's consent interface holds it until
 * the visitor consents (`consentInterface`). The configuration schema refuses
 * such a service that needs none, and the dashboard shows its box ticked and
 * disabled.
 */
export function consentFixed(service: { consentInterface?: unknown }): boolean {
  return service.consentInterface !== undefined;
}

/**
 * The platforms whose consent interface one of the site's services is handed
 * to: the platforms the banner's script tells the visitor's choice. The
 * runtime's build and start and the scanner's check all ask this.
 */
export function platformTypes<Type extends string>(
  services: readonly {
    consentInterface?: { type: Type } | undefined;
  }[],
): Set<Type> {
  return new Set(
    services.flatMap((service) =>
      service.consentInterface ? [service.consentInterface.type] : [],
    ),
  );
}

/**
 * Whether the banner's script keeps the consent cookie's value also in the
 * browser's local storage, under the cookie's name: on a site that hands a
 * service to Wix's consent interface, as Wix's servers delete every cookie Wix
 * does not list as its own while the visitor's Wix consent policy is
 * restrictive. The runtime's store and the legal texts both ask this.
 */
export function keepsConsentCopy(config: {
  services: readonly { consentInterface?: { type: string } | undefined }[];
}): boolean {
  return config.services.some(
    (service) => service.consentInterface?.type === "wix",
  );
}

/**
 * A service's embed: of its fields only its frames' addresses hold anything;
 * its boxes, launcher and notice say where the placeholder goes.
 */
interface EmbedRules {
  iframeUrls?: readonly unknown[] | undefined;
  [field: string]: unknown;
}

/**
 * Whether the banner can hold a service itself until consent: it has block
 * rules for the service's scripts, functions or requests, or frames of its
 * embed, or it hands the visitor's choice to the platform's consent interface,
 * which holds it. Block rules for cookies or storage alone don't stop a
 * service loading, nor do an embed's boxes, launcher or notice, which only say
 * where its placeholder goes.
 */
export function canHold(service: {
  block: BlockRules;
  embed?: EmbedRules | undefined;
  consentInterface?: unknown;
}): boolean {
  return (
    service.block.resources.length +
      service.block.functions.length +
      service.block.network.length >
      0 ||
    (service.embed?.iframeUrls?.length ?? 0) > 0 ||
    service.consentInterface !== undefined
  );
}

/**
 * What an agent or developer does about services a check names that the
 * banner's script holds nothing of (the findings' `unheld`): their fix is a
 * change to the site's code, as for a tag in the page, not the findings' own
 * recommendation to add them to the configuration. The dashboard's message for
 * the web developer gives the same step.
 */
export const UNHELD_ADVICE =
  'Our script cannot hold these services back on its own: no rule holds them, so adding them to the configuration alone does not stop them loading before consent, whatever their findings recommend. Change the tags of these services so that they load only after consent (the explicit markup of OKConsent\'s script: type="text/plain", data-okc-service and data-okc-src; on the Next.js App Router, a ConsentGate), and add each one the configuration does not have yet to it: only then does it load after consent. If the site no longer uses one, remove its tag instead.';

/**
 * Whether the banner's script holds anything of a service until consent: any
 * block rule (scripts, functions, requests, cookies, storage keys; the
 * first-party guard holds cookies and storage keys back by theirs) or an
 * embed's frames. Wider than `canHold`, which is whether the service itself
 * waits to load.
 */
export function holdsAnything(service: {
  block: BlockRules & {
    cookies: readonly unknown[];
    storageKeys: readonly unknown[];
  };
  embed?: EmbedRules | undefined;
  consentInterface?: unknown;
}): boolean {
  return (
    canHold(service) ||
    service.block.cookies.length + service.block.storageKeys.length > 0
  );
}
