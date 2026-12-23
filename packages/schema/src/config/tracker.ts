/**
 * Custom services for unknown trackers. No Zod here (the CLI bundles this
 * module through `@okconsent/schema/tracker`); the report's schema of a
 * tracker is `unknownTrackerSchema` in `tracker-schema.ts`.
 */
import { CONFIG_LIMITS } from "../limits";
import { CONFIGURABLE_CATEGORIES, DEFAULT_TEXTS } from "./default-texts";
import type {
  ConfigService,
  ConfigurableCategory,
  Language,
  SiteConfig,
} from "./types";

/**
 * A tracker that no service in the configuration accounts for, as a
 * verification found it (`VerificationReport.trackers`): what it set and where
 * it sent requests, before consent or after Reject. `confirmed`: the value of
 * a cookie that identifies the visitor was carried in a request to that
 * company (the verification fails). `suspected`: anything less, including an
 * identifying cookie plus a tracking-like request without the value (a
 * warning).
 */
export interface UnknownTracker {
  /** `tracker:<registrable domain>`, or `tracker:first-party` for items of the site itself. */
  id: string;
  confidence: "confirmed" | "suspected";
  /** The other company's registrable domain; null for cookies and storage keys of the site itself. */
  domain: string | null;
  /** Origins that received requests, e.g. `https://tracker.example-analytics.test`. */
  origins: string[];
  /** Cookie names (an id-like part of a name is `*`). */
  cookies: string[];
  storageKeys: string[];
  /** Chosen from the evidence: `marketing` for advertising signals, else `analytics`. */
  category: ConfigurableCategory;
  states: ("first-visit" | "reject")[];
  /** One sentence for a person. */
  evidence: string;
  /**
   * The name visitors read, where it is not `domain`: for files on a public
   * library CDN their package (`@growthbook/growthbook`), for a tracker of the
   * site itself (`domain` null) the site's host. Absent otherwise.
   */
  name?: string | undefined;
  /**
   * The exact addresses (without a query string) to hold instead of its whole
   * origins: files on a public library CDN, whose origin serves the
   * libraries a site needs, and a tracker on the site's own server, whose
   * origin is the site. Absent otherwise.
   */
  urls?: string[] | undefined;
}

/**
 * The name a tracker goes by, for visitors and the owner: its `name`, else
 * its domain; null for a tracker of the site itself without a name, which a
 * page names in its own words. The one rule `trackerService` and the
 * dashboard's tracker cards follow.
 */
export const trackerNameOf = (
  tracker: Pick<UnknownTracker, "name" | "domain">,
): string | null => tracker.name ?? tracker.domain;

/** A service's category, `necessary` included. */
type Category = ConfigService["category"];

/** The room a service's id keeps for the `-2`, `-3`, … of another service of the same name (`trackerService`). */
const ID_SUFFIX = 4;

const slug = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");

/** A name a page set can hold `,` `;` `=` or spaces; a pattern cannot. */
const patternSafe = (name: string) => /^[^\s;,=]+$/.test(name);

/** The languages we set a purpose in. */
const LANGUAGES = Object.keys(DEFAULT_TEXTS) as Language[];

/** A category's label and description, as the banner's default texts have them: every category has its own. */
const categoryText = (language: Language, category: Category) =>
  DEFAULT_TEXTS[language].categories[category] as {
    label: string;
    description: string;
  };

/**
 * The purpose we set for a held tracker until the owner describes it (set by
 * us until the owner says otherwise), per language: a
 * sentence for visitors that claims no purpose, as nobody has named one, and
 * names no company. The same in every category, held or not.
 */
const HELD_PURPOSE: Record<Language, string> = {
  de: "Zweck nicht bekannt.",
  en: "Purpose not known.",
};

export function heldPurpose(language: Language, _category: Category): string {
  return HELD_PURPOSE[language];
}

/**
 * How the purpose we set read before (until 2026-11-09): a note that
 * we hold it and which category it is in. Configurations stored then still
 * have it, and it is still ours.
 */
