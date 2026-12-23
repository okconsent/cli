import { z } from "zod";
import {
  categorySchema,
  consentInterfaceSchema,
  consentModeSignalSchema,
  disclosureTextSchema,
  embedSchema,
  factsSchema,
  privacyPolicyUrlsSchema,
  providerSchema,
} from "../catalog/entry";
import { repeatedInterfaces } from "../catalog/family";
import { blockRulesSchema, cleanupRulesSchema } from "../catalog/rules";
import { CONFIG_LIMITS, DESCRIPTION_LIMIT, tooLong, tooMany } from "../limits";
import { DEFAULT_THEME } from "./default-theme";
import { consentFixed } from "./holding";

/** The only configuration format version. Bump on breaking changes only. */
export const SCHEMA_VERSION = 1;

/**
 * Highest revision a configuration may carry: one below the largest 32-bit
 * integer, so the platform can always add one in an integer column.
 */
export const MAX_REVISION = 2_147_483_646;

/** A trimmed, non-empty text of at most `max` characters. */
const text = (max: number) => z.string().trim().min(1).max(max, tooLong(max));

const name = text(CONFIG_LIMITS.name);
const description = text(CONFIG_LIMITS.text);
const url = z.httpUrl().max(CONFIG_LIMITS.url, tooLong(CONFIG_LIMITS.url));
const id = z.string().max(CONFIG_LIMITS.id, tooLong(CONFIG_LIMITS.id));

export const languageSchema = z.enum(["de", "en"]);

/** Categories an owner can switch on; `necessary` is implicit and always on. */
export const configurableCategorySchema = z.enum([
  "functional",
  "analytics",
  "marketing",
  "media",
]);

/** An object with an optional entry per language; completeness is checked per site. */
function perLanguage<T extends z.ZodType>(schema: T) {
  return z.strictObject({ de: schema.optional(), en: schema.optional() });
}

function unique<T extends z.ZodType>(schema: T) {
  return z.array(schema).refine((list) => new Set(list).size === list.length, {
    message: "must not contain duplicates",
  });
}

/** Defaults are the parsed empty object, so each field keeps one source of truth. */
function withDefaults<T extends z.ZodObject>(schema: T) {
  return schema.default(() => schema.parse({}) as never);
}

// --- services ---------------------------------------------------------------

/**
 * A service's disclosure as a configuration stores it: the catalog's text,
 * and `purposeOwner` where the owner wrote the purpose. Delivery resolves only
 * our stored defaults and keeps an owner-written purpose, also where it matches
 * one of them.
 */
const configDisclosureTextSchema = disclosureTextSchema.extend({
  purposeOwner: z.literal(true).optional(),
});

