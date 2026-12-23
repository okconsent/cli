import { describe, expect, test } from "vitest";
import { namesHost, resourceRuleSchema } from "./rules";

describe("a resource rule's requiresAttribute", () => {
  test("accepts a lower-case element attribute name beside the pattern", () => {
    expect(
      resourceRuleSchema.parse({
        pattern: "*/script.js",
        requiresAttribute: "data-website-id",
      }),
    ).toEqual({
      pattern: "*/script.js",
      requiresAttribute: "data-website-id",
    });
  });

  test.each([
    "",
    "Data-Website-Id",
    "data website",
    "data-website-id=1",
    "1data",
  ])("refuses %j", (requiresAttribute) => {
    expect(
      resourceRuleSchema.safeParse({
        pattern: "*/script.js",
        requiresAttribute,
      }).success,
    ).toBe(false);
  });
});

describe("namesHost", () => {
  test.each([
    "https://cdn.matomo.cloud/*",
    "https://plausible.io/js/*",
    "https://plausible.io:8443/js/*",
    "*//bat.bing.com/bat.js*",
    "https://*-assets.i.posthog.com/static/*",
    "https://www.google.*/ads/ga-audiences*",
  ])("%s names a host: it matches only there", (pattern) => {
    expect(namesHost(pattern)).toBe(true);
  });

  test.each([
    "*/matomo.js",
    "*/matomo.php?*",
    "*/js/container_*.js",
    "*/cdn/shopifycloud/*",
    "https://*/x",
    "*//*/x",
    "matomo.js",
  ])("%s names no host: a file on whatever host serves it", (pattern) => {
    expect(namesHost(pattern)).toBe(false);
  });
});
