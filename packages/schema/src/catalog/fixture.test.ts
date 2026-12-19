import { describe, expect, test } from "vitest";
import { type CatalogEntryInput, catalogEntrySchema } from "./entry";
import { fixtureCoverageProblems } from "./fixture";

/** An entry recognised by its global, whose server can be anywhere. */
function anywhereEntry(corroborated: CatalogEntryInput["corroborated"]) {
  return catalogEntrySchema.parse({
    id: "anywhere-analytics",
    name: "Anywhere Analytics",
    provider: {
      name: "Example GmbH",
      address: "Musterstraße 1, 10115 Berlin",
      country: "DE",
      privacyPolicyUrl: "https://example.com/privacy",
    },
    category: "analytics",
    legalBasisHint: "consent",
    detect: { globals: ["anywhere"] },
    corroborated,
    block: { network: [{ pattern: "*/api/send", action: "drop" }] },
    disclosure: {
      de: {
        purpose: "Zweck",
        dataProcessed: "Daten",
        retention: "unknown",
        thirdCountryTransfer: "unknown",
      },
      en: {
        purpose: "Purpose",
        dataProcessed: "Data",
        retention: "unknown",
        thirdCountryTransfer: "unknown",
      },
    },
    facts: { profiling: "unknown", outsideEea: "unknown" },
    sources: ["https://example.com/docs"],
    reviewedAt: "2026-11-18",
  });
}

const fixture = (samples: { scripts?: string[]; requests?: string[] }) => ({
  service: "anywhere-analytics",
  sources: ["https://example.com/docs"],
  samples: { globals: ["anywhere"], ...samples },
});

describe("fixtureCoverageProblems: corroborated rules", () => {
  test("a script on any server counts as detected by them; the proposal holds it at its address", () => {
    const entry = anywhereEntry({ scriptUrls: ["*/script.js", "*/api/send"] });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({
          scripts: ["https://stats.example.org/script.js"],
          requests: ["https://stats.example.org/api/send"],
        }),
      ),
    ).toEqual([]);
  });

  test("a request only they match counts only beside a script sample on the same server", () => {
    const entry = anywhereEntry({ scriptUrls: ["*/script.js", "*/collect"] });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({
          scripts: ["https://stats.example.org/script.js"],
          requests: [
            "https://stats.example.org/collect",
            "https://elsewhere.example.org/collect",
          ],
        }),
      ),
    ).toEqual(["request not blocked: https://elsewhere.example.org/collect"]);
  });

  test("every corroborated rule needs a sample", () => {
    const entry = anywhereEntry({ scriptUrls: ["*/script.js", "*/api/send"] });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({ scripts: ["https://stats.example.org/script.js"] }),
      ),
    ).toEqual(["corroborated rule without a sample: */api/send"]);
  });

  test("a script no rule detects is still reported", () => {
    const entry = anywhereEntry({ scriptUrls: ["*/script.js"] });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({
          scripts: [
            "https://stats.example.org/script.js",
            "https://stats.example.org/other.js",
          ],
        }),
      ),
    ).toEqual([
      "script not detected: https://stats.example.org/other.js",
      "script not blocked: https://stats.example.org/other.js",
    ]);
  });
});

/** A hosted platform's necessary part: recognised on its own pages, never held. */
function platformEntry(
  overrides: Partial<CatalogEntryInput> = {},
): ReturnType<typeof catalogEntrySchema.parse> {
  return catalogEntrySchema.parse({
    ...anywhereEntry(undefined),
    id: "platform",
    category: "necessary",
    legalBasisHint: "necessary",
    detect: {
      cookies: ["_platform_session"],
      scriptUrls: ["*/_platform/runtime/*"],
    },
    corroborated: {
      hosts: ["static.platform-cdn.test"],
      scriptUrls: ["https://cdn.platform.test/shop/*"],
    },
    block: {},
    ...overrides,
  });
}

