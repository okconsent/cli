import { describe, expect, test } from "vitest";
import {
  findMatch,
  findOwners,
  type HasAttributes,
  hasTrackingParameter,
  matchesPattern,
  nameSpecificity,
  type ResourceKind,
  type ResourceRule,
  ruleHoldsElement,
  srcsetUrls,
} from "./wildcard";

describe("hasTrackingParameter: an address that carries an identifier", () => {
  test("a visitor, client, session or device id, or an ad click id", () => {
    for (const name of [
      "uid",
      "cid",
      "client_id",
      "sessionid",
      "gclid",
      "fbclid",
    ]) {
      expect(
        hasTrackingParameter(`https://img.example/a.png?${name}=1`),
        name,
      ).toBe(true);
    }
  });

  test("whatever the case of the parameter's name, and as a URL", () => {
    expect(hasTrackingParameter("https://img.example/a.png?w=2&UID=7")).toBe(
      true,
    );
    expect(
      hasTrackingParameter(new URL("https://img.example/a.png?Cid=1")),
    ).toBe(true);
  });

  test("not an image's own parameters, nor a parameter's value", () => {
    expect(
      hasTrackingParameter("https://img.example/a.png?w=400&h=300&v=uid"),
    ).toBe(false);
    expect(hasTrackingParameter("https://img.example/a.png")).toBe(false);
  });

  test("not an address it cannot read", () => {
    expect(hasTrackingParameter("not a url")).toBe(false);
  });
});

describe("srcsetUrls: the addresses a srcset lists", () => {
  test("candidates with x descriptors", () => {
    expect(srcsetUrls("a.png 1x, https://cdn.example/b.png 2x")).toEqual([
      "a.png",
      "https://cdn.example/b.png",
    ]);
  });

  test("candidates with w descriptors", () => {
    expect(srcsetUrls("s.jpg 400w,m.jpg 800w , l.jpg 1600w")).toEqual([
      "s.jpg",
      "m.jpg",
      "l.jpg",
    ]);
  });

  test("a candidate without a descriptor", () => {
    expect(srcsetUrls("only.png")).toEqual(["only.png"]);
    expect(srcsetUrls("a.png, b.png 2x")).toEqual(["a.png", "b.png"]);
  });

  test("a comma inside an address stays: a data: URL, a query string, a path", () => {
    expect(
      srcsetUrls(
        "data:image/gif;base64,R0lGOD 1x, https://img.example/w_100,h_100/a.jpg?f=a,b 2x",
      ),
    ).toEqual([
      "data:image/gif;base64,R0lGOD",
      "https://img.example/w_100,h_100/a.jpg?f=a,b",
    ]);
  });

  test("a comma that ends an address ends the candidate", () => {
    expect(srcsetUrls("a.jpg,b.jpg 2x")).toEqual(["a.jpg,b.jpg"]);
    expect(srcsetUrls("a.jpg, b.jpg,")).toEqual(["a.jpg", "b.jpg"]);
  });

  test("any whitespace separates, around and between candidates", () => {
    expect(srcsetUrls("\n\t a.jpg\t1x,\n  b.jpg  2x \n")).toEqual([
      "a.jpg",
      "b.jpg",
    ]);
  });

  test("a descriptor with parentheses and commas does not start a candidate", () => {
    expect(srcsetUrls("a.jpg (x, y) 1x, b.jpg 2x")).toEqual(["a.jpg", "b.jpg"]);
  });

  test("nothing in an empty srcset", () => {
    expect(srcsetUrls("")).toEqual([]);
    expect(srcsetUrls(" , ")).toEqual([]);
  });
});

