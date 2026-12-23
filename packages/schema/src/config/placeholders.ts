/**
 * What is still a placeholder in a site's configuration (they count as open
 * issues). No Zod here, as in `tracker.ts`.
 *
 * The configuration says so itself: `detailsMissing` marks a service added from a
 * finding (in a site's script, one nobody has named: `liveConfig`), the
 * purpose it starts with says so in words, the catalog's self-hosted
 * services name no real company or link, and `linksMissing` marks a site's own
 * links in each language. A configuration an agent wrote without these marks has
 * none of them: only the marks count, and addresses on example.com.
 */
import {
  CONFIGURABLE_CATEGORIES,
  resolveCategoryDescription,
  resolveCategoryPurpose,
} from "./default-texts";
import { asksConsent } from "./holding";
import { namesOf, type ServiceNames } from "./service-name";
import { isPlaceholderPurpose, setHeldPurpose } from "./tracker";
import type { ConfigService, Language, SiteConfig } from "./types";

export type ServiceDetail = "provider" | "purpose" | "privacyLink";
export type SiteLink = "privacyPolicy" | "imprint";
/** A site link's field in a language's texts. */
export type SiteLinkField = "privacyPolicyUrl" | "imprintUrl";

/** The order a language looks for another's link in: the setup asks for the German ones. */
const LINK_LANGUAGES = ["de", "en"] as const satisfies readonly Language[];

/** One thing the owner still has to fill in. */
export type OpenDetail =
  | {
      subject: "service";
      serviceId: string;
      /** The service's names, for `serviceName` in the reader's language. */
      service: ServiceNames;
      field: ServiceDetail;
    }
  | { subject: "site"; field: SiteLink };

const SITE_LINK_TEXT = {
  privacyPolicy: "privacyPolicyUrl",
  imprint: "imprintUrl",
} as const satisfies Record<SiteLink, string>;

const SITE_LINKS = Object.keys(SITE_LINK_TEXT) as SiteLink[];

/**
 * A provider that still stands for "the operator of the service" (the catalog's
 * self-hosted services, such as Matomo): the owner names the real company.
 */
export const providerIsPlaceholder = (
  service: Pick<ConfigService, "provider">,
): boolean => /^placeholder\b/i.test(service.provider.name.trim());

/**
 * The catalog's placeholder for the operator of a self-hosted instance
 * ("Placeholder: operator of the self-hosted … instance (the website
 * operator)"), of software that may run on the
 * owner's server. Another placeholder says that no source names the provider.
 */
export const providerIsSelfHostedPlaceholder = (service: {
  provider: { name: string };
}): boolean =>
  /^placeholder:\s*operator of the self-hosted\b/i.test(
    service.provider.name.trim(),
  );

/**
 * Whether the site's operator runs the service themselves: a provider the
 * owner answered so (`siteOperator`), or a provider still naming the catalog's
 * self-hosted placeholder while the catalog did not decide otherwise
 * (`catalog`, carried by `withCatalogFacts`), and on the owner's own server
 * (`onOwnServer`, the catalog's decision) for catalog services. The one rule
 * for delivery and for configurations without catalog facts: there a provider
 * still naming the placeholder is the site's operator until the owner names
 * one.
 */
export function providerIsSelfRun(
  service: {
    provider: {
      name: string;
      siteOperator?: true | undefined;
      catalog?: true | undefined;
    };
  },
  onOwnServer?: boolean,
): boolean {
  if (onOwnServer !== undefined) {
    return (
      onOwnServer &&
      (service.provider.siteOperator === true ||
        providerIsSelfHostedPlaceholder(service))
    );
  }
  if (service.provider.siteOperator === true) return true;
  if (service.provider.catalog === true) return false;
  return providerIsSelfHostedPlaceholder(service);
}

/** The address the catalog gives a service with no real privacy link, and the scan a site it cannot address: example.com is reserved, never a real page. */
const linkIsPlaceholder = (url: string): boolean => {
  try {
    return new URL(url).hostname === "example.com";
  } catch {
    return false;
  }
};

/** A language's own link, once it is known: its language does not mark it, and it is not on example.com. */
function knownLink(
  texts: SiteConfig["texts"],
  language: Language,
  link: SiteLinkField,
): string | null {
  const own = texts[language];
  if (!own || own.linksMissing?.includes(link) || linkIsPlaceholder(own[link]))
    return null;
  return own[link];
}

/**
 * The address the banner links a site's privacy policy or imprint with in a
 * language: the language's own once it is known, else the
 * one known in another language, German first, as the setup asks only for the
 * German links; null while none is known, and the banner shows no link.
 */
