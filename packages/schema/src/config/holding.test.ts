import { describe, expect, test } from "vitest";
import {
  asksConsent,
  canHold,
  consentFixed,
  holdsAnything,
  holdsByAddress,
  keepsConsentCopy,
  offeredCategories,
  platformTypes,
} from "./holding";

describe("the platforms the banner's script hands the visitor's choice to", () => {
  test("those a service names in its consent interface, each once; none without one", () => {
    const handed = (
      type: "shopify" | "wix",
      purpose: "analytics" | "marketing",
    ) => ({
      consentInterface: { type, purpose },
    });
    expect([
      ...platformTypes([
        handed("shopify", "analytics"),
        handed("shopify", "marketing"),
        {},
      ]),
    ]).toEqual(["shopify"]);
    expect([...platformTypes([{}, handed("wix", "analytics")])]).toEqual([
      "wix",
    ]);
    expect([...platformTypes([{}, { consentInterface: undefined }])]).toEqual(
      [],
    );
  });
});

describe("whether the visitor's decision is also kept in local storage", () => {
  test("on a site that hands a service to Wix's consent interface; on any other not", () => {
    const wix = { consentInterface: { type: "wix", purpose: "analytics" } };
    const shopify = {
      consentInterface: { type: "shopify", purpose: "analytics" },
    };
    expect(keepsConsentCopy({ services: [{}, wix] })).toBe(true);
    expect(keepsConsentCopy({ services: [shopify, {}] })).toBe(false);
    expect(keepsConsentCopy({ services: [] })).toBe(false);
  });
});

describe("whether the banner asks the visitor about a service", () => {
  test("one that needs consent; not one that needs none, nor one on stand-by, nor one nobody has named", () => {
    expect(asksConsent({ requiresConsent: true })).toBe(true);
    expect(asksConsent({ requiresConsent: false })).toBe(false);
    expect(asksConsent({ requiresConsent: true, standby: true })).toBe(false);
    expect(asksConsent({ requiresConsent: true, detailsMissing: true })).toBe(
      false,
    );
  });
});

describe("the categories the banner offers", () => {
  test("each but one whose services are all unnamed; one without a service of the site stays", () => {
    const config = {
      categories: ["functional", "analytics", "marketing", "media"] as const,
      services: [
        { category: "analytics" },
        { category: "analytics", detailsMissing: true as const },
        { category: "marketing", detailsMissing: true as const },
        { category: "media", standby: true as const },
      ],
    };
    expect(offeredCategories(config)).toEqual([
      "functional",
      "analytics",
      "media",
    ]);
  });
});

describe("whether a service always needs consent", () => {
  test("one handed to its platform's consent interface does; any other is the owner's choice", () => {
    expect(
      consentFixed({
        consentInterface: { type: "wix", purpose: "analytics" },
      }),
    ).toBe(true);
    expect(consentFixed({})).toBe(false);
  });
});

describe("whether the proposal holds an entry's servers by their addresses", () => {
  const platform = { type: "shopify", purpose: "analytics" } as const;

  test("only an entry that may ask for consent and has no platform's consent interface", () => {
    expect(holdsByAddress({ legalBasisHint: "consent" })).toBe(true);
    expect(holdsByAddress({ legalBasisHint: "legitimate-interest" })).toBe(
      true,
    );
    // A necessary service is never held; the platform's interface holds the other.
    expect(holdsByAddress({ legalBasisHint: "necessary" })).toBe(false);
    for (const legalBasisHint of [
      "consent",
      "legitimate-interest",
      "necessary",
    ] as const) {
      expect(
        holdsByAddress({ legalBasisHint, consentInterface: platform }),
        legalBasisHint,
      ).toBe(false);
    }
  });
});

describe("what the banner's script holds of a service", () => {
  const rules = (
    kind?: "resources" | "functions" | "network" | "cookies" | "storageKeys",
  ) => ({
    block: {
      resources: [],
      functions: [],
      network: [],
      cookies: [],
      storageKeys: [],
      ...(kind ? { [kind]: [{ pattern: "x" }] } : {}),
    },
  });
  // Placeholders without frames: a widget's box, a chat's launcher.
  const boxed = { kind: "reviews", boxes: ["#x"] };
  const launcher = { kind: "chat", launcher: true };

  test("holds the service itself back only by rules for what it loads, or an embed's frames", () => {
    for (const kind of ["resources", "functions", "network"] as const) {
      expect(canHold(rules(kind)), kind).toBe(true);
    }
    expect(canHold({ ...rules(), embed: { iframeUrls: ["x"] } })).toBe(true);
    // A placeholder's box or launcher holds nothing by itself.
    expect(canHold({ ...rules(), embed: boxed })).toBe(false);
    expect(canHold({ ...rules(), embed: launcher })).toBe(false);
    expect(canHold(rules("cookies"))).toBe(false);
    expect(canHold(rules("storageKeys"))).toBe(false);
  });

  test("holds something of it by any block rule or an embed, and nothing without", () => {
    for (const kind of [
      "resources",
      "functions",
      "network",
      "cookies",
      "storageKeys",
    ] as const) {
      expect(holdsAnything(rules(kind)), kind).toBe(true);
    }
    expect(holdsAnything({ ...rules(), embed: { iframeUrls: ["x"] } })).toBe(
      true,
    );
    expect(holdsAnything({ ...rules(), embed: boxed })).toBe(false);
    // Known by its cookies alone: detected and cleaned up, never held.
    expect(holdsAnything(rules())).toBe(false);
  });

  test("holds a service it hands to the platform's consent interface, without rules", () => {
    const handed = {
      ...rules(),
      consentInterface: { type: "wix", purpose: "analytics" } as const,
    };
    expect(canHold(handed)).toBe(true);
    expect(holdsAnything(handed)).toBe(true);
  });
});