describe("matchesPattern", () => {
  test("matches exact values without wildcards", () => {
    expect(matchesPattern("_ga", "_ga")).toBe(true);
    expect(matchesPattern("_ga", "_ga2")).toBe(false);
    expect(matchesPattern("_ga", "x_ga")).toBe(false);
  });

  test("matches a trailing wildcard against the full URL", () => {
    const pattern = "https://www.googletagmanager.com/gtag/js*";
    expect(
      matchesPattern(
        pattern,
        "https://www.googletagmanager.com/gtag/js?id=G-1",
      ),
    ).toBe(true);
    expect(
      matchesPattern(pattern, "https://www.googletagmanager.com/gtag/js"),
    ).toBe(true);
    expect(
      matchesPattern(pattern, "https://www.googletagmanager.com/gtm.js"),
    ).toBe(false);
    expect(
      matchesPattern(pattern, "http://www.googletagmanager.com/gtag/js"),
    ).toBe(false);
  });

  test("matches a leading wildcard host", () => {
    expect(
      matchesPattern("*.google-analytics.com", "www.google-analytics.com"),
    ).toBe(true);
    expect(
      matchesPattern("*.google-analytics.com", "a.b.google-analytics.com"),
    ).toBe(true);
    expect(
      matchesPattern("*.google-analytics.com", "google-analytics.com"),
    ).toBe(false);
    expect(
      matchesPattern("*.google-analytics.com", "evilgoogle-analytics.com"),
    ).toBe(false);
  });

  test("matches wildcards in the middle and several wildcards", () => {
    expect(matchesPattern("_ga_*", "_ga_ABC123")).toBe(true);
    expect(matchesPattern("_ga_*", "_ga")).toBe(false);
    expect(
      matchesPattern("https://*/api/*", "https://a.example/api/send"),
    ).toBe(true);
    expect(
      matchesPattern("https://*.example.com/*", "https://a.b.example.com/x/y"),
    ).toBe(true);
    expect(matchesPattern("a*b*c", "aXbYc")).toBe(true);
    expect(matchesPattern("a*b*c", "acb")).toBe(false);
    expect(matchesPattern("a*b*c", "abc")).toBe(true);
  });

  test("does not let wildcard parts overlap", () => {
    expect(matchesPattern("ab*ba", "aba")).toBe(false);
    expect(matchesPattern("ab*ba", "abba")).toBe(true);
    expect(matchesPattern("a*a*a", "aa")).toBe(false);
    expect(matchesPattern("a*a*a", "aaa")).toBe(true);
  });

  test("a lone wildcard matches anything, including the empty string", () => {
    expect(matchesPattern("*", "")).toBe(true);
    expect(matchesPattern("*", "anything/at.all")).toBe(true);
  });

  test("a wildcard also spans line breaks: any run of characters", () => {
    expect(matchesPattern("a*b", "a\nb")).toBe(true);
    expect(matchesPattern("a*b", "a b")).toBe(true);
  });

  test("is case-sensitive and treats regex characters literally", () => {
    expect(matchesPattern("_GA", "_ga")).toBe(false);
    expect(matchesPattern("a.c", "abc")).toBe(false);
    expect(matchesPattern("a+b*", "a+bcd")).toBe(true);
  });
});

const BASE = "https://shop.example/page";

const rule = (
  serviceId: string,
  pattern: string,
  rest: Partial<ResourceRule> = {},
): ResourceRule => ({ pattern, serviceId, drop: false, ...rest });

const ids = (
  rules: ResourceRule[],
  url: string,
  kind: ResourceKind = "script",
  element?: HasAttributes,
) => findMatch(rules, kind, url, BASE, element)?.serviceIds ?? [];