const HELD_BEFORE: Record<
  Language,
  (label: string, description: string) => string
> = {
  de: (label, description) =>
    `Ein Dienst auf dieser Website, den wir bis zu Ihrer Einwilligung zurückhalten. Wir ordnen ihn der Kategorie „${label}“ zu: ${description}`,
  en: (label, description) =>
    `A service on this website that we hold back until you consent. We assign it to the category “${label}”: ${description}`,
};

/**
 * The sentences we set on 2026-11-23, until we settled on the one above, per
 * language: one for every category, and one per category, with the precaution
 * for `marketing`. Drafts stored that day can have them.
 */
const HELD_IN_BETWEEN: Record<
  Language,
  {
    unstated: string;
    classified: (label: string, precaution: boolean) => string;
  }
> = {
  de: {
    unstated:
      "Wofür dieser Dienst eingesetzt wird, hat der Betreiber der Website noch nicht angegeben.",
    classified: (label, precaution) =>
      `Zweck nicht bekannt; ${precaution ? "vorsichtshalber " : ""}als ${label} eingestuft und erst nach Ihrer Zustimmung geladen.`,
  },
  en: {
    unstated:
      "The website's operator has not yet stated what this service is used for.",
    classified: (label, precaution) =>
      `Purpose not known; classified as ${label}${precaution ? " as a precaution" : ""} and loaded only after you consent.`,
  },
};

/** The purposes we set now: one per language, the same in every category. */
const HELD_PURPOSES = new Set(
  LANGUAGES.map((language) => HELD_PURPOSE[language]),
);

/**
 * The placeholder purposes we set before, which configurations stored then
 * still have: the sentences in between, the category's description (until
 * 2026-11-23) and the note before it. They are no longer recognised as
 * placeholders, because the category's reviewed purpose sentence is the
 * category's description: a data migration converts every stored one to the
 * placeholder we set now.
 */
const LEGACY_HELD_PURPOSES = new Set(
  LANGUAGES.flatMap((language) => [
    HELD_IN_BETWEEN[language].unstated,
    ...(Object.keys(DEFAULT_TEXTS[language].categories) as Category[]).flatMap(
      (category) => {
        const { label, description } = categoryText(language, category);
        return [
          HELD_IN_BETWEEN[language].classified(label, category === "marketing"),
          description,
          HELD_BEFORE[language](label, description),
        ];
      },
    ),
  ]),
);

/** How the purpose of a tracker service started before we set one, per language: configurations stored then still have it. */
const PLACEHOLDER_START: Record<Language, string> = {
  en: "Not described yet.",
  de: "Noch nicht beschrieben.",
};

/** Whether a purpose starts with the placeholder text of before we set one. */
export const startsWithPlaceholderStart = (purpose: string): boolean =>
  Object.values(PLACEHOLDER_START).some((start) => purpose.startsWith(start));

/**
 * Whether a purpose is still ours, not the owner's: the one we set now
 * (`heldPurpose`, in any category). That is what marks it as not yet
 * described; visitors read only the words. Legacy texts of before are
 * converted by the data migration (`isLegacyPlaceholderPurpose`), which is
 * their only recognition: normal operation would otherwise read a purpose
 * the owner picked in the unknown-tool card as ours.
 */
export const isPlaceholderPurpose = (purpose: string): boolean =>
  HELD_PURPOSES.has(purpose);

/**
 * Whether a purpose is a placeholder of before (the sentences in between, a
 * category's description, the note before it, or the text that starts with
 * the placeholder of before): what a data migration converts to the one we
 * set now, so nothing that was unnamed is read as the owner's.
 */
export const isLegacyPlaceholderPurpose = (purpose: string): boolean =>
  LEGACY_HELD_PURPOSES.has(purpose) || startsWithPlaceholderStart(purpose);

/**
 * Gives every purpose of the service that is still ours the one we set now:
 * for a text of before. Changes `service`.
 */