export const configServiceSchema = z.strictObject({
  id: id.regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "must be kebab-case: lowercase letters, digits and single hyphens",
  ),
  name,
  /**
   * `privacyPolicyUrls`: the provider's privacy pages in other languages
   * (`privacyPolicyUrlsSchema`). Delivering adds the catalog's for a catalog
   * service that still has the catalog's main link, and the site's own
   * privacy policy for one on the owner's own server (`withCatalogFacts`), so
   * each page takes what `privacyPolicyUrl` takes, http too.
   *
   * `siteOperator`: the provider is the operator of the site itself, whom
   * nobody has named yet (a service on the owner's own server that still
   * names the catalog's placeholder for the operator). The banner names it
   * „Betreiber dieser Website“ / "Operator of this website". Set where a
   * configuration is delivered (`liveConfig`); a named operator has its name.
   *
   * `named`: the owner explicitly answered who runs the service in the
   * unknown-tool card (another company, also one named exactly like its
   * service, or the site's operator), so the service's own name as provider
   * is a company and not an open placeholder while `detailsMissing` marks its
   * missing privacy link. Delivered configurations do not carry it.
   *
   * `catalog`: delivery-time marker that the catalog's facts were applied to
   * this service (`withCatalogFacts`), so `liveConfig` follows the catalog's
   * own-server decision over the provider text; never stored and removed
   * before visitors get the configuration.
   */
  provider: providerSchema.pick({ name: true, privacyPolicyUrl: true }).extend({
    privacyPolicyUrls: privacyPolicyUrlsSchema(url).optional(),
    siteOperator: z.literal(true).optional(),
    catalog: z.literal(true).optional(),
    named: z.literal(true).optional(),
  }),
  category: categorySchema,
  /** Decided per site; the SaaS derives the default from the catalog's legalBasisHint. */
  requiresConsent: z.boolean(),
  block: blockRulesSchema.default(() => blockRulesSchema.parse({})),
  cleanup: cleanupRulesSchema.default(() => cleanupRulesSchema.parse({})),
  consentMode: unique(consentModeSignalSchema).min(1).optional(),
  embed: embedSchema.optional(),
  /**
   * The hosted platform's consent interface that holds the service until
   * consent: the banner tells it the visitor's choice for this purpose.
   * Copied from the catalog entry.
   */
  consentInterface: consentInterfaceSchema.optional(),
  disclosure: perLanguage(configDisclosureTextSchema),
  /**
   * What the first screen of the banner states about the services that need
   * consent. Absent means unknown, which the banner never reads as "no" and
   * the dashboard shows as missing.
   */
  facts: factsSchema.default({ profiling: "unknown", outsideEea: "unknown" }),
  /**
   * In a stored configuration: set on a service that was added from a finding
   * (an unknown tracker) until the owner has entered its provider and privacy
   * policy link; its provider, link and purpose start as placeholders. The
   * legal texts are not generated while it is set, and the dashboard shows it.
   * In a site's script (the configuration as visitors get it, `liveConfig`):
   * set exactly on a service nobody has named, its provider or purpose still
   * open (`unnamed`); the banner holds it and never offers it. The mark is not
   * part of the consent scope, and a service nobody has named is left out of
   * it.
   */
  detailsMissing: z.literal(true).optional(),
  /**
   * Set where the platform knows that the service's host tracks visitors: the
   * scan saw it fire a tracker signal, set a cookie or receive a value of the
   * site's own cookies. It records what the scan saw: the runtime holds every
   * image of a held service, its small ones too, whether or not it is set.
   */
  tracks: z.literal(true).optional(),
  /**
   * Set on a well-known player the platform adds where it delivers a
   * configuration because the scan did not find it (`withStandbyPlayers`):
   * its frames wait behind a placeholder, and a visitor allows it there, by
   * itself. It is not one of the site's services: the banner neither lists it
   * nor shows because of it, accepting its category does not allow it, and its
   * category need not be a used one. It needs consent.
   */
  standby: z.literal(true).optional(),
});

// --- texts ------------------------------------------------------------------

const categoryTextSchema = z.strictObject({
  label: name,
  description,
  /**
   * The owner wrote this description; delivery never replaces it, also where
   * it matches one of our default descriptions.
   */
  descriptionOwner: z.literal(true).optional(),
});

export const languageTextsSchema = z.strictObject({
  title: name,
  /** The owner's own short paragraph above the banner's facts; absent: none. */
  description: text(DESCRIPTION_LIMIT).optional(),
  acceptAll: name,
  rejectAll: name,
  settings: name,
  save: name,
  close: name,
  /** Required for `necessary` and every used category. */
  categories: z.strictObject({
    necessary: categoryTextSchema.optional(),
    functional: categoryTextSchema.optional(),
    analytics: categoryTextSchema.optional(),
    marketing: categoryTextSchema.optional(),
    media: categoryTextSchema.optional(),
  }),
  privacyPolicyUrl: url,
  imprintUrl: url,
  /**
   * The links of this language that are still placeholders: the schema needs a
   * URL, so a scan that found no link, or a new draft, writes an address that
   * looks like any other. Saving a value takes its mark off; the dashboard lists
   * what is left. Absent means none. Not part of the consent scope.
   */
  linksMissing: unique(z.enum(["privacyPolicyUrl", "imprintUrl"])).optional(),
});

