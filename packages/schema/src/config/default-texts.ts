/**
 * Default banner and preferences texts, the single source for every
 * configuration the product proposes. No Zod here, so a runtime bundle may
 * import this module (`@okconsent/schema/default-texts`).
 *
 * DRAFT: this copy has not been reviewed by a lawyer. It must not be presented
 * as legally reviewed, and it is not legal advice. Owners approve the proposed
 * texts before anything is published.
 */
import type { ConfigurableCategory, Language, LanguageTexts } from "./types";

export const DEFAULT_TEXTS_STATUS = "draft" as const;

/**
 * The banner texts of one language, without the per-site policy links. No
 * `description`: the owner's own paragraph above the banner's facts is empty
 * until the owner writes one.
 */
export type DefaultLanguageTexts = Omit<
  LanguageTexts,
  "categories" | "privacyPolicyUrl" | "imprintUrl"
> & {
  /** `necessary` and every configurable category. */
  categories: Required<LanguageTexts["categories"]>;
};

export const DEFAULT_TEXTS: Record<Language, DefaultLanguageTexts> = {
  de: {
    title: "Wir respektieren Ihre Privatsphäre",
    acceptAll: "Alle akzeptieren",
    rejectAll: "Alle ablehnen",
    settings: "Cookie-Einstellungen",
    save: "Auswahl speichern",
    close: "Schließen",
    categories: {
      necessary: {
        label: "Notwendig",
        description: "Erforderlich, damit die Website funktioniert.",
      },
      functional: {
        label: "Funktional",
        description:
          "Ermöglicht zusätzliche Funktionen, zum Beispiel einen Chat oder den Schutz von Formularen vor Spam.",
      },
      analytics: {
        label: "Statistik",
        description: "Hilft uns zu verstehen, wie die Website genutzt wird.",
      },
      marketing: {
        label: "Marketing",
        description:
          "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      },
      media: {
        label: "Externe Medien",
        description: "Lädt Inhalte von Drittanbietern, zum Beispiel Videos.",
      },
    },
  },
  en: {
    title: "We respect your privacy",
    acceptAll: "Accept all",
    rejectAll: "Reject all",
    settings: "Settings",
    save: "Save selection",
    close: "Close",
    categories: {
      necessary: {
        label: "Necessary",
        description: "Required for the website to work.",
      },
      functional: {
        label: "Functional",
        description:
          "Enables additional features, for example a chat or protecting forms from spam.",
      },
      analytics: {
        label: "Analytics",
        description: "Helps us understand how the website is used.",
      },
      marketing: {
        label: "Marketing",
        description:
          "Measures advertising success and enables advertising on other platforms.",
      },
      media: {
        label: "External media",
        description: "Loads third-party content such as videos.",
      },
    },
  },
};

/** The categories an owner can switch on, in display order. */
export const CONFIGURABLE_CATEGORIES: readonly ConfigurableCategory[] = [
  "functional",
  "analytics",
  "marketing",
  "media",
];

/**
 * The reviewed purpose sentence visitors read for a service the owner
 * assigned to a category in the unknown-tool card: the category's description
 * from `DEFAULT_TEXTS`, in the functional category without its examples so it
 * fits any tool (a badge as well as a chat). Our text, never the owner's
 * edited category description; the owner picking it counts as the owner's
 * choice of purpose.
 */
const defaultCategoryDescription = (
  language: Language,
  category: ConfigurableCategory,
): string => {
  const text = DEFAULT_TEXTS[language].categories[category];
  if (!text) throw new Error(`no default text for category ${category}`);
  return text.description;
};

export const CATEGORY_PURPOSES: Record<
  Language,
  Record<ConfigurableCategory, string>
> = {
  de: {
    functional: "Ermöglicht zusätzliche Funktionen.",
    analytics: defaultCategoryDescription("de", "analytics"),
    marketing: defaultCategoryDescription("de", "marketing"),
    media: defaultCategoryDescription("de", "media"),
  },
  en: {
    functional: "Enables additional features.",
    analytics: defaultCategoryDescription("en", "analytics"),
    marketing: defaultCategoryDescription("en", "marketing"),
    media: defaultCategoryDescription("en", "media"),
  },
};

/**
 * The reviewed description of a category for a service the site's operator
 * runs themselves (`provider.siteOperator`), where the general sentence speaks
 * of other companies. The wording was approved for the product on 21 Dec 2026;
 * the general description stays otherwise (`DEFAULT_TEXTS`).
 */
export const SELF_RUN_CATEGORY_PURPOSES: Record<
  Language,
  Partial<Record<ConfigurableCategory, string>>
> = {
  de: {
    marketing: "Misst den Erfolg unserer Werbung.",
    media: "Lädt Inhalte wie Videos von unserem eigenen Server.",
  },
  en: {
    marketing: "Measures the success of our advertising.",
    media: "Loads content such as videos from our own server.",
  },
};

/**
 * The reviewed purpose sentence of a category, in `language`; for a service
 * the site's operator runs themselves (`selfRun`), the self-run sentence
 * where the category has one.
 */
export const categoryPurpose = (
  language: Language,
  category: ConfigurableCategory,
  selfRun = false,
): string =>
  (selfRun ? SELF_RUN_CATEGORY_PURPOSES[language][category] : undefined) ??
  CATEGORY_PURPOSES[language][category];

/**
 * The description of a category in `language`: the default description of its
 * services, or the self-run description for a category whose services the
 * site's operator runs themselves (`selfRun`).
 */
export const categoryDescription = (
  language: Language,
  category: ConfigurableCategory,
  selfRun = false,
): string =>
  (selfRun ? SELF_RUN_CATEGORY_PURPOSES[language][category] : undefined) ??
  defaultCategoryDescription(language, category);

/**
 * The resolver for generated texts at delivery, shared by the schema and the
 * legal texts and general enough for any generated default later (a category
 * sentence, a catalog disclosure): a stored text that is one of `generated`
 * (a version our defaults wrote) takes `current`; a handwritten text stays,
 * and so does a placeholder. `generated` may list every version the defaults
 * have had, `current` the one that applies now.
 */
export function resolveGeneratedText(
  stored: string | undefined,
  generated: readonly string[],
  current: string | undefined,
): string | undefined {
  if (stored === undefined || current === undefined) return stored;
  return generated.includes(stored) ? current : stored;
}

/**
 * A service's stored purpose in `language`, resolved at delivery: the exact
 * sentence the category picker stored for that category at pick time follows
 * the service's current category and self-run status. Every other purpose is
 * the owner's and stays, also one that matches another category's sentence or
 * one of the self-run sentences (those were never stored as defaults). An
 * explicitly owner-written purpose (`ownerWritten`) stays even where it matches
 * the default, and so does our placeholder.
 */
export function resolveCategoryPurpose(
  language: Language,
  category: ConfigurableCategory,
  stored: string | undefined,
  selfRun: boolean,
  ownerWritten = false,
): string | undefined {
  if (ownerWritten || stored === undefined) return stored;
  return stored === CATEGORY_PURPOSES[language][category]
    ? categoryPurpose(language, category, selfRun)
    : stored;
}

/**
 * A category's stored description in `language`, resolved at delivery: the
 * exact default description of that category follows whether every service
 * offered in the category is run by the site's operator themselves. Every
 * other description is the owner's and stays, also one that matches another
 * category's default or a self-run sentence (those were never stored as
 * defaults); an explicitly owner-written description (`ownerWritten`) stays
 * even where it matches the default.
 */
export function resolveCategoryDescription(
  language: Language,
  category: ConfigurableCategory,
  stored: string | undefined,
  selfRun: boolean,
  ownerWritten = false,
): string | undefined {
  if (ownerWritten || stored === undefined) return stored;
  return stored === defaultCategoryDescription(language, category)
    ? categoryDescription(language, category, selfRun)
    : stored;
}
