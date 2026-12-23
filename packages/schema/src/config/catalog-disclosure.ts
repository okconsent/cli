/**
 * A catalog service's stored disclosure texts resolved against the catalog's
 * current description: plain data, no Zod and no I/O, shared by delivery
 * (`withCatalogFacts`) and the dashboard's answer that switches a service's
 * description (`withVendorAnswers`). The legal texts do not use it: they print
 * the catalog's texts, whatever the configuration stores.
 */
import type { Language } from "./types";

/** The fields of a disclosure text a catalog correction can replace. */
export const disclosureTextFields = [
  "name",
  "purpose",
  "dataProcessed",
  "retention",
  "thirdCountryTransfer",
] as const;

export type DisclosureTextField = (typeof disclosureTextFields)[number];

/** One language's disclosure text, as stored in a configuration or catalog. */
export interface CatalogDisclosureText {
  name?: string | undefined;
  purpose?: string | undefined;
  dataProcessed?: string | undefined;
  retention?: string | undefined;
  thirdCountryTransfer?: string | undefined;
  /** Owner markers our rules keep while resolving (`purposeOwner`). */
  [key: string]: unknown;
}

/** A disclosure per language, either complete or as a configuration stores it. */
export type CatalogDisclosure = {
  [language in Language]?: CatalogDisclosureText | undefined;
};

/**
 * A listed former text: plain, or marked as meaning the same as the current
 * text (`sameMeaning`), which the consent scope reads as the current text.
 */
export type CatalogFormerText = string | { text: string; sameMeaning: true };

/** A listed former text's words, marked or not. */
export const formerTextOf = (former: CatalogFormerText): string =>
  typeof former === "string" ? former : former.text;

/**
 * The fields whose former texts may be marked `sameMeaning`: those the
 * consent scope reads. `name` and `retention` never ask visitors again.
 */
type SameMeaningField = "purpose" | "dataProcessed" | "thirdCountryTransfer";

/** One language's former catalog texts, per field (`formerDisclosure`). */
export type CatalogFormerDisclosureTexts = {
  [field in DisclosureTextField]?:
    | (field extends SameMeaningField
        ? readonly CatalogFormerText[]
        : readonly string[])
    | undefined;
};

/** The former catalog texts per language and field (`formerDisclosure`). */
export type CatalogFormerDisclosure = {
  [language in Language]?: CatalogFormerDisclosureTexts | undefined;
};

/** One of the catalog's descriptions: its current disclosure and former texts. */
export interface CatalogDisclosureDescription {
  disclosure?: CatalogDisclosure | undefined;
  formerDisclosure?: CatalogFormerDisclosure | undefined;
}

type ResolvedText<T> = T extends undefined
  ? undefined
  : T extends CatalogDisclosureText
    ? T extends { name: infer N }
      ? Omit<T, "name"> & { name?: N | undefined }
      : T
    : T;

/**
 * A resolved disclosure: each language's text with its localized `name`
 * optional, since the catalog may have removed it and the service then falls
 * back to its main name.
 */
export type ResolvedCatalogDisclosure<T extends CatalogDisclosure> = {
  [K in keyof T]: K extends Language ? ResolvedText<T[K]> : T[K];
};

/** Whether a resolved field's text is the owner's or the catalog's. */
export type CatalogDisclosureFieldSource = "owner" | "catalog";

/** Per language and field, where a resolved text came from. */
export type CatalogDisclosureSources = {
  [language in Language]?: {
    [field in DisclosureTextField]?: CatalogDisclosureFieldSource;
  };
};

export interface CatalogDisclosureResolution<T extends CatalogDisclosure> {
  disclosure: ResolvedCatalogDisclosure<T>;
  sources: CatalogDisclosureSources;
}

/**
 * A stored disclosure with each language's texts resolved against the catalog
 * description's current texts: a stored text that exactly equals the current
 * text or one of the former texts, marked or not, takes the current text.
 * When the catalog no longer has a field (a language's `name` removed, falling
 * back to the main name), the field is removed. Any other text is the owner's and stays,
 * whoever wrote it. The disclosure itself where nothing changes. `sources`
 * names, per language and field, whether the resolved text is the owner's or
 * the catalog's.
 */
export function resolveCatalogDisclosureWithSources<
  T extends CatalogDisclosure,
>(
  disclosure: T,
  described: CatalogDisclosureDescription | undefined,
): CatalogDisclosureResolution<T> {
  if (!disclosure || typeof disclosure !== "object") {
    return {
      disclosure: disclosure as ResolvedCatalogDisclosure<T>,
      sources: {},
    };
  }
  const current = described?.disclosure;
  const former = described?.formerDisclosure;
  const sources: CatalogDisclosureSources = {};
  let changed = false;
  const languages = Object.entries(disclosure).map(([language, text]) => {
    if (!text || typeof text !== "object" || Array.isArray(text)) {
      return [language, text] as const;
    }
    const key = language as Language;
    const source = text as Record<string, unknown>;
    const target: Record<string, unknown> = { ...source };
    const fieldSources: Record<string, CatalogDisclosureFieldSource> = {};
    let textChanged = false;
    for (const field of disclosureTextFields) {
      const stored = source[field];
      if (typeof stored !== "string") continue;
      const now = current?.[key]?.[field];
      const past = (former?.[key]?.[field] ?? []).map(formerTextOf);
      const versions = [...(typeof now === "string" ? [now] : []), ...past];
      if (!versions.includes(stored)) {
        fieldSources[field] = "owner";
        continue;
      }
      fieldSources[field] = "catalog";
      if (now === stored) continue;
      if (typeof now === "string") target[field] = now;
      else delete target[field];
      textChanged = true;
    }
    if (Object.keys(fieldSources).length > 0) sources[key] = fieldSources;
    if (!textChanged) return [language, text] as const;
    changed = true;
    return [language, target] as const;
  });
  return {
    disclosure: (changed
      ? Object.fromEntries(languages)
      : disclosure) as ResolvedCatalogDisclosure<T>,
    sources,
  };
}
