import { z } from "zod";
import { holdsByAddress } from "../config/holding";
import { providerIsSelfHostedPlaceholder } from "../config/placeholders";
import { CONSENT_SIGNALS } from "../consent-signals";
import { CONFIG_LIMITS, tooLong, tooMany } from "../limits";
import { namesRootAddress } from "./family";
import { matchedByNamedOnly } from "./named-only";
import { urlPatternSchema } from "./patterns";
import {
  blockRulesSchema,
  cleanupRulesSchema,
  corroboratedRulesSchema,
  detectRulesSchema,
  EMBEDDABLE_DETECT,
  HOST_PATH_MESSAGE,
  NARROW_PATH_MESSAGE,
  namesHostPath,
  namesNarrowPath,
} from "./rules";
import { matchesPattern } from "./wildcard";

export const categorySchema = z.enum([
  "necessary",
  "functional",
  "analytics",
  "marketing",
  "media",
]);

export const legalBasisHintSchema = z.enum([
  "consent",
  "legitimate-interest",
  "necessary",
]);

export const consentModeSignalSchema = z.enum(CONSENT_SIGNALS);

const nonEmpty = z.string().trim().min(1);
const disclosureField = nonEmpty.max(
  CONFIG_LIMITS.disclosure,
  tooLong(CONFIG_LIMITS.disclosure),
);

/** A fact that may be unknown; never guess. */
const textOrUnknown = disclosureField.describe(
  'Free text, or the literal "unknown" when the fact is not established.',
);

/** A provider's privacy page in one language: https only. */
const languagePageUrl = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(CONFIG_LIMITS.url, tooLong(CONFIG_LIMITS.url));

/**
 * The provider's privacy pages in other languages, by a site language (`de`,
 * `en`, the configuration's languages): only for a language whose page is not
 * the main one (`privacyPolicyUrl`). A visitor in that language is linked
 * there, every other visitor to the main page (`privacyLinkOf`). `page` is the
 * rule for one address: https only in the catalog; a site's configuration
 * takes what its `privacyPolicyUrl` takes, as delivering may put the site's
 * own links there.
 */
export const privacyPolicyUrlsSchema = <T extends z.ZodType<string>>(page: T) =>
  z
    .strictObject({ de: page.optional(), en: page.optional() })
    .refine((pages) => Object.keys(pages).length > 0, {
      message: "must name the page of at least one language",
    });

export const providerSchema = z.strictObject({
  name: nonEmpty.max(CONFIG_LIMITS.name, tooLong(CONFIG_LIMITS.name)),
  address: nonEmpty,
  /**
   * ISO 3166-1 alpha-2, or "unknown" when the sources don't name it. Unknown
   * never means self-hosted: a self-hosted entry's provider name is a placeholder.
   */
  country: z.union([
    z.literal("unknown"),
    z.string().regex(/^[A-Z]{2}$/, "must be an ISO 3166-1 alpha-2 code"),
  ]),
  /**
   * The provider's privacy policy: its English or international page where it
   * has one, else its only page.
   */
  privacyPolicyUrl: z
    .httpUrl()
    .max(CONFIG_LIMITS.url, tooLong(CONFIG_LIMITS.url)),
  privacyPolicyUrls: privacyPolicyUrlsSchema(languagePageUrl).optional(),
});

export const disclosureTextSchema = z.strictObject({
  /**
   * The service's name in this language, where a label of ours reads
   * differently there („Shopify Präferenzen“ for "Shopify Preferences");
   * absent: `name`. Vendors' product names have none.
   */
  name: nonEmpty
    .max(CONFIG_LIMITS.name, tooLong(CONFIG_LIMITS.name))
    .optional(),
  purpose: disclosureField,
  dataProcessed: disclosureField,
  retention: textOrUnknown,
  thirdCountryTransfer: textOrUnknown,
});

export const disclosureSchema = z.strictObject({
  de: disclosureTextSchema,
  en: disclosureTextSchema,
});

export {
  type DisclosureTextField,
  disclosureTextFields,
} from "../config/catalog-disclosure";