// --- ui ---------------------------------------------------------------------

const hexColor = z
  .string()
  .regex(
    /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
    "must be a hex color such as #1d4ed8",
  );

/** The defaults come from the design tokens (`DEFAULT_THEME`, generated). */
export const themeSchema = withDefaults(
  z.strictObject({
    primaryColor: hexColor.default(DEFAULT_THEME.primaryColor),
    backgroundColor: hexColor.default(DEFAULT_THEME.backgroundColor),
    textColor: hexColor.default(DEFAULT_THEME.textColor),
    fontFamily: text(CONFIG_LIMITS.fontFamily)
      .regex(/^[^;{}<>\\]+$/, "must not contain ; { } < > or \\")
      .default(DEFAULT_THEME.fontFamily),
    borderRadius: z
      .string()
      .max(CONFIG_LIMITS.cssLength, tooLong(CONFIG_LIMITS.cssLength))
      .regex(
        /^(0|\d+(\.\d+)?(px|rem|em))$/,
        "must be a length such as 8px or 0.5rem",
      )
      .default(DEFAULT_THEME.borderRadius),
    /**
     * The buttons that decide, Accept and Reject alike: `filled` (absent) in
     * `primaryColor`, or `outlined`, a border in `primaryColor` around a label
     * in `textColor`. Never one button alone, so the two stay equal.
     */
    buttonStyle: z.enum(["filled", "outlined"]).optional(),
    /**
     * The label color of those buttons: the site's own as the scan reads it,
     * white where the site shows none. It shows where it reads on the button
     * (4.5:1); elsewhere the label takes the nearest shade of `primaryColor`
     * that does. Absent (the neutral looks, OKConsent's own): black or white
     * on a filled button, whichever reads better, and `textColor` on an
     * outlined one.
     */
    buttonTextColor: hexColor.optional(),
    /**
     * The colors for a visitor whose device is set to dark mode, where the
     * banner follows it: present, the banner switches between these and the
     * colors above with the visitor's setting, also while it is open; absent,
     * it keeps the colors above. Font, corners and button shape are shared.
     * Its `buttonTextColor` is the site's label color in dark mode. The
     * labels follow the same rule on the dark colors as above: absent, they
     * are black or white.
     */
    dark: z
      .strictObject({
        primaryColor: hexColor,
        backgroundColor: hexColor,
        textColor: hexColor,
        buttonTextColor: hexColor.optional(),
      })
      .optional(),
  }),
);

export const firstLayerSchema = withDefaults(
  z.strictObject({
    /** Hiding Reject deviates from the compliant default and is reported. */
    showReject: z.boolean().default(true),
    /** Unequal button weight deviates from the compliant default and is reported. */
    equalWeight: z.boolean().default(true),
    /**
     * „Save selection“ on the settings screen is weighted like „Accept all“
     * where on, else an outlined button like Settings. Turning it off is no deviation and is not
     * reported. Optional in the type for configurations built by hand; the
     * schema fills an omitted value true.
     */
    equalSaveWeight: z.boolean().default(true).optional(),
  }),
);