describe("findMatch: which services own a resource", () => {
  test("resolves relative and protocol-relative URLs against the base", () => {
    const rules = [rule("analytics", "https://stats.example/*")];
    expect(ids(rules, "//stats.example/a.js")).toEqual(["analytics"]);
    expect(
      findMatch(rules, "script", "/a.js", "https://stats.example/p")
        ?.serviceIds,
    ).toEqual(["analytics"]);
  });

  test("the most specific pattern wins, whatever the order of the rules", () => {
    const wide = rule("wide", "https://a.test/*");
    const narrow = rule("narrow", "https://a.test/x/y*");
    expect(ids([narrow, wide], "https://a.test/x/y.js")).toEqual(["narrow"]);
    expect(ids([wide, narrow], "https://a.test/x/y.js")).toEqual(["narrow"]);
    expect(ids([wide, narrow], "https://a.test/other.js")).toEqual(["wide"]);
  });

  test("a pattern naming a path beats a whole-origin pattern with more literal characters", () => {
    const rules = [
      rule("origin", "https://a-very-long-host.example/*"),
      rule("path", "https://*/gtag/js*"),
    ];
    expect(ids(rules, "https://a-very-long-host.example/gtag/js")).toEqual([
      "path",
    ]);
  });

  test("equally specific patterns of different services tie; a service does not tie with itself", () => {
    const rules = [
      rule("special", "https://stats.example/special*"),
      rule("twin", "https://stats.example/special*"),
      rule("twin", "https://stats.example/special*"),
    ];
    expect(ids(rules, "https://stats.example/special.js")).toEqual([
      "special",
      "twin",
    ]);
  });

  test("a rule that names its kinds applies to those only", () => {
    const rules = [
      rule("maps", "https://maps.example/embed*", { kinds: ["iframe"] }),
    ];
    const url = "https://maps.example/embed?pb=1";
    expect(ids(rules, url, "iframe")).toEqual(["maps"]);
    expect(ids(rules, url, "img")).toEqual([]);
    expect(ids(rules, url, "script")).toEqual([]);
  });

  test("ignores URLs that match nothing or cannot be parsed", () => {
    const rules = [rule("analytics", "https://stats.example/*")];
    expect(findMatch(rules, "script", "https://other.example/a.js", BASE)).toBe(
      null,
    );
    expect(findMatch(rules, "script", "http://", BASE)).toBe(null);
  });

  test("a rule with requiresAttribute holds only an element that carries that attribute with a value", () => {
    const rules = [
      rule("umami", "*/script.js", { requiresAttribute: "data-website-id" }),
    ];
    const tag = (attributes: Record<string, string>): HasAttributes => ({
      getAttribute: (name) => attributes[name] ?? null,
    });
    const url = "https://stats.example/script.js";
    expect(ids([...rules], url)).toEqual([]);
    expect(ids([...rules], url, "script", tag({}))).toEqual([]);
    expect(
      ids([...rules], url, "script", tag({ "data-website-id": "" })),
    ).toEqual([]);
    expect(
      ids([...rules], url, "script", tag({ "data-website-id": "abc-123" })),
    ).toEqual(["umami"]);
  });

  test("a rule whose attribute is missing yields to another service's plain rule for the same URL, and vice versa", () => {
    const rules = [
      rule("umami", "*/script.js", { requiresAttribute: "data-website-id" }),
      rule("site", "*"),
    ];
    const tag = (attributes: Record<string, string>): HasAttributes => ({
      getAttribute: (name) => attributes[name] ?? null,
    });
    const url = "https://stats.example/script.js";
    expect(
      ids(rules, url, "script", tag({ "data-website-id": "abc" })),
    ).toEqual(["umami"]);
    expect(ids(rules, url, "script", tag({}))).toEqual(["site"]);
  });
});

describe("ruleHoldsElement: whether a rule's tag attribute is on the element", () => {
  const tag = (attributes: Record<string, string>): HasAttributes => ({
    getAttribute: (name) => attributes[name] ?? null,
  });

  test("a rule without requiresAttribute holds every element", () => {
    expect(ruleHoldsElement({})).toBe(true);
    expect(ruleHoldsElement({ requiresAttribute: undefined })).toBe(true);
  });

  test("one with it only when the element carries it with a non-empty value", () => {
    const rule = { requiresAttribute: "data-website-id" };
    expect(ruleHoldsElement(rule)).toBe(false);
    expect(ruleHoldsElement(rule, tag({}))).toBe(false);
    expect(ruleHoldsElement(rule, tag({ "data-website-id": "" }))).toBe(false);
    expect(ruleHoldsElement(rule, tag({ "data-website-id": "abc" }))).toBe(
      true,
    );
  });
});

describe("findOwners", () => {
  test("a tie drops only when every tied rule drops", () => {
    const owners = (drops: boolean[]) =>
      findOwners(
        drops.map((drop, i) => rule(`s${i}`, "https://t.test/*", { drop })),
        "https://t.test/x",
      );
    expect(owners([true, false])).toEqual({
      serviceIds: ["s0", "s1"],
      drop: false,
    });
    expect(owners([true, true])?.drop).toBe(true);
  });

  test("name patterns are compared by their literal characters", () => {
    const rules = [
      { pattern: "_ga*", serviceId: "wide", drop: false },
      { pattern: "_ga_ABC*", serviceId: "narrow", drop: true },
    ];
    expect(findOwners(rules, "_ga_ABC123", nameSpecificity)).toEqual({
      serviceIds: ["narrow"],
      drop: true,
    });
    expect(findOwners(rules, "_gid", nameSpecificity)).toBeNull();
    expect(findOwners(rules, "_ga", nameSpecificity)?.serviceIds).toEqual([
      "wide",
    ]);
  });
});