export function setHeldPurpose(service: ConfigService): void {
  for (const [language, text] of Object.entries(service.disclosure)) {
    if (
      text &&
      LANGUAGES.includes(language as Language) &&
      isPlaceholderPurpose(text.purpose)
    ) {
      text.purpose = heldPurpose(language as Language, service.category);
    }
  }
}

/** The words of what a tracker did, per language. */
const WORDS: Record<
  Language,
  {
    cookie: string;
    storageKey: string;
    requests: string;
    more: (count: number) => string;
    and: string;
    /** The name of a tracker of the site itself. */
    firstParty: string;
  }
> = {
  en: {
    cookie: "cookie",
    storageKey: "storage key",
    requests: "requests to",
    more: (count) => `and ${count} more`,
    and: "and",
    firstParty: "This website's own tracker",
  },
  de: {
    cookie: "Cookie",
    storageKey: "Speicherschlüssel",
    requests: "Anfragen an",
    more: (count) => `und ${count} weitere`,
    and: "und",
    firstParty: "Tracker dieser Website",
  },
};

/** At most this many values of one kind, each cut to this length: the purpose stays within its limit. */
const LISTED = 3;
const LISTED_LENGTH = 80;

const listed = (values: readonly string[], language: Language) => {
  const shown = values
    .slice(0, LISTED)
    .map((value) =>
      value.length > LISTED_LENGTH
        ? `${value.slice(0, LISTED_LENGTH - 1)}…`
        : value,
    );
  const rest = values.length - shown.length;
  return [...shown, ...(rest > 0 ? [WORDS[language].more(rest)] : [])].join(
    ", ",
  );
};

/** What the tracker did, in `language`: its cookies, storage keys and requests. */
function whatOf(
  language: Language,
  cookies: readonly string[],
  storageKeys: readonly string[],
  requested: readonly string[],
): string {
  const words = WORDS[language];
  return [
    cookies.length ? `${words.cookie} ${listed(cookies, language)}` : "",
    storageKeys.length
      ? `${words.storageKey} ${listed(storageKeys, language)}`
      : "",
    requested.length ? `${words.requests} ${listed(requested, language)}` : "",
  ]
    .filter(Boolean)
    .join(` ${words.and} `);
}

const placeholder = (
  language: Language,
  category: Category,
  what: string,
): ConfigService["disclosure"][Language] => ({
  purpose: heldPurpose(language, category),
  // A sentence of its own: its first word starts with a capital letter
  // ("requests to …" is lower case inside a sentence).
  dataProcessed: `${what.charAt(0).toUpperCase()}${what.slice(1)}.`,
  retention: "unknown",
  thirdCountryTransfer: "unknown",
});

/** A tracker to hold: what a verification reports of one, or an uncertain item's. */
export type HeldTracker = UnknownTracker & {
  /**
   * Patterns of whole directories to hold instead of its whole origins
   * (`https://cdn.example.com/extensions/*`), beside `urls`: for a host it
   * shares with a platform whose own files are elsewhere on it.
   */
  prefixes?: readonly string[];
  /**
   * Whether it showed visitors something (an image, a video, a frame): its
   * service then gets a notice where its held part has no place of its own
   * (`embed.notice`). Decided by the caller (the API's `showsContent`).
   */
  shows?: boolean;
  /**
   * Whether the scan saw it track (a tracker signal, a cookie it set, a value
   * of the site's own cookies it received): its service says so (`tracks`).
   * Decided by the caller (the API's `tracksVisitors`).
   */
  tracks?: boolean;
};

/**
 * The patterns that hold one exact address (without a query string): the
 * address itself and the address with any query string.
 */
export const exactAddressPatterns = (url: string): string[] => [
  url,
  `${url}?*`,
];

/**
 * The URL patterns that hold a tracker's requests: its directories
 * (`prefixes`) and exact addresses (`urls`) where it has them, else its whole
 * origins. The one place that decides what holding it blocks; the dashboard's
 * „Für Entwickler“ line names the same.
 */