/**
 * A former text a correction only reworded: it says the same as the current
 * text about what is collected, by whom and where it goes, so the consent
 * scope reads it as the current text and the correction asks no visitor
 * again. Only on the fields the consent scope reads.
 */
const sameMeaningTextSchema = z
  .strictObject({
    text: disclosureField,
    sameMeaning: z.literal(true),
  })
  .describe(
    "A former text that says the same as the current text about what is collected, by whom and where it goes: the correction asks no visitor again.",
  );

/** The former texts of a field the consent scope reads: plain, or marked. */
const formerScopeTexts = z
  .array(z.union([disclosureField, sameMeaningTextSchema]))
  .min(1)
  .optional();

/**
 * The former texts of one language's disclosure, per field, that a catalog
 * correction replaced: delivery recognises a stored text that is one of them
 * and delivers the current text (`withCatalogFacts`), so existing sites follow
 * the correction without a migration.
 */
const formerDisclosureTextSchema = z
  .strictObject({
    name: z.array(disclosureField).min(1).optional(),
    purpose: formerScopeTexts,
    dataProcessed: formerScopeTexts,
    retention: z.array(disclosureField).min(1).optional(),
    thirdCountryTransfer: formerScopeTexts,
  })
  .refine((texts) => Object.keys(texts).length > 0, {
    message: "must name a field's former text",
  })
  .meta({ minProperties: 1 });

export const formerDisclosureSchema = z
  .strictObject({
    de: formerDisclosureTextSchema.optional(),
    en: formerDisclosureTextSchema.optional(),
  })
  .refine((texts) => Object.keys(texts).length > 0, {
    message: "must name the former text of at least one language",
  })
  .meta({ minProperties: 1 });

/** A fact the banner's first screen states; `unknown` is never read as `no`. */
export const factSchema = z.enum(["yes", "no", "unknown"]);

/**
 * The facts of a service that the first screen of the banner states besides
 * its purpose and provider (DSK Rn. 53 and 119): whether individual profiles
 * are built or ads personalised, whether data is processed outside the EEA,
 * and whether the service passes data on to further advertising partners.
 * `yes` and `no` only where the provider's own documentation states it;
 * anything operator-dependent, self-hosted or not stated is `unknown`.
 */
export const factsSchema = z.strictObject({
  /** Profiles of visitors are built (also from other sites) or ads personalised. */
  profiling: factSchema,
  /** Data goes to, or is processed in, countries outside the EEA. */
  outsideEea: factSchema,
  /**
   * The service passes data on to further advertising partners (ad networks
   * that auction or serve ads), beyond the company named as its provider: the
   * first screen's recipients sentence then adds „und weitere Werbepartner“ /
   * "and further advertising partners". Absent counts as `unknown`, which
   * adds nothing to the sentence.
   */
  furtherPartners: factSchema.optional(),
});

/**
 * What a held part shows the visitor, for its placeholder's title ("Video from
 * YouTube"): a player, a map, reviews, a payment message, a chat, an ad slot,
 * a form's spam protection (`captcha`: asked for at the form that needs it) or
 * anything else (`content`, also when absent).
 */
export const embedKindSchema = z.enum([
  "video",
  "map",
  "reviews",
  "payment",
  "chat",
  "ad",
  "captcha",
  "content",
]);

const placeAddresses = ["iframeUrls", "boxes", "launcher", "notice"] as const;

/**
 * A service's parts a visitor sees, which get a placeholder while they are
 * held: its frames, the boxes its widget renders into, its launcher, or a
 * notice where it has no place of its own. At least one of the four.
 */