export function siteLink(
  texts: SiteConfig["texts"],
  language: Language,
  link: SiteLinkField,
): string | null {
  return (
    knownLink(texts, language, link) ??
    LINK_LANGUAGES.map((other) => knownLink(texts, other, link)).find(
      (known) => known !== null,
    ) ??
    null
  );
}

/**
 * The pages OKConsent hosts of the site's own legal texts that are online now
 * (the owner published them, and the plan hosts them), by link and language.
 */
export type HostedLinks = {
  [Link in SiteLinkField]?: Record<Language, string> | undefined;
};

/**
 * The hosted page the banner links in a language in place of a link of the
 * site's own: only where the owner has none for that text in any language
 * (`siteLink`; one they entered means they host the text elsewhere, and it
 * wins); null otherwise, or while nothing is hosted (`hosted`). The one rule
 * of what the banner is built with (`withHostedLinks`), what the owner is
 * asked for, and what the Banner page shows at the link's field.
 */
export function hostedLink(
  texts: SiteConfig["texts"],
  language: Language,
  link: SiteLinkField,
  hosted: HostedLinks = {},
): string | null {
  return siteLink(texts, language, link) === null
    ? (hosted[link]?.[language] ?? null)
    : null;
}

/**
 * The configuration with the hosted pages in place of the site's links the
 * owner has none of (`hostedLink`), unmarked: what the banner is built from
 * (`buildBundle`), and what everything that asks the owner for the site's
 * links reads (`openDetails`, `linksToAsk`), so a hosted text is never asked
 * for. A service marked as added from a finding (`detailsMissing`) that still
 * has the site's privacy policy as its provider's link, the stand-in it
 * starts with (`addTrackerService`), gets the page that replaced it: its link
 * stays a placeholder (`openDetails`), which no banner shows, never the
 * owner's old address as the third party's. Never stored: the owner's
 * configuration keeps its own links and marks, and the hosted pages leave the
 * banner as they go offline.
 */
export function withHostedLinks<
  T extends Pick<SiteConfig, "texts"> & Partial<Pick<SiteConfig, "services">>,
>(config: T, hosted: HostedLinks | undefined): T {
  if (!hosted) return config;
  const texts: SiteConfig["texts"] = { ...config.texts };
  /** A replaced privacy policy's address, and the page in its place. */
  const replaced = new Map<string, string>();
  let changed = false;
  for (const language of Object.keys(texts) as Language[]) {
    for (const link of Object.values(SITE_LINK_TEXT)) {
      const current = texts[language];
      if (!current) continue;
      const address = hostedLink(config.texts, language, link, hosted);
      if (address === null) continue;
      if (link === "privacyPolicyUrl") replaced.set(current[link], address);
      const { linksMissing, ...rest } = current;
      const left = linksMissing?.filter((marked) => marked !== link);
      texts[language] = {
        ...rest,
        [link]: address,
        ...(left?.length && { linksMissing: left }),
      };
      changed = true;
    }
  }
  if (!changed) return config;
  const services = config.services?.map((service) => {
    const page = replaced.get(service.provider.privacyPolicyUrl);
    return service.detailsMissing === true && page !== undefined
      ? {
          ...service,
          provider: { ...service.provider, privacyPolicyUrl: page },
        }
      : service;
  });
  return { ...config, texts, ...(services && { services }) };
}

/** What of a service the rules below read. */
type ServiceFacts = Pick<
  ConfigService,
  "name" | "provider" | "disclosure" | "detailsMissing"
>;

/**
 * The given languages (`languages`, usually the site's) in which a service's
 * purpose is still ours (`isPlaceholderPurpose`). A disclosure of a language
 * not given is not read: with the site's languages, one the site no longer
 * has, which visitors never see and nothing asks for.
 */
export function heldPurposeLanguages(
  service: Pick<ConfigService, "disclosure">,
  languages: readonly Language[],
): Language[] {
  return languages.filter((language) => {
    const text = service.disclosure[language];
    return text !== undefined && isPlaceholderPurpose(text.purpose);
  });
}

/**
 * Whether a service's company is still open as its own name: a service added
 * from a finding (`detailsMissing`) whose company nobody has named
 * (`provider.named` marks an explicit company that happens to equal the
 * service's own name).
 */
export const providerIsOpen = (
  service: Pick<ConfigService, "name" | "provider" | "detailsMissing">,
): boolean =>
  service.detailsMissing === true &&
  service.provider.name === service.name &&
  service.provider.named !== true;

/**
 * Whether a service's company and purpose are still open, as `openDetails`
 * finds them: the company while it says it is a placeholder, and of a marked
 * service while it still has the service's name; the purpose while one of the
 * site's languages has one that is ours (`heldPurposeLanguages`).
 */
function openNames(service: ServiceFacts, languages: readonly Language[]) {
  const marked = service.detailsMissing === true;
  return {
    marked,
    provider: providerIsPlaceholder(service) || providerIsOpen(service),
    purpose: heldPurposeLanguages(service, languages).length > 0,
  };
}