export const heldPatterns = (
  tracker: Pick<HeldTracker, "origins" | "urls" | "prefixes">,
): string[] =>
  tracker.urls || tracker.prefixes
    ? [
        ...(tracker.prefixes ?? []),
        ...(tracker.urls ?? []).flatMap(exactAddressPatterns),
      ]
    : tracker.origins.map((origin) => `${origin}/*`);

/**
 * The hosts a hosted platform shares, each with the patterns the latest scan's
 * uncertain item holds it by there (its `holding`), as a scan's result
 * answers them (`sharedHosts`, `sharedHostPatterns`). A host without patterns
 * had no such item.
 */
export type SharedHostPatterns = ReadonlyMap<string, readonly string[]>;

export const sharedHostPatternsOf = (answer: {
  sharedHosts?: readonly string[] | undefined;
  sharedHostPatterns?: Readonly<Record<string, readonly string[]>> | undefined;
}): SharedHostPatterns =>
  new Map(
    (answer.sharedHosts ?? []).map((host) => [
      host,
      answer.sharedHostPatterns?.[host] ?? [],
    ]),
  );

/**
 * The service of the configuration that already blocks this tracker: one whose
 * rules hold all of its request patterns (a tracker of another company's
 * server), or else all of its cookie and storage patterns. Running the command
 * again after it was done finds it instead of adding a second one. An origin
 * on a host a hosted platform shares (`sharedHosts`, by host name) is held by
 * its paths, never whole: by a service with every pattern the latest scan's
 * item holds that host by, and by none where there was no such item.
 */
export function findTrackerService(
  config: Pick<SiteConfig, "services">,
  tracker: UnknownTracker,
  sharedHosts: SharedHostPatterns = new Map(),
): ConfigService | undefined {
  const byPath = "urls" in tracker || "prefixes" in tracker;
  const shared = (origin: string) =>
    !byPath && sharedHosts.has(new URL(origin).hostname);
  const patterns = heldPatterns(tracker).filter(
    (_, at) => byPath || !shared(tracker.origins[at] ?? ""),
  );
  const pathsOn = tracker.origins.filter(shared);
  const cookies = tracker.cookies.filter(patternSafe);
  const keys = tracker.storageKeys.filter(patternSafe);
  return config.services.find((service) => {
    const network = service.block.network.map((rule) => rule.pattern);
    const has = (held: { pattern: string }[], wanted: string[]) =>
      wanted.every((pattern) => held.some((rule) => rule.pattern === pattern));
    if (patterns.length + pathsOn.length > 0) {
      return (
        patterns.every((pattern) => network.includes(pattern)) &&
        pathsOn.every((origin) => {
          const item = sharedHosts.get(new URL(origin).hostname) ?? [];
          return (
            item.length > 0 &&
            item.every((pattern) => network.includes(pattern))
          );
        })
      );
    }
    return (
      cookies.length + keys.length > 0 &&
      has(service.block.cookies, cookies) &&
      has(service.block.storageKeys, keys)
    );
  });
}

/**
 * The custom service that blocks a tracker until consent. It uses only what
 * the runtime can control: cookie writes, storage writes, and requests by
 * `fetch`, `XMLHttpRequest`, `sendBeacon`, pixels and tags (`queue`: released
 * in order when the visitor accepts). An inline or script-injected tracker
 * needs no change; a tracker tag in the page's own HTML is fetched by the
 * browser before any script, so it must be converted (`init`, or the
 * runtime's explicit markup) too. The provider is the tracker's address, the
 * purpose the one we set (`heldPurpose`), and `detailsMissing`
 * marks the service until the owner has filled them in. One that showed
 * something (`shows`) gets a notice for its held part (`embed.notice`).
 */