export const uiSchema = withDefaults(
  z
    .strictObject({
      layout: z.enum(["box", "bar"]).default("box"),
      /**
       * `box`: bottom-center (a wide card, the default), bottom-left,
       * bottom-right, center. `bar`: top, bottom.
       */
      position: z
        .enum([
          "bottom-center",
          "bottom-left",
          "bottom-right",
          "center",
          "top",
          "bottom",
        ])
        .default("bottom-center"),
      theme: themeSchema,
      /**
       * Which look the owner chose for the theme, so that it is never guessed
       * from the colours: `site` (the look the scan read from the site; a
       * proposal has it where the scan read one), `light` or `dark` (the
       * neutral looks), or `custom` (the owner's own values). Absent in a
       * configuration from before it was kept. The banner reads only whether
       * it is `site`: that look's box steps off the page's colour, which is
       * its background; a later scan never changes it.
       */
      look: z.enum(["site", "light", "dark", "custom"]).optional(),
      firstLayer: firstLayerSchema,
      floatingButton: z.boolean().default(true),
    })
    .superRefine((ui, ctx) => {
      const allowed =
        ui.layout === "bar"
          ? ["top", "bottom"]
          : ["bottom-center", "bottom-left", "bottom-right", "center"];
      if (!allowed.includes(ui.position)) {
        ctx.addIssue({
          code: "custom",
          path: ["position"],
          message: `must be one of ${allowed.join(", ")} for layout "${ui.layout}"`,
        });
      }
    }),
);

// --- storage, consent mode, records -----------------------------------------

export const storageSchema = withDefaults(
  z.strictObject({
    cookieName: z
      .string()
      .max(CONFIG_LIMITS.cookieName, tooLong(CONFIG_LIMITS.cookieName))
      .regex(
        /^[A-Za-z0-9_.-]+$/,
        "must contain only letters, digits, _, . and -",
      )
      .default("okc_consent"),
    /** Browsers cap cookie lifetime at 400 days. */
    lifetimeDays: z.number().int().min(1).max(400).default(365),
  }),
);

const consentStateSchema = z.enum(["granted", "denied"]);

export const consentModeConfigSchema = withDefaults(
  z.strictObject({
    enabled: z.boolean().default(false),
    /** Values set before any Google tag runs. */
    defaults: withDefaults(
      z.strictObject({
        ad_storage: consentStateSchema.default("denied"),
        analytics_storage: consentStateSchema.default("denied"),
        ad_user_data: consentStateSchema.default("denied"),
        ad_personalization: consentStateSchema.default("denied"),
        functionality_storage: consentStateSchema.default("granted"),
        personalization_storage: consentStateSchema.default("denied"),
        security_storage: consentStateSchema.default("granted"),
      }),
    ),
    /** Milliseconds Google tags wait for the update after the defaults. */
    waitForUpdate: z.number().int().min(0).max(10000).default(500),
    /** Signals granted when a category is accepted. */
    mapping: withDefaults(
      z.strictObject({
        functional: unique(consentModeSignalSchema).default([
          "personalization_storage",
        ]),
        analytics: unique(consentModeSignalSchema).default([
          "analytics_storage",
        ]),
        marketing: unique(consentModeSignalSchema).default([
          "ad_storage",
          "ad_user_data",
          "ad_personalization",
        ]),
        media: unique(consentModeSignalSchema).default([]),
      }),
    ),
  }),
);

/**
 * Where the runtime posts consent records. The platform writes it when it
 * publishes, from its own address: a public one in production, and the local
 * API's in development and tests (`http://localhost:3000`,
 * `http://127.0.0.1:4111`), whose host is no domain name and which `url`
 * therefore refuses. Records are on for every site, so each local
 * publication carries such an address. Only outside production: the hosted
 * platform refuses to start in production with a local address for its
 * records, and every publication writes the endpoint from that setting,
 * whatever the draft says, so no production configuration carries one.
 */
const recordsEndpoint = z
  .url({
    protocol: z.regexes.httpProtocol,
    hostname: new RegExp(
      `${z.regexes.domain.source}|^(?:localhost|127\\.0\\.0\\.1)$`,
    ),
  })
  .max(CONFIG_LIMITS.url, tooLong(CONFIG_LIMITS.url));

export const recordsSchema = withDefaults(
  z
    .strictObject({
      enabled: z.boolean().default(false),
      endpoint: recordsEndpoint.optional(),
    })
    .superRefine((records, ctx) => {
      if (records.enabled && records.endpoint === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["endpoint"],
          message: "is required when records are enabled",
        });
      }
    }),
);