/**
 * Whether nobody has named a service that needs consent yet: a purpose of it
 * is still ours, or it was
 * added from a finding (`detailsMissing`) and its company is still open. The
 * banner holds such a service and never offers it to visitors until the owner
 * names its company and purpose (`liveConfig`). One the owner says needs no
 * consent (`requiresConsent: false`, also one set to necessary) is not: it
 * runs as the owner decided. A catalog service whose operator is a
 * placeholder (a self-hosted Umami or Matomo) is named: it has a real purpose
 * and its own question. Its privacy link does not decide this, nor a purpose
 * in a language the site no longer has (`languages`, the site's). Reads a
 * stored configuration's service and a published one's alike.
 */
export function unnamed(
  service: ServiceFacts & Pick<ConfigService, "requiresConsent">,
  languages: readonly Language[],
): boolean {
  if (!service.requiresConsent) return false;
  const open = openNames(service, languages);
  return open.purpose || (open.marked && open.provider);
}

/**
 * Whether the banner asks about any configured service (`asksConsent`) of the
 * configuration as visitors get it, where a service nobody has named carries
 * the mark (`liveConfig`, `unnamed`); if not, no banner is shown. A stand-by
 * player alone shows none, nor does a tracker nobody has named. Reads a
 * stored configuration and a site's script's alike. The one rule for the
 * Banner page's "no banner" notice, the preview, the warnings and the check.
 */
export function siteRequiresConsent(
  config: Pick<SiteConfig, "services" | "languages">,
): boolean {
  return config.services.some((service) =>
    asksConsent({
      ...service,
      detailsMissing: unnamed(service, config.languages) ? true : undefined,
    }),
  );
}

/**
 * The configuration's placeholders: its services' in order, then its own links.
 * A catalog service with a real company has none. The company and the purpose
 * are open as `openNames` finds them, the purpose in the site's languages
 * (`languages`); the privacy link while it is on
 * example.com, and of a marked service while it is the site's own address,
 * which is what such a service starts with. A marked service that shows none of
 * these (its fields were edited, and nobody said they are real) still has the
 * link: only that cannot be told from its value. A site's link is one while a
 * language has none known, of its own or another's (`siteLink`).
 */
export function openDetails(
  config: Pick<SiteConfig, "services" | "texts" | "languages">,
): OpenDetail[] {
  const texts = Object.values(config.texts).flatMap((text) =>
    text === undefined ? [] : [text],
  );
  const sitePolicies = texts.map((text) => text.privacyPolicyUrl);
  const services = config.services.flatMap((service): OpenDetail[] => {
    const { marked, provider, purpose } = openNames(service, config.languages);
    const url = service.provider.privacyPolicyUrl;
    // A service the site's operator runs themselves links the site's own
    // privacy policy: that link is not a provider placeholder to ask for.
    const operator = service.provider.siteOperator === true;
    const link =
      !operator &&
      (linkIsPlaceholder(url) ||
        (marked && (sitePolicies.includes(url) || !(provider || purpose))));
    const fields: ServiceDetail[] = [
      ...(provider ? (["provider"] as const) : []),
      ...(purpose ? (["purpose"] as const) : []),
      ...(link ? (["privacyLink"] as const) : []),
    ];
    return fields.map((field) => ({
      subject: "service",
      serviceId: service.id,
      service: namesOf(service),
      field,
    }));
  });
  const languages = Object.keys(config.texts) as Language[];
  const links = SITE_LINKS.filter((link) =>
    languages.some(
      (language) =>
        siteLink(config.texts, language, SITE_LINK_TEXT[link]) === null,
    ),
  );
  return [
    ...services,
    ...links.map((field): OpenDetail => ({ subject: "site", field })),
  ];
}

/**
 * The configuration as a published banner gets it: no placeholder address
 * reaches a visitor. Each language's site links are what
 * `siteLink` gives, "" while none is known, a service's privacy link is ""
 * while `openDetails` finds it open, without its pages in other languages
 * (`privacyPolicyUrls`), and its company is the service's own name
 * while open, so no placeholder name reaches a visitor either: a service that
 * may run on the owner's server (its operator not named), a host the check
 * holds, or a company no source names. A service on the owner's own server
 * whose operator nobody has named, that is one still naming the catalog's
 * placeholder for the operator (`providerIsSelfHostedPlaceholder`), is marked
 * as the site's operator (`provider.siteOperator`): the runtime names it
 * „Betreiber dieser Website“, not after the service, which would read as a
 * company of that name. A purpose that is still ours is the one
 * we set now (`setHeldPurpose`). The runtime shows no link without an address:
 * the site's links are left out, and a company is named without a link; it
 * counts and lists a service named only by its own name under it
 * (`companiesOf`), and shows no provider for it while it has no link
 * (`companyUnknown`). A service nobody has named (`unnamed`) carries
 * `detailsMissing`, and no other does: in a site's script the mark means the
 * banner holds the service and never offers it (`asksConsent`, `canBeAllowed`).
 * Generated texts are resolved here, not stored: a purpose or category
 * description our defaults wrote follows the current category and whether the
 * site's operator runs the service themselves (`siteOperator`); a handwritten
 * text and a placeholder stay. The owner markers (`purposeOwner`,
 * `descriptionOwner`) are removed from every service and category, necessary
 * ones included, so no build path delivers them. Everything else is the
 * configuration as it is.
 */
