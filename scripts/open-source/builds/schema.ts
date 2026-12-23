/**
 * The schema's npm package: its entry points as ES modules with their
 * declarations; Zod stays a dependency of the published package.
 */
import { type Build, emitDeclarations, nodeBundle } from "../stage";

const ENTRIES = [
  "src/index.ts",
  "src/consent-tools/index.ts",
  "src/config/types.ts",
  "src/config/default-texts.ts",
  "src/config/catalog-disclosure.ts",
  "src/config/profiling.ts",
  "src/config/default-theme.ts",
  "src/config/theme-presets.ts",
  "src/config/contrast.ts",
  "src/config/tracker.ts",
  "src/config/placeholders.ts",
  "src/config/holding.ts",
  "src/config/service-name.ts",
  "src/config/provider-links.ts",
  "src/catalog/wildcard.ts",
  "src/install-order.ts",
  "src/consent-signals.ts",
  "src/hosts.ts",
  "src/site-domain.ts",
  "src/limits.ts",
  "src/prose-tables.ts",
  "src/address-breaks.ts",
  "src/keep-together.ts",
  "src/fill-in-lines.ts",
];

export const build: Build = async (context) => {
  const inputs = await nodeBundle(context, ENTRIES, { external: true });
  emitDeclarations(context, ENTRIES);
  return inputs;
};

export const consumer = `import { DEFAULT_TEXTS } from "@okconsent/schema/default-texts";
import { CONSENT_TOOLS } from "@okconsent/schema/consent-tools";
import { type SiteConfig, validateSiteConfig } from "@okconsent/schema";
import { PLATFORMS_MISSING_FROM_THE_LIST, siteDomainFrom } from "@okconsent/schema/site-domain";
import type { Language } from "@okconsent/schema/types";

export function check(config: SiteConfig, language: Language): void {
  void DEFAULT_TEXTS[language];
  void CONSENT_TOOLS;
  void validateSiteConfig(config);
  void siteDomainFrom("www.example.com", "example.com");
  void PLATFORMS_MISSING_FROM_THE_LIST.has("wordpress.com");
}
`;