/**
 * Where the visitor made the decision a consent record holds, sent with the
 * record (`place`): the banner's first layer, its settings however they were
 * opened, a placeholder's „immer laden“, or the site's code through the
 * JavaScript API (`acceptAll`, `rejectAll`, `choose`).
 */
export const recordPlaceSchema = z.enum([
  "banner",
  "settings",
  "placeholder",
  "code",
]);

// --- site configuration -----------------------------------------------------

export const siteConfigSchema = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    siteId: text(CONFIG_LIMITS.id),
    /** Increases only when purposes or services change; visitors decide again. */
    revision: z.number().int().min(1).max(MAX_REVISION),
    languages: unique(languageSchema).min(1),
    defaultLanguage: languageSchema,
    categories: unique(configurableCategorySchema),
    services: z
      .array(configServiceSchema)
      .max(CONFIG_LIMITS.services, tooMany(CONFIG_LIMITS.services, "services")),
    texts: perLanguage(languageTextsSchema),
    ui: uiSchema,
    storage: storageSchema,
    consentMode: consentModeConfigSchema,
    records: recordsSchema,
  })
  .superRefine((config, ctx) => {
    if (!config.languages.includes(config.defaultLanguage)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultLanguage"],
        message: `must be one of the configured languages (${config.languages.join(", ")})`,
      });
    }

    const used = new Set<string>(["necessary", ...config.categories]);
    const seen = new Set<string>();
    config.services.forEach((service, index) => {
      if (service.standby && !service.requiresConsent) {
        ctx.addIssue({
          code: "custom",
          path: ["services", index, "requiresConsent"],
          message:
            "must be true for a stand-by service (standby): it waits behind its placeholder until the visitor allows it",
        });
      }
      // Necessary services always run; one that waits for consent belongs to
      // the category of its purpose, where the visitor can allow it.
      if (service.category === "necessary" && service.requiresConsent) {
        ctx.addIssue({
          code: "custom",
          path: ["services", index, "category"],
          message:
            'must not be "necessary" for a service that needs consent (requiresConsent): necessary services always run, so put it in the category of its purpose, for example "functional"',
        });
      }
      if (!service.standby && !used.has(service.category)) {
        ctx.addIssue({
          code: "custom",
          path: ["services", index, "category"],
          message: `"${service.category}" is not a used category; add it to categories`,
        });
      }
      if (seen.has(service.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["services", index, "id"],
          message: `duplicate service id "${service.id}"`,
        });
      }
      seen.add(service.id);
      // The platform holds it until consent; one that needs none would be
      // told "no" for its purpose and never run.
      if (consentFixed(service) && !service.requiresConsent) {
        ctx.addIssue({
          code: "custom",
          path: ["services", index, "requiresConsent"],
          message:
            "must be true for a service handed to its platform's consent interface (consentInterface): the platform holds it until the visitor consents",
        });
      }
      for (const language of config.languages) {
        if (service.disclosure[language] === undefined) {
          ctx.addIssue({
            code: "custom",
            path: ["services", index, "disclosure", language],
            message: `is required because "${language}" is a configured language`,
          });
        }
      }
    });
    for (const { index, first, type, purpose } of repeatedInterfaces(
      config.services,
    )) {
      ctx.addIssue({
        code: "custom",
        path: ["services", index, "consentInterface"],
        message: `another service ("${first}") is handed to ${type}'s purpose "${purpose}" already: one service per platform and purpose`,
      });
    }

    for (const language of config.languages) {
      const texts = config.texts[language];
      if (texts === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["texts", language],
          message: `is required because "${language}" is a configured language`,
        });
        continue;
      }
      for (const category of used) {
        if (
          texts.categories[category as keyof typeof texts.categories] ===
          undefined
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["texts", language, "categories", category],
            message: `is required because "${category}" is a used category`,
          });
        }
      }
    }
  });