describe("fixtureCoverageProblems: rules that name without holding (`namedOnly`)", () => {
  const CODE = "https://cdn.example.net/apps/widget/loader.js";
  const IMAGE = "https://img.example.net/badge.svg";
  const named = (block: CatalogEntryInput["block"]) =>
    catalogEntrySchema.parse({
      ...anywhereEntry(undefined),
      detect: {
        globals: ["anywhere"],
        hosts: ["img.example.net"],
        scriptUrls: ["https://cdn.example.net/apps/widget/*"],
      },
      namedOnly: ["img.example.net", "https://cdn.example.net/apps/widget/*"],
      block,
    });

  test("a sample a named-only rule matches is detected and must not be held", () => {
    const entry = named({
      network: [{ pattern: "*/api/send", action: "drop" }],
    });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({
          scripts: [CODE],
          requests: [IMAGE, "https://stats.example.org/api/send"],
        }),
      ),
    ).toEqual([]);
  });

  test("one that another rule of the entry holds is named", () => {
    // The schema refuses a block rule over a named-only rule or inside it;
    // one that only overlaps it (another host part) is the fixture's to find.
    const entry = named({
      network: [{ pattern: "*/api/send", action: "drop" }],
      resources: [{ pattern: "https://*.example.net/apps/widget/loader.js" }],
    });
    expect(
      fixtureCoverageProblems(
        entry,
        fixture({ scripts: [CODE], requests: [IMAGE] }),
      ),
    ).toEqual([`named-only script held: ${CODE}`]);
  });
});

describe("fixtureCoverageProblems: an entry that holds nothing by address", () => {
  const samples = {
    scripts: [
      "https://store.example/_platform/runtime/app.js",
      "https://static.platform-cdn.test/bundle.js",
      "https://cdn.platform.test/shop/theme.js",
    ],
    requests: [
      "https://static.platform-cdn.test/image.png",
      "https://cdn.platform.test/shop/font.woff2",
    ],
    cookies: ["_platform_session"],
  };
  const platformFixture = (extra: Partial<typeof samples> = {}) => ({
    service: "platform",
    sources: ["https://example.com/docs"],
    samples: { ...samples, ...extra },
  });

  test("needs no block or cleanup rule for its samples: nothing of it is held", () => {
    expect(fixtureCoverageProblems(platformEntry(), platformFixture())).toEqual(
      [],
    );
    // Handed to the platform's consent interface: the same.
    const handed = platformEntry({
      category: "analytics",
      legalBasisHint: "consent",
      consentInterface: { type: "shopify", purpose: "analytics" },
    });
    expect(fixtureCoverageProblems(handed, platformFixture())).toEqual([]);
  });

  test("still reports what no rule detects", () => {
    expect(
      fixtureCoverageProblems(
        platformEntry(),
        platformFixture({
          scripts: [
            ...samples.scripts,
            "https://cdn.platform.test/extensions/app.js",
          ],
          requests: [
            ...samples.requests,
            "https://cdn.platform.test/extensions/pixel",
          ],
          cookies: [...samples.cookies, "_other_cookie"],
        }),
      ),
    ).toEqual([
      "script not detected: https://cdn.platform.test/extensions/app.js",
      "request not detected: https://cdn.platform.test/extensions/pixel",
      "cookie not detected: _other_cookie",
    ]);
  });

  test("an entry held by address still owes block and cleanup rules", () => {
    const held = platformEntry({
      category: "analytics",
      legalBasisHint: "consent",
      corroborated: { hosts: ["static.platform-cdn.test"] },
    });
    expect(
      fixtureCoverageProblems(
        held,
        platformFixture({
          scripts: ["https://store.example/_platform/runtime/app.js"],
          requests: ["https://static.platform-cdn.test/image.png"],
        }),
      ),
    ).toEqual([
      "script not blocked: https://store.example/_platform/runtime/app.js",
      // Only beside a script sample of the same server.
      "request not blocked: https://static.platform-cdn.test/image.png",
      "cookie not cleaned up: _platform_session",
    ]);
  });
});

