/*
 * WCAG contrast of hex colors, and the shade of a color that reaches a
 * contrast, without Zod: the banner script, the scanner's proposal and the
 * configuration's compliance warnings all take them from here
 * (`@okconsent/schema/contrast`).
 */

/** The red, green and blue of a `#rgb` or `#rrggbb` color, 0 to 255. */
export function channels(hex: string): number[] {
  const digits = hex.replace("#", "");
  const full =
    digits.length === 3
      ? [...digits].map((c) => c + c).join("")
      : digits.padEnd(6, "0");
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
}

/** WCAG 2.x relative luminance of a `#rgb` or `#rrggbb` color. */
function relativeLuminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio of two hex colors, from 1 to 21. */
export function contrastRatio(foreground: string, background: string): number {
  const [light = 0, dark = 0] = [
    relativeLuminance(foreground),
    relativeLuminance(background),
  ].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Where a button's fill shows against the banner's background: 2:1. Its label
 * is black or white, whichever reads better (`readableOn`), and a ticked
 * checkbox takes a shade that keeps 3:1 (the runtime's `tickOn`), so the fill
 * only has to show. The scan takes a site's accent from here; the Banner page
 * keeps a colour carried into „Eigene Farben“ from here.
 */
export const ACCENT_CONTRAST = 2;

/** WCAG 2.x AA contrast for normal text (success criterion 1.4.3). */
export const MIN_TEXT_CONTRAST = 4.5;

/** Black or white, whichever reads better on `hex` (a 3 or 6 digit color). */
export function readableOn(hex: string): "#ffffff" | "#000000" {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#000000")
    ? "#ffffff"
    : "#000000";
}

/**
 * The shade of `hex` nearest to it that reaches `target` against
 * `background`: `hex` itself where it does, else its channels moved toward
 * black, or toward white where black reads worse on the background
 * (`readableOn`), in steps of 1 % of the way, up to `most` of it (0 to 1).
 * A shade keeps the hue. Undefined where `most` of the way falls short.
 */
export function shadeFor(
  hex: string,
  background: string,
  target: number,
  most = 1,
): string | undefined {
  if (contrastRatio(hex, background) >= target) return hex;
  const to = readableOn(background) === "#000000" ? 0 : 255;
  const rgb = channels(hex);
  const steps = Math.round(Math.min(Math.max(most, 0), 1) * 100);
  for (let step = 1; step <= steps; step += 1) {
    const shade = `#${rgb
      .map((value) =>
        Math.round(value + ((to - value) * step) / 100)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
    if (contrastRatio(shade, background) >= target) return shade;
  }
  return undefined;
}

/**
 * Where `color` falls short of `target` against `background`: its ratio, the
 * target, and the nearest shade of it that reaches the target (`shadeFor`;
 * black or white where no shade does). Undefined where it reaches it.
 */
export function shortfall(
  color: string,
  background: string,
  target: number,
): { ratio: number; target: number; fix: string } | undefined {
  const ratio = contrastRatio(color, background);
  if (ratio >= target) return undefined;
  return {
    ratio,
    target,
    fix: shadeFor(color, background, target) ?? readableOn(background),
  };
}

/**
 * A button label's color on its `fill`: the site's own `label` where it reads
 * there (4.5:1), else the nearest shade of the button's own `hue` that does
 * (`shadeFor`): a dark one on a light fill, a light one on a dark fill, never
 * plain black or white where the hue gives a shade.
 */
export function labelOn(fill: string, hue: string, label: string): string {
  if (contrastRatio(label, fill) >= 4.5) return label;
  return shadeFor(hue, fill, 4.5) ?? readableOn(fill);
}
