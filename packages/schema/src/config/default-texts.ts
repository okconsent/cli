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
    settings: "Einstellungen",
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
const categoryDescription = (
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
    analytics: categoryDescription("de", "analytics"),
    marketing: categoryDescription("de", "marketing"),
    media: categoryDescription("de", "media"),
  },
  en: {
    functional: "Enables additional features.",
    analytics: categoryDescription("en", "analytics"),
    marketing: categoryDescription("en", "marketing"),
    media: categoryDescription("en", "media"),
  },
};

/** The reviewed purpose sentence of a category, in `language`. */
export const categoryPurpose = (
  language: Language,
  category: ConfigurableCategory,
): string => CATEGORY_PURPOSES[language][category];