describe("fixtureCoverageProblems: a cookie a vendor sets on its own domain", () => {
  // As Vimeo's player sets `vuid` on `.vimeo.com` inside its frame.
  const player = (cleanup: string[]) =>
    catalogEntrySchema.parse({
      ...anywhereEntry(undefined),
      id: "example-player",
      category: "media",
      detect: { hosts: ["player.example.test"], cookies: ["vuid"] },
      block: {
        resources: [{ pattern: "https://player.example.test/video/*" }],
      },
      embed: {
        kind: "video",
        iframeUrls: ["https://player.example.test/video/*"],
      },
      cleanup: { cookies: cleanup },
    });
  const fixture = (vendorCookies: string[]) => ({
    service: "example-player",
    sources: ["https://example.com/docs"],
    samples: {
      iframes: ["https://player.example.test/video/1"],
      vendorCookies,
    },
  });

  test("must be detected, and needs no cleanup rule: no page of the site can delete it", () => {
    expect(fixtureCoverageProblems(player([]), fixture(["vuid"]))).toEqual([]);
    expect(
      fixtureCoverageProblems(player([]), fixture(["vuid", "other"])),
    ).toEqual(["cookie not detected: other"]);
  });

  test("no cleanup rule may promise to delete it", () => {
    expect(
      fixtureCoverageProblems(player(["vuid"]), fixture(["vuid"])),
    ).toEqual(["cookie of the vendor's own domain cleaned up: vuid"]);
  });
});

describe("fixtureCoverageProblems: a storage key of a hosted platform's held part", () => {
  // A family's part cannot detect a storage key (the catalog refuses it, as an
  // embed on any page can write one), so it owes holding and deleting it.
  const part = (block: string[], cleanup: string[]) =>
    catalogEntrySchema.parse({
      ...anywhereEntry(undefined),
      id: "platform-monitoring",
      detect: {},
      block: { storageKeys: block.map((pattern) => ({ pattern })) },
      cleanup: { storageKeys: cleanup },
    });
  const fixture = {
    service: "platform-monitoring",
    sources: ["https://example.com/docs"],
    samples: { storageKeys: ["platform.sessionId"] },
  };
  const inFamily = { inFamily: true };

  test("is covered by a block and a cleanup rule, without detect", () => {
    const entry = part(["platform.sessionId"], ["platform.sessionId"]);
    expect(fixtureCoverageProblems(entry, fixture, inFamily)).toEqual([]);
  });

  test("is reported where it is not held or not deleted", () => {
    expect(
      fixtureCoverageProblems(
        part([], ["platform.sessionId"]),
        fixture,
        inFamily,
      ),
    ).toEqual(["storage key not blocked: platform.sessionId"]);
    expect(
      fixtureCoverageProblems(
        part(["platform.sessionId"], []),
        fixture,
        inFamily,
      ),
    ).toEqual(["storage key not cleaned up: platform.sessionId"]);
  });

  test("a part its platform's consent interface holds owes them a block and a cleanup rule too", () => {
    const handed = (block: string[], cleanup: string[]) =>
      catalogEntrySchema.parse({
        ...part(block, cleanup),
        id: "platform-analytics",
        consentInterface: { type: "wix", purpose: "analytics" },
      });
    expect(
      fixtureCoverageProblems(
        handed(["platform.sessionId"], ["platform.sessionId"]),
        fixture,
        inFamily,
      ),
    ).toEqual([]);
    expect(fixtureCoverageProblems(handed([], []), fixture, inFamily)).toEqual([
      "storage key not blocked: platform.sessionId",
      "storage key not cleaned up: platform.sessionId",
    ]);
  });

  test("the platform's necessary part, which nothing holds, owes their detection", () => {
    const necessary = catalogEntrySchema.parse({
      ...part(["platform.sessionId"], ["platform.sessionId"]),
      id: "platform",
      category: "necessary",
      legalBasisHint: "necessary",
    });
    expect(fixtureCoverageProblems(necessary, fixture, inFamily)).toEqual([
      "storage key not detected: platform.sessionId",
    ]);
  });

  test("outside a family, a held entry still owes its detection", () => {
    const entry = part(["platform.sessionId"], ["platform.sessionId"]);
    expect(fixtureCoverageProblems(entry, fixture)).toEqual([
      "storage key not detected: platform.sessionId",
    ]);
  });
});
