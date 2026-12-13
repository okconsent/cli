import type { ConfigService } from "../config/types";
import type { CatalogEntry } from "./entry";

/**
 * A catalog entry as a site configuration's `services[]` item: its id, name,
 * provider name and privacy link, category, whether it needs consent (only
 * the hint `consent` asks the visitor), block and cleanup rules, Consent Mode
 * signals, embed, the platform's consent interface it is handed to, and its
 * disclosure in both languages. No `facts`: where the configuration is
 * delivered the catalog's apply, and a caller that needs them in the
 * configuration adds them. The one place this is decided: the API's catalog
 * answer and the scan's proposal (which adds its own category, servers, facts
 * and languages) build on it.
 */
export function configServiceOf(
  entry: CatalogEntry,
): Omit<ConfigService, "facts"> {
  return {
    id: entry.id,
    name: entry.name,
    provider: {
      name: entry.provider.name,
      privacyPolicyUrl: entry.provider.privacyPolicyUrl,
    },
    category: entry.category,
    requiresConsent: entry.legalBasisHint === "consent",
    block: entry.block,
    cleanup: entry.cleanup,
    ...(entry.consentMode && { consentMode: entry.consentMode }),
    ...(entry.embed && { embed: entry.embed }),
    ...(entry.consentInterface && {
      consentInterface: entry.consentInterface,
    }),
    disclosure: entry.disclosure,
  };
}