export const embedSchema = z
  .strictObject({
    kind: embedKindSchema.optional(),
    /** Addresses of the service's frames; they also hold the frames back. */
    iframeUrls: z
      .array(urlPatternSchema)
      .min(1)
      .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "entries"))
      .optional(),
    /**
     * CSS selectors of the elements the vendor's documentation tells a site to
     * put on the page for the widget (`#looxReviews`, `klarna-placement`):
     * where the placeholder goes. They hold nothing back themselves.
     */
    boxes: z
      .array(
        nonEmpty.max(CONFIG_LIMITS.selector, tooLong(CONFIG_LIMITS.selector)),
      )
      .min(1)
      .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "entries"))
      .optional(),
    /** The widget is a floating launcher (a chat), not a box in the page. */
    launcher: z.literal(true).optional(),
    /**
     * Where a held part of the service has no frame or box of its own on a
     * page, a notice at the end of the page's content says that it waits.
     */
    notice: z.literal(true).optional(),
    /** Width:height hint for the placeholder, e.g. `16:9`. */
    aspectRatio: z
      .string()
      .max(CONFIG_LIMITS.aspectRatio, tooLong(CONFIG_LIMITS.aspectRatio))
      .regex(/^[1-9]\d*:[1-9]\d*$/, "must look like 16:9")
      .optional(),
  })
  .refine(
    (embed) => placeAddresses.some((field) => embed[field] !== undefined),
    {
      message: "must have iframeUrls, boxes, launcher or notice",
    },
  )
  .meta({ anyOf: placeAddresses.map((field) => ({ required: [field] })) });

/**
 * A hosted platform's own consent interface, and the purpose of it that a
 * service stands for: the banner tells the platform the visitor's choice for
 * that purpose, and the platform holds the service until consent.
 */
export const consentInterfaceSchema = z.strictObject({
  type: z.enum(["shopify", "wix"]),
  purpose: z.enum(["preferences", "analytics", "marketing"]),
});

/**
 * A service the operator can also run on a server of its own (Plausible
 * Community Edition beside Plausible Cloud): who receives the data, the texts
 * and the facts of such an instance. The provider is a placeholder for the
 * operator ("Placeholder: operator of the self-hosted … instance"), as for an
 * entry that is self-hosted only. Recognition, holding and the legal-basis
 * hint stay the entry's.
 */
export const selfHostedSchema = z.strictObject({
  provider: providerSchema.refine(
    (provider) => providerIsSelfHostedPlaceholder({ provider }),
    {
      path: ["name"],
      message:
        'must be a placeholder for the operator ("Placeholder: operator of the self-hosted … instance")',
    },
  ),
  disclosure: disclosureSchema,
  /** Texts a correction replaced in `disclosure` (`formerDisclosureSchema`). */
  formerDisclosure: formerDisclosureSchema.optional(),
  facts: factsSchema,
  /**
   * The name owners know the vendor's own hosted service by ("Plausible
   * Cloud"), from the vendor's pages: the setup offers it as the answer that
   * the service does not run on the operator's server. Without it, the
   * entry's provider is named.
   */
  hostedServiceName: nonEmpty.optional(),
  /**
   * Whether a proposal gives the variant to every service of the entry that
   * no address of the entry's first tier served (Matomo, which runs on the
   * operator's server far more often than as the vendor's service), also on
   * the site's own host. Without it, only a service the scan found on a
   * server of the operator's own takes it (Plausible, whose script on the
   * site's own host is usually a proxy to the vendor).
   */
  byDefault: z.literal(true).optional(),
});

const entryId = z
  .string()
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "must be kebab-case: lowercase letters, digits and single hyphens",
  );