export function liveConfig<
  T extends Pick<SiteConfig, "services" | "texts" | "languages">,
>(config: T): T {
  const live = structuredClone(config);
  const open = (field: ServiceDetail) =>
    new Set(
      openDetails(config).flatMap((detail) =>
        detail.subject === "service" && detail.field === field
          ? [detail.serviceId]
          : [],
      ),
    );
  const openLinks = open("privacyLink");
  const openProviders = open("provider");
  const unnamedIds = new Set(
    config.services
      .filter((service) => unnamed(service, config.languages))
      .map((service) => service.id),
  );
  const hasSitePolicy = (Object.keys(config.texts) as Language[]).some(
    (language) => siteLink(config.texts, language, "privacyPolicyUrl") !== null,
  );
  for (const service of live.services) {
    if (
      openLinks.has(service.id) ||
      (service.provider.siteOperator === true && !hasSitePolicy)
    ) {
      // Its pages in other languages go with it: no link while it is open,
      // and a service the site's operator runs themselves has no provider
      // link while the site has no privacy policy.
      service.provider.privacyPolicyUrl = "";
      delete service.provider.privacyPolicyUrls;
    }
    if (openProviders.has(service.id)) {
      // One on the owner's own server whose operator nobody has named is the
      // site's operator (`siteOperator`), which the banner names as such.
      if (providerIsSelfRun(service)) {
        service.provider.siteOperator = true;
      }
      service.provider.name = service.name;
    }
    // The markers only let the rules tell an explicit company from an open
    // provider while `detailsMissing` marks a missing link and let the catalog
    // decision lead the placeholder text; visitors get none of them.
    delete service.provider.named;
    delete service.provider.catalog;
    setHeldPurpose(service);
    if (unnamedIds.has(service.id)) service.detailsMissing = true;
    else delete service.detailsMissing;
    if (service.category !== "necessary") {
      const selfRun = service.provider.siteOperator === true;
      for (const [language, text] of Object.entries(service.disclosure)) {
        if (!text || (language !== "de" && language !== "en")) continue;
        const ownerWritten = text.purposeOwner === true;
        const purpose = resolveCategoryPurpose(
          language,
          service.category,
          text.purpose,
          selfRun,
          ownerWritten,
        );
        if (purpose !== undefined) text.purpose = purpose;
      }
    }
    // The owner markers are ours, never the visitor's: resolved above, they
    // leave every service, a necessary one included.
    for (const text of Object.values(service.disclosure)) {
      if (text) delete text.purposeOwner;
    }
  }
  for (const language of Object.keys(live.texts) as Language[]) {
    const texts = live.texts[language];
    if (!texts) continue;
    for (const link of Object.values(SITE_LINK_TEXT)) {
      texts[link] = siteLink(config.texts, language, link) ?? "";
    }
    for (const category of CONFIGURABLE_CATEGORIES) {
      const copy = texts.categories?.[category];
      if (!copy) continue;
      const offered = live.services.filter(
        (service) =>
          service.category === category &&
          service.standby !== true &&
          service.detailsMissing !== true,
      );
      // A player on stand-by of another company can join the category once
      // the visitor allows it in its placeholder; a self-run description
      // would then no longer be true for the settings' list.
      const standbyOther = live.services.some(
        (service) =>
          service.category === category &&
          service.standby === true &&
          service.detailsMissing !== true &&
          service.provider.siteOperator !== true,
      );
      const selfRun =
        !standbyOther &&
        offered.length > 0 &&
        offered.every((service) => service.provider.siteOperator === true);
      const ownerWritten = copy.descriptionOwner === true;
      const description = resolveCategoryDescription(
        language,
        category,
        copy.description,
        selfRun,
        ownerWritten,
      );
      if (description !== undefined) copy.description = description;
    }
    // The owner marker leaves every category, a necessary one included (it is
    // not resolved).
    for (const copy of Object.values(texts.categories ?? {})) {
      if (copy) delete copy.descriptionOwner;
    }
  }
  return live;
}
