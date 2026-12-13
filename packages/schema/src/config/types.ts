/**
 * Types only. Every import here is `import type` or `export type`, so a
 * bundler erases this module and Zod never reaches the runtime bundle.
 * Consumers must use `import type { SiteConfig } from "@okconsent/schema"`.
 */
import type { z } from "zod";
import type {
  configServiceSchema,
  configurableCategorySchema,
  consentModeConfigSchema,
  firstLayerSchema,
  languageSchema,
  languageTextsSchema,
  recordPlaceSchema,
  recordsSchema,
  siteConfigSchema,
  storageSchema,
  themeSchema,
  uiSchema,
} from "./schema";

export type Language = z.infer<typeof languageSchema>;
export type ConfigurableCategory = z.infer<typeof configurableCategorySchema>;
export type ConfigService = z.output<typeof configServiceSchema>;
export type LanguageTexts = z.output<typeof languageTextsSchema>;
export type Theme = z.output<typeof themeSchema>;
export type FirstLayer = z.output<typeof firstLayerSchema>;
export type Ui = z.output<typeof uiSchema>;
export type StorageConfig = z.output<typeof storageSchema>;
export type ConsentModeConfig = z.output<typeof consentModeConfigSchema>;
export type Records = z.output<typeof recordsSchema>;
/** Where the visitor made a recorded decision (`recordPlaceSchema`). */
export type RecordPlace = z.infer<typeof recordPlaceSchema>;
/** A validated configuration, with defaults applied. This is what the runtime reads. */
export type SiteConfig = z.output<typeof siteConfigSchema>;
/** What a configuration file may contain, before defaults are applied. */
export type SiteConfigInput = z.input<typeof siteConfigSchema>;

export interface ConfigValidationError {
  /** Dotted path with array indexes, e.g. `services[0].category`; empty for the root. */
  path: string;
  message: string;
}

export type ConfigValidationResult =
  | { ok: true; value: SiteConfig }
  | { ok: false; errors: ConfigValidationError[] };

export type ComplianceWarningCode =
  | "first-layer-reject-hidden"
  | "unequal-button-weight"
  | "low-text-contrast"
  | "necessary-custom-service";

export interface ComplianceWarning {
  code: ComplianceWarningCode;
  /** Configuration field that deviates from the compliant default (or from readable colors). */
  path: string;
  message: string;
  /** What the warning is about when it is one thing of the configuration, such as the name of a service; a translation of the warning can name it. */
  subject?: string;
}
