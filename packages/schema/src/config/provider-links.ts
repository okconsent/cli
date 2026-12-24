/**
 * Which privacy page a service's provider is linked with, in the reader's
 * language (the visitor's language where the provider has a page in it,
 * otherwise its one page). No Zod here: the runtime imports it.
 * The banner and the legal texts both link through `privacyLinkOf`; the
 * delivered configuration gets the catalog's pages in other languages through
 * `catalogPagesOf`, while the legal texts print the catalog's links as they are.
 */
import type { ConfigService, Language, SiteConfig } from "./types";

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

/** The site's own privacy policy, or the reserved stand-in while it has none. */
export function providerLinkFallback(
  config: Pick<SiteConfig, "texts" | "defaultLanguage">,
): string {
  return (
    config.texts[config.defaultLanguage]?.privacyPolicyUrl ??
    Object.values(config.texts).find((text) => text !== undefined)
      ?.privacyPolicyUrl ??
    "https://example.com/"
  );
}

/**
 * Whether `next` names the same provider the service already has: the site's
 * operator (`siteOperator`) with the same name, or the same company (with the
 * explicit-company marker where the company is named like the service).
 */
export function sameProvider(
  service: Pick<ConfigService, "name" | "provider">,
  next: { name: string; siteOperator?: true },
): boolean {
  const before = service.provider;
  if (next.siteOperator) {
    return before.siteOperator === true && before.name === next.name;
  }
  return (
    before.siteOperator !== true &&
    before.name === next.name &&
    (before.named === true || before.name !== service.name)
  );
}

/**
 * Applies a provider answer or edit: a different provider drops its old links
 * (localized pages too), the self-run marker and the inherited EU fact; the
 * same provider keeps its links unless a new one is entered. A new company's
 * link is the one given, else the site's stand-in. Changes `service`.
 */
export function applyProviderChange(
  service: ConfigService,
  next: { name: string; siteOperator?: true },
  change: {
    /** A link entered for the new provider; none keeps the old link when the provider is unchanged. */
    privacyPolicyUrl?: string | null | undefined;
    /** The site's own privacy policy as stand-in while a new provider has no link. */
    fallbackLink: string;
    /** The inherited EU fact for a self-run provider; omitted keeps it when the provider is unchanged. */
    outsideEea?: ConfigService["facts"]["outsideEea"] | undefined;
    /** Mark an explicit company named exactly like the service. */
    named?: boolean | undefined;
  },
): boolean {
  const profiling = service.facts?.profiling ?? "unknown";
  const furtherPartners = service.facts?.furtherPartners;
  const same = sameProvider(service, next);
  if (same) {
    service.facts = {
      profiling,
      outsideEea: change.outsideEea ?? service.facts?.outsideEea ?? "unknown",
      ...(furtherPartners !== undefined && { furtherPartners }),
    };
    if (change.named === true) service.provider.named = true;
    if (change.privacyPolicyUrl) {
      service.provider.privacyPolicyUrl = change.privacyPolicyUrl;
      delete service.provider.privacyPolicyUrls;
    }
    return false;
  }
  const { privacyPolicyUrls: _pages, ...previous } = service.provider;
  delete previous.named;
  delete previous.siteOperator;
  service.provider = {
    ...previous,
    name: next.name,
    privacyPolicyUrl: change.privacyPolicyUrl ?? change.fallbackLink,
    ...(next.siteOperator && { siteOperator: true as const }),
    ...(change.named === true && { named: true as const }),
  };
  service.facts = {
    profiling,
    outsideEea: next.siteOperator
      ? (change.outsideEea ?? "unknown")
      : "unknown",
  };
  return true;
}