export const catalogEntrySchema = z
  .strictObject({
    id: entryId,
    name: nonEmpty,
    provider: providerSchema,
    category: categorySchema,
    legalBasisHint: legalBasisHintSchema,
    detect: detectRulesSchema,
    /**
     * Rules that count only on a scan where a `detect` or `embed.iframeUrls`
     * rule of this entry, or of its family (`implies`), matched: a service's
     * default file names on whatever server runs it, or hosts and paths of a
     * hosted platform that other sites can embed too.
     */
    corroborated: corroboratedRulesSchema.optional(),
    /**
     * The other entries of a hosted platform's family, recognised with this
     * one: its parts in other categories (its analytics, its marketing), which
     * the scan may not see by a signal of their own. Each is an entry id.
     */
    implies: z
      .array(entryId)
      .min(1)
      .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "entries"))
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "must not repeat an id",
      })
      .optional(),
    /**
     * Entries a proposal adds whenever it has this one (`withProposed`): a
     * part that waits for consent beside a service that never waits, which a
     * scan may not see by a signal of its own. No family and no limit on this
     * entry's detection. Each is an entry id.
     */
    proposeWith: z
      .array(entryId)
      .min(1)
      .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "entries"))
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "must not repeat an id",
      })
      .optional(),
    /** The platform's consent interface that holds this service until consent. */
    consentInterface: consentInterfaceSchema.optional(),
    /**
     * Rules of this entry's `detect.hosts` and `detect.scriptUrls`, written as
     * there, that name the service on purpose without holding what they match:
     * parts a site needs (a reviews widget's code and images) or that run
     * whatever the visitor chose (Shopify's event collector). What they match
     * is never counted as the service's activity before consent
     * (`countedCatalogIds` in the scanner's verification). No `block` rule of
     * the entry may hold it.
     */
    namedOnly: z
      .array(nonEmpty)
      .min(1)
      .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "rules"))
      .optional(),
    block: blockRulesSchema.default(() => blockRulesSchema.parse({})),
    cleanup: cleanupRulesSchema.default(() => cleanupRulesSchema.parse({})),
    consentMode: z
      .array(consentModeSignalSchema)
      .min(1)
      .refine((signals) => new Set(signals).size === signals.length, {
        message: "must not repeat a signal",
      })
      .optional(),
    embed: embedSchema.optional(),
    disclosure: disclosureSchema,
    /** Texts a correction replaced in `disclosure` (`formerDisclosureSchema`). */
    formerDisclosure: formerDisclosureSchema.optional(),
    facts: factsSchema,
    /**
     * The entry's service on a server of the operator's own (`asSelfHosted`):
     * a service found only there is described by it, and a configured service
     * that does not name the entry's provider stands for it (`entryForService`).
     */
    selfHosted: selfHostedSchema.optional(),
    sources: z.array(z.httpUrl()).min(1),
    reviewedAt: z.iso.date(),
  })
  .superRefine((entry, context) => {
    // A language's page is another page than the main one.
    for (const [path, provider] of [
      [["provider"], entry.provider],
      [["selfHosted", "provider"], entry.selfHosted?.provider],
    ] as const) {
      for (const [language, url] of Object.entries(
        provider?.privacyPolicyUrls ?? {},
      )) {
        if (url === provider?.privacyPolicyUrl) {
          context.addIssue({
            code: "custom",
            path: [...path, "privacyPolicyUrls", language],
            message:
              "must differ from privacyPolicyUrl: name a language's page only where it is not the main one",
          });
        }
      }
    }
    // A named-only rule is one of the entry's own detection rules, and none of
    // its `block` rules or held frames covers what it matches: neither one
    // that matches the rule's own address (a host as `https://<host>/`), nor
    // one inside what the rule matches (`matchedByNamedOnly`).
    const held = [
      ...entry.block.resources.map((rule) => rule.pattern),
      ...entry.block.network.map((rule) => rule.pattern),
      ...(entry.embed?.iframeUrls ?? []),
    ];
    for (const [index, rule] of (entry.namedOnly ?? []).entries()) {
      const isHost = entry.detect.hosts.includes(rule);
      if (!isHost && !entry.detect.scriptUrls.includes(rule)) {
        context.addIssue({
          code: "custom",
          path: ["namedOnly", index],
          message:
            "must be one of the entry's detect.hosts or detect.scriptUrls",
        });
      } else if (
        held.some(
          (pattern) =>
            matchesPattern(pattern, isHost ? `https://${rule}/` : rule) ||
            matchedByNamedOnly([rule], pattern),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["namedOnly", index],
          message:
            "is held by a block rule or a held frame of the entry: it names nothing on its own",
        });
      }
    }
    // An entry of a hosted platform's family (one implied by another, the
    // catalog checks: `familyProblems`).
    if ((entry.implies?.length ?? 0) > 0 || entry.consentInterface) {
      const message =
        "an entry of a hosted platform's family is known by its cookies and paths, which an embed cannot set: no globals, storage keys, hosts or iframe URLs";
      for (const list of EMBEDDABLE_DETECT) {
        if (entry.detect[list].length > 0) {
          context.addIssue({ code: "custom", path: ["detect", list], message });
        }
      }
      // An iframe's address counts in the first tier as `detect` does.
      if (entry.embed?.iframeUrls) {
        context.addIssue({
          code: "custom",
          path: ["embed", "iframeUrls"],
          message,
        });
      }
    }
    // Its configured service needs consent (`requiresConsent` from the hint),
    // as a configuration asks of a service with an interface.
    if (entry.consentInterface && entry.legalBasisHint !== "consent") {
      context.addIssue({
        code: "custom",
        path: ["legalBasisHint"],
        message:
          'must be "consent" for an entry with consentInterface: the platform holds it until the visitor consents',
      });
    }
    // Its configured service would need consent in `necessary`, which a
    // configuration refuses: necessary services always run.
    if (entry.category === "necessary" && entry.legalBasisHint === "consent") {
      context.addIssue({
        code: "custom",
        path: ["category"],
        message:
          'must not be "necessary" for an entry whose service needs consent (legalBasisHint "consent"): necessary services always run, so put it in the category of its purpose, for example "functional"',
      });
    }
    for (const field of ["implies", "proposeWith"] as const) {
      entry[field]?.forEach((id, index) => {
        if (id === entry.id) {
          context.addIssue({
            code: "custom",
            path: [field, index],
            message: "must not name the entry itself",
          });
        }
      });
    }
    // Held by address: a default file name on any server, held at the exact
    // addresses the scan saw, or a named host's root address, which the
    // catalog takes only from a family's part that holds it (`familyProblems`:
    // the entry alone does not know whether another implies it). Holding
    // nothing: a part of a named host, as the rest of that host stays a
    // question.
    const byAddress = holdsByAddress(entry);
    entry.corroborated?.scriptUrls.forEach((pattern, index) => {
      const ok = byAddress
        ? namesNarrowPath(pattern) || namesRootAddress(pattern)
        : namesHostPath(pattern);
      if (!ok) {
        context.addIssue({
          code: "custom",
          path: ["corroborated", "scriptUrls", index],
          message: byAddress ? NARROW_PATH_MESSAGE : HOST_PATH_MESSAGE,
        });
      }
    });
  });

