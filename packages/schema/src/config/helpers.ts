import { contrastRatio, MIN_TEXT_CONTRAST, shortfall } from "./contrast";
import { siteRequiresConsent } from "./placeholders";
import type { ComplianceWarning, SiteConfig } from "./types";

// In `placeholders.ts`, which pages can import without Zod.
export { contrastRatio, MIN_TEXT_CONTRAST, siteRequiresConsent };

/**
 * Deviations from the compliant defaults (product rule 4) and from readable
 * colors, reported as warnings. A site that needs no banner shows none, so it
 * gets no warnings.
 *
 * The interface picks the label color of its buttons itself (black or white,
 * whichever reads better on `primaryColor`), which always reaches 4.5:1, so
 * the only pair an owner can get wrong is the text on the banner background.
 */
export function complianceWarnings(
  config: Pick<SiteConfig, "ui" | "services" | "languages">,
  /**
   * The ids of the catalog's services. A service outside it is a custom
   * service; without the ids none is known to be custom.
   */
  catalogIds?: ReadonlySet<string>,
): ComplianceWarning[] {
  const warnings: ComplianceWarning[] = [];
  // A custom service set to necessary is never held back, whatever it does
  // (one there that needs consent is refused by the schema); the owner decides
  // that it is strictly necessary. The configuration is stored and published
  // regardless.
  if (catalogIds !== undefined) {
    config.services.forEach((service, index) => {
      if (service.category === "necessary" && !catalogIds.has(service.id)) {
        warnings.push({
          code: "necessary-custom-service",
          path: `services.${index}.category`,
          subject: service.name,
          message: `${service.name} is set to necessary, so it loads without consent. Keep this only if visitors need it for something they asked for, such as signing in or paying.`,
        });
      }
    });
  }
  if (!siteRequiresConsent(config)) return warnings;
  if (!config.ui.firstLayer.showReject) {
    warnings.push({
      code: "first-layer-reject-hidden",
      path: "ui.firstLayer.showReject",
      message:
        "Reject is hidden on the first layer; it should be as easy as Accept.",
    });
  }
  if (!config.ui.firstLayer.equalWeight) {
    warnings.push({
      code: "unequal-button-weight",
      path: "ui.firstLayer.equalWeight",
      message:
        "First-layer buttons have unequal visual weight; Reject should match Accept.",
    });
  }
  // The light colors, and the dark ones where the banner follows dark mode.
  const { theme } = config.ui;
  for (const [colors, path] of [
    [theme, "ui.theme.textColor"],
    [theme.dark, "ui.theme.dark.textColor"],
  ] as const) {
    if (!colors) continue;
    const { textColor, backgroundColor } = colors;
    const short = shortfall(textColor, backgroundColor, MIN_TEXT_CONTRAST);
    // The ratio is rounded down in the message, so a color just below 4.5 is
    // never reported as "4.50".
    if (short) {
      warnings.push({
        code: "low-text-contrast",
        path,
        message: `Text color ${textColor} on background color ${backgroundColor} has a contrast of ${(Math.floor(short.ratio * 100) / 100).toFixed(2)}:1; WCAG AA asks for at least ${MIN_TEXT_CONTRAST}:1.`,
      });
    }
  }
  return warnings;
}