export function trackerService(
  tracker: HeldTracker,
  config: Pick<
    SiteConfig,
    "languages" | "defaultLanguage" | "texts" | "services"
  >,
  category: ConfigurableCategory = tracker.category,
): ConfigService {
  // A visitor reads the name in every language (`trackerNameOf`): a CDN's file
  // goes by its package, a tracker of the site itself by the name given (the
  // site's host), else by words of the default language, never by a cookie
  // name or a path.
  const named = trackerNameOf(tracker);
  // Within a configuration's limits, as a CDN's file can have a long name:
  // the id with room for the `-2` of a second service of that name.
  // A name without an ASCII letter or digit goes by its domain's slug.
  const base = (
    tracker.domain && named
      ? slug(named) || slug(tracker.domain) || "tracker"
      : "first-party-tracker"
  )
    .slice(0, CONFIG_LIMITS.id - ID_SUFFIX)
    .replace(/-+$/, "");
  const taken = new Set(config.services.map((s) => s.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  const full = named ?? WORDS[config.defaultLanguage].firstParty;
  const name =
    full.length > CONFIG_LIMITS.name
      ? `${full.slice(0, CONFIG_LIMITS.name - 1)}…`
      : full;
  const patterns = heldPatterns(tracker);
  const cookies = tracker.cookies.filter(patternSafe);
  const storageKeys = tracker.storageKeys.filter(patternSafe);
  const requested =
    tracker.urls || tracker.prefixes
      ? [...(tracker.prefixes ?? []), ...(tracker.urls ?? [])].map((url) => {
          const { host, pathname } = new URL(url);
          return `${host}${pathname}`.replace(/\*$/, "");
        })
      : tracker.origins.map((origin) => new URL(origin).host);

  const policy =
    config.texts[config.defaultLanguage]?.privacyPolicyUrl ??
    Object.values(config.texts)[0]?.privacyPolicyUrl ??
    "";
  return {
    id,
    name,
    provider: { name, privacyPolicyUrl: policy },
    category,
    requiresConsent: true,
    block: {
      action: "queue",
      resources: patterns.map((pattern) => ({ pattern })),
      functions: [],
      cookies: cookies.map((pattern) => ({ pattern })),
      storageKeys: storageKeys.map((pattern) => ({ pattern })),
      network: patterns.map((pattern) => ({ pattern })),
    },
    cleanup: { cookies, storageKeys },
    ...(tracker.shows && { embed: { notice: true } }),
    ...(tracker.tracks && { tracks: true }),
    detailsMissing: true,
    facts: { profiling: "unknown", outsideEea: "unknown" },
    disclosure: Object.fromEntries(
      config.languages.map((language) => [
        language,
        placeholder(
          language,
          category,
          whatOf(language, cookies, storageKeys, requested),
        ),
      ]),
    ),
  } as ConfigService;
}

/**
 * Makes a category a used one, with the product's draft texts, if it was not
 * (a service in an unused category is invalid). Changes `config`.
 */
export function useCategory(
  config: SiteConfig,
  category: ConfigurableCategory,
): void {
  if (!config.categories.includes(category)) {
    config.categories = CONFIGURABLE_CATEGORIES.filter(
      (candidate) =>
        candidate === category || config.categories.includes(candidate),
    );
  }
  for (const language of config.languages) {
    const texts = config.texts[language];
    if (texts && !texts.categories[category]) {
      texts.categories[category] = {
        ...categoryText(language, category),
      };
    }
  }
}

/**
 * Takes a category out of the configuration's used ones once no service is in
 * it: the one category move rule for a choice and the dashboard's recovery.
 */
export function dropCategoryIfUnused(
  config: Pick<SiteConfig, "categories" | "services">,
  category: ConfigService["category"],
): void {
  if (config.services.some((service) => service.category === category)) return;
  config.categories = config.categories.filter((used) => used !== category);
}

/**
 * The configuration with the tracker added as a custom service, in a category
 * that is then a used one. Nothing else changes; the revision is fixed by the
 * platform when the draft is published.
 */
export function addTrackerService(
  base: SiteConfig,
  tracker: HeldTracker,
  category: ConfigurableCategory = tracker.category,
): { config: SiteConfig; service: ConfigService } {
  const config = structuredClone(base);
  const service = trackerService(tracker, config, category);
  config.services.push(service);
  useCategory(config, category);
  return { config, service };
}