export type Category = z.infer<typeof categorySchema>;
export type LegalBasisHint = z.infer<typeof legalBasisHintSchema>;
export type ConsentModeSignal = z.infer<typeof consentModeSignalSchema>;
export type Provider = z.infer<typeof providerSchema>;
export type DisclosureText = z.infer<typeof disclosureTextSchema>;
export type Disclosure = z.infer<typeof disclosureSchema>;
export type FormerDisclosure = z.infer<typeof formerDisclosureSchema>;
export type Fact = z.infer<typeof factSchema>;
export type Facts = z.infer<typeof factsSchema>;
export type Embed = z.infer<typeof embedSchema>;
export type EmbedKind = z.infer<typeof embedKindSchema>;
export type ConsentInterface = z.infer<typeof consentInterfaceSchema>;
export type SelfHosted = z.infer<typeof selfHostedSchema>;
/** A validated entry, with defaults applied. */
export type CatalogEntry = z.output<typeof catalogEntrySchema>;
/** What a catalog file may contain, before defaults are applied. */
export type CatalogEntryInput = z.input<typeof catalogEntrySchema>;

export interface CatalogValidationError {
  /** Dotted path with array indexes, e.g. `detect.hosts[0]`; empty for the root. */
  path: string;
  message: string;
}

export type CatalogValidationResult =
  | { ok: true; value: CatalogEntry }
  | { ok: false; errors: CatalogValidationError[] };

function formatPath(path: readonly PropertyKey[]): string {
  let result = "";
  for (const segment of path) {
    if (typeof segment === "number") result += `[${segment}]`;
    else result += result === "" ? String(segment) : `.${String(segment)}`;
  }
  return result;
}

export function validateCatalogEntry(input: unknown): CatalogValidationResult {
  const result = catalogEntrySchema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({
      path: formatPath(issue.path),
      message: issue.message,
    })),
  };
}

/** JSON Schema for catalog files (the input shape, before defaults). */
export function catalogEntryJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(catalogEntrySchema, { io: "input" });
}
