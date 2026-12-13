/**
 * Which privacy page a service's provider is linked with, in the reader's
 * language (the visitor's language where the provider has a page in it,
 * otherwise its one page). No Zod here: the runtime imports it.
 * The banner and the legal texts both link through `privacyLinkOf`; the
 * delivered configuration gets the catalog's pages in other languages through
 * `catalogPagesOf`, while the legal texts print the catalog's links as they are.
 */
import type { Language } from "./types";

/** A provider's pages in other languages, by site language. */
export type LanguagePages = { [L in Language]?: string | undefined };

/** A provider's links: its main page and its pages in other languages. */
interface ProviderLinks {
  privacyPolicyUrl: string;
  privacyPolicyUrls?: LanguagePages | undefined;
}

/**
 * The address a service's provider is linked with for a reader in
 * `language`: the provider's page in that language where the service names
 * one (`provider.privacyPolicyUrls`), otherwise its main page; "" when it has
 * neither, and nothing is linked.
 */
export const privacyLinkOf = (
  service: { provider: ProviderLinks },
  language: Language,
): string =>
  service.provider.privacyPolicyUrls?.[language] ||
  service.provider.privacyPolicyUrl;

/**
 * The catalog's pages in other languages a configured catalog service is
 * linked with: those of the description it stands for (`described`, the
 * entry or its self-hosted variant), while the service still has that
 * description's main link and names no pages of its own. A link the owner
 * changed is theirs, and no page of the former provider goes with it; a
 * service's own pages are its own. Undefined otherwise.
 */
export function catalogPagesOf(
  described: { provider: ProviderLinks },
  service: { provider: Partial<ProviderLinks> },
): LanguagePages | undefined {
  const pages = described.provider.privacyPolicyUrls;
  if (!pages || service.provider.privacyPolicyUrls) return undefined;
  return service.provider.privacyPolicyUrl ===
    described.provider.privacyPolicyUrl
    ? pages
    : undefined;
}
