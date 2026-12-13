import { describe, expect, test } from "vitest";
import {
  channels,
  contrastRatio,
  labelOn,
  readableOn,
  shadeFor,
  shortfall,
} from "./contrast";
import { lookOfReading, THEME_PRESETS } from "./theme-presets";

test("readableOn picks the text color with more contrast", () => {
  expect(readableOn("#1d4ed8")).toBe("#ffffff");
  expect(readableOn("#ffe600")).toBe("#000000");
  expect(readableOn("#fff")).toBe("#000000");
  expect(readableOn("#000")).toBe("#ffffff");
});

describe("shadeFor: the nearest shade of a color that reaches a contrast", () => {
  test("a color that reaches it stays as it is", () => {
    expect(shadeFor("#abc", "#000", 3)).toBe("#abc");
    expect(shadeFor("#0b7a52", "#ffffff", 3, 0)).toBe("#0b7a52");
  });

  test("darker on a light background, lighter on a dark one, in its own hue, no further than needed", () => {
    for (const [color, background] of [
      ["#d99a2b", "#ffffff"],
      ["#1e3a8a", "#101010"],
    ] as const) {
      const shade = shadeFor(color, background, 3) ?? "";
      expect(contrastRatio(shade, background)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(shade, background)).toBeLessThan(3.1);
      const toward = readableOn(background) === "#000000" ? 0 : 255;
      // Every channel moves the same share of its way to black or white.
      const shares = channels(color).map((value, i) =>
        value === toward
          ? undefined
          : ((channels(shade)[i] ?? 0) - value) / (toward - value),
      );
      const known = shares.filter((share) => share !== undefined);
      for (const share of known) expect(share).toBeCloseTo(known[0] ?? 0, 1);
    }
  });

  test("labelOn: the site's label where it reads on the fill, else a shade of the button's own hue, never plain black or white", () => {
    // Readable: kept.
    expect(labelOn("#5b3a1a", "#5b3a1a", "#ffffff")).toBe("#ffffff");
    expect(labelOn("#fbf8f3", "#5b3a1a", "#5b3a1a")).toBe("#5b3a1a");
    // White on mint (1.9:1): a deep shade of the mint itself, at 4.5:1.
    const onMint = labelOn("#74c4b3", "#74c4b3", "#ffffff");
    expect(contrastRatio(onMint, "#74c4b3")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(onMint, "#74c4b3")).toBeLessThan(4.7);
    expect(["#000000", "#ffffff"]).not.toContain(onMint);
    const [r = 0, g = 0, b = 0] = channels(onMint);
    expect(g / b).toBeCloseTo(196 / 179, 1);
    expect(r).toBeLessThan(g);
    // Dark grey on navy: a light shade of the navy.
    const onNavy = labelOn("#1e3a8a", "#1e3a8a", "#333333");
    expect(contrastRatio(onNavy, "#1e3a8a")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(onNavy, "#ffffff")).toBeGreaterThan(1);
    expect(["#000000", "#ffffff"]).not.toContain(onNavy);
  });

  test("none where the most it may move falls short", () => {
    // A pale gray on white needs about half the way to black for 4.5:1.
    expect(shadeFor("#e6e6e6", "#ffffff", 4.5, 0.25)).toBeUndefined();
    expect(shadeFor("#e6e6e6", "#ffffff", 4.5)).toBeDefined();
    // A mid gray a quarter of the way.
    const shade = shadeFor("#999999", "#ffffff", 4.5, 0.25) ?? "";
    expect(contrastRatio(shade, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
});

test("shortfall: a color below its target, with the ratio, the target and the nearest shade that reaches it", () => {
  expect(shortfall("#111827", "#ffffff", 4.5)).toBeUndefined();
  const pale = shortfall("#fde68a", "#ffffff", 2);
  expect(pale?.target).toBe(2);
  expect(pale?.ratio).toBeCloseTo(contrastRatio("#fde68a", "#ffffff"));
  expect(pale?.fix).toBe(shadeFor("#fde68a", "#ffffff", 2));
  expect(contrastRatio(pale?.fix ?? "", "#ffffff")).toBeGreaterThanOrEqual(2);
  // On a dark background the shade is lighter.
  const dim = shortfall("#374151", "#111827", 4.5);
  expect(contrastRatio(dim?.fix ?? "", "#111827")).toBeGreaterThanOrEqual(4.5);
  expect(dim?.fix).not.toBe("#ffffff");
});

test("lookOfReading: „Hell“'s or „Dunkel“'s colours without dark ones are a look the scan could not read", () => {
  expect(lookOfReading({ ...THEME_PRESETS.light })).toBe("light");
  expect(
    lookOfReading({ ...THEME_PRESETS.dark, primaryColor: "#F9FAFB" }),
  ).toBe("dark");
  expect(
    lookOfReading({ ...THEME_PRESETS.light, dark: { ...THEME_PRESETS.dark } }),
  ).toBe("site");
  expect(
    lookOfReading({ ...THEME_PRESETS.light, primaryColor: "#5b3a1a" }),
  ).toBe("site");
});
