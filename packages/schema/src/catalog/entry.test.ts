import { describe, expect, test } from "vitest";
import { CONFIG_LIMITS } from "../limits";
import { type CatalogEntryInput, validateCatalogEntry } from "./entry";

function validEntry(): CatalogEntryInput {
  return {
    id: "example-service",
    name: "Example Service",
    provider: {
      name: "Example GmbH",
      address: "Musterstraße 1, 10115 Berlin",
      country: "DE",
      privacyPolicyUrl: "https://example.com/privacy",
    },
    category: "analytics",
    legalBasisHint: "consent",
    detect: { hosts: ["*.example.com"], globals: ["example.track"] },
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
        retention: "30 days",
        thirdCountryTransfer: "None",
      },
    },
    facts: { profiling: "no", outsideEea: "unknown" },
    sources: ["https://example.com/docs"],
    reviewedAt: "2026-10-21",
  };
}

/** An entry a hosted platform's family may have: known by a cookie of the site's domain. */
function memberEntry(): CatalogEntryInput {
  return { ...validEntry(), detect: { cookies: ["_example_session"] } };
}

function errorsFor(entry: unknown) {
  const result = validateCatalogEntry(entry);
  if (result.ok) throw new Error("expected validation to fail");
  return result.errors;
}

describe("validateCatalogEntry", () => {
  test("accepts a minimal entry and applies defaults", () => {
    const result = validateCatalogEntry(validEntry());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.block).toEqual({
      action: "queue",
      resources: [],
      functions: [],
      cookies: [],
      storageKeys: [],
      network: [],
    });
    expect(result.value.cleanup).toEqual({ cookies: [], storageKeys: [] });
    expect(result.value.detect.cookies).toEqual([]);
  });

  describe("the provider's pages in other languages", () => {
    const withPages = (pages: unknown) => {
      const entry = validEntry();
      (entry.provider as { privacyPolicyUrls?: unknown }).privacyPolicyUrls =
        pages;
      return entry;
    };

    test("accepts a German page beside the main one", () => {
      const result = validateCatalogEntry(
        withPages({ de: "https://example.com/de/datenschutz" }),
      );
      expect(result.ok && result.value.provider.privacyPolicyUrls).toEqual({
        de: "https://example.com/de/datenschutz",
      });
    });

    test.each([
      ["a page over http", { de: "http://example.com/de/datenschutz" }],
      ["a language the banner has not", { fr: "https://example.com/fr" }],
      ["no language at all", {}],
      ["the main page again", { de: "https://example.com/privacy" }],
    ])("refuses %s", (_, pages) => {
      expect(
        errorsFor(withPages(pages)).some((error) =>
          error.path.startsWith("provider.privacyPolicyUrls"),
        ),
      ).toBe(true);
    });
  });

  test("accepts per-rule action overrides, consent mode and embed", () => {
    const entry = validEntry();
    entry.block = {
      action: "queue",
      network: [{ pattern: "https://example.com/collect*", action: "drop" }],
      functions: [{ name: "example.track" }],
    };
    entry.consentMode = ["analytics_storage", "ad_storage"];
    entry.embed = {
      iframeUrls: ["https://example.com/embed/*"],
      aspectRatio: "16:9",
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);
  });

  test("an embed names its kind and where its placeholder goes: held frames, the boxes the vendor tells a site to put on the page, or a launcher", () => {
    const withEmbed = (embed: unknown) => ({ ...validEntry(), embed });
    for (const embed of [
      { kind: "video", iframeUrls: ["https://example.com/embed/*"] },
      { kind: "reviews", boxes: ["#reviews", ".rating-stars"] },
      { kind: "chat", launcher: true },
      { kind: "ad", boxes: ["ins.ads"], iframeUrls: ["https://example.com/*"] },
      // Without a kind, the placeholder shows content.
      { boxes: ["example-widget"] },
    ]) {
      expect(
        validateCatalogEntry(withEmbed(embed)).ok,
        JSON.stringify(embed),
      ).toBe(true);
    }
    // One of frames, boxes or a launcher at least.
    expect(errorsFor(withEmbed({ kind: "video" })).map((e) => e.path)).toEqual([
      "embed",
    ]);
    expect(errorsFor(withEmbed({})).map((e) => e.path)).toEqual(["embed"]);
    // No empty list of boxes or frames, no empty selector, no unknown kind,
    // and a launcher is only ever `true`.
    expect(errorsFor(withEmbed({ boxes: [] })).map((e) => e.path)).toContain(
      "embed.boxes",
    );
    expect(errorsFor(withEmbed({ boxes: [" "] })).map((e) => e.path)).toEqual([
      "embed.boxes[0]",
    ]);
    expect(
      validateCatalogEntry(
        withEmbed({ boxes: [`#${"a".repeat(CONFIG_LIMITS.selector - 1)}`] }),
      ).ok,
    ).toBe(true);
    expect(
      errorsFor(
        withEmbed({ boxes: [`#${"a".repeat(CONFIG_LIMITS.selector)}`] }),
      ).map((e) => e.path),
    ).toEqual(["embed.boxes[0]"]);
    expect(
      errorsFor(withEmbed({ iframeUrls: [], launcher: true })).map(
        (e) => e.path,
      ),
    ).toEqual(["embed.iframeUrls"]);
    expect(
      errorsFor(withEmbed({ kind: "podcast", launcher: true })).map(
        (e) => e.path,
      ),
    ).toEqual(["embed.kind"]);
    expect(
      errorsFor(withEmbed({ kind: "chat", launcher: false })).map(
        (e) => e.path,
      ),
    ).toContain("embed.launcher");
  });

  test("an embed without a place of its own gets a notice, and a notice is only ever true", () => {
    const withEmbed = (embed: unknown) => ({ ...validEntry(), embed });
    expect(validateCatalogEntry(withEmbed({ notice: true })).ok).toBe(true);
    expect(
      validateCatalogEntry(
        withEmbed({ kind: "video", notice: true, boxes: ["#x"] }),
      ).ok,
    ).toBe(true);
    expect(errorsFor(withEmbed({ notice: false })).map((e) => e.path)).toEqual(
      expect.arrayContaining(["embed.notice"]),
    );
  });

  test("namedOnly marks detect rules that name the service without holding what they match", () => {
    const entry = {
      ...validEntry(),
      detect: { hosts: ["*.example.com", "img.example.net"] },
      namedOnly: ["img.example.net"],
    };
    const result = validateCatalogEntry(entry);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.namedOnly).toEqual(["img.example.net"]);
    // Only a rule of the entry's own `detect.hosts` or `detect.scriptUrls`.
    expect(
      errorsFor({ ...entry, namedOnly: ["other.example.org"] }).map(
        (error) => error.path,
      ),
    ).toEqual(["namedOnly[0]"]);
    // A rule the entry also holds by is no named-only rule.
    expect(
      errorsFor({
        ...entry,
        block: { network: [{ pattern: "https://img.example.net/*" }] },
      }).map((error) => error.path),
    ).toEqual(["namedOnly[0]"]);
    expect(errorsFor({ ...entry, namedOnly: [] }).length).toBeGreaterThan(0);
    // A frame the entry holds is held too: a named-only rule may not cover it.
    expect(
      errorsFor({
        ...entry,
        embed: { iframeUrls: ["https://img.example.net/player/*"] },
      }).map((error) => error.path),
    ).toEqual(["namedOnly[0]"]);
  });

  test("reports the path of a nested invalid field", () => {
    const entry = validEntry();
    entry.provider.country = "Germany";
    expect(errorsFor(entry)).toEqual([
      {
        path: "provider.country",
        message: expect.any(String),
      },
    ]);
  });

  test("reports array indexes in paths", () => {
    const entry = validEntry();
    entry.detect.hosts = ["good.example.com", "Not A Host"];
    const errors = errorsFor(entry);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.path).toBe("detect.hosts[1]");
  });

  test("rejects a non-kebab-case id", () => {
    const entry = validEntry();
    entry.id = "Example_Service";
    expect(errorsFor(entry)[0]?.path).toBe("id");
  });

  test("rejects an unknown category and legal basis hint", () => {
    const entry = {
      ...validEntry(),
      category: "tracking",
      legalBasisHint: "x",
    };
    expect(
      errorsFor(entry)
        .map((e) => e.path)
        .sort(),
    ).toEqual(["category", "legalBasisHint"]);
  });

  test("requires both disclosure languages", () => {
    const entry = validEntry() as unknown as {
      disclosure: Record<string, unknown>;
    };
    delete entry.disclosure.de;
    expect(errorsFor(entry).map((e) => e.path)).toEqual(["disclosure.de"]);
  });

  test("requires every disclosure field, but allows 'unknown' text", () => {
    const entry = validEntry();
    entry.disclosure.en.retention = "";
    expect(errorsFor(entry).map((e) => e.path)).toEqual([
      "disclosure.en.retention",
    ]);
  });

  test("accepts former disclosure texts per language and field, on the entry and its self-hosted variant, and refuses empty or unknown ones", () => {
    const entry = validEntry();
    entry.formerDisclosure = {
      de: {
        purpose: ["Früherer Zweck"],
        dataProcessed: ["Frühere Daten"],
      },
      en: { dataProcessed: ["Earlier data"] },
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);

    const variant = validEntry();
    variant.selfHosted = {
      provider: {
        name: "Placeholder: operator of the self-hosted Example instance (the website operator)",
        address: "Placeholder: address of the operator",
        country: "unknown",
        privacyPolicyUrl: "https://example.com/placeholder-operator-privacy",
      },
      disclosure: structuredClone(validEntry().disclosure),
      facts: { profiling: "no", outsideEea: "unknown" },
      formerDisclosure: { en: { purpose: ["Earlier purpose"] } },
    };
    expect(validateCatalogEntry(variant).ok).toBe(true);

    const empty = validEntry();
    empty.formerDisclosure = {};
    expect(errorsFor(empty).map((e) => e.path)).toEqual(["formerDisclosure"]);
    const blank = validEntry();
    blank.formerDisclosure = { de: { dataProcessed: [""] } };
    expect(errorsFor(blank).map((e) => e.path)).toEqual([
      "formerDisclosure.de.dataProcessed[0]",
    ]);
    const unknown = validEntry();
    (unknown as { formerDisclosure?: unknown }).formerDisclosure = {
      de: { cookies: ["Former cookie"] },
    };
    expect(
      errorsFor(unknown).some((e) => e.path.startsWith("formerDisclosure.de")),
    ).toBe(true);
  });

  // A correction that only rewords what visitors are asked about marks its
  // earlier text as meaning the same.
  test("accepts a former purpose, data or transfer text marked as meaning the same, and refuses the mark on a name or retention, or written otherwise", () => {
    const marked = (text: string) => ({ text, sameMeaning: true });
    const entry = validEntry();
    (entry as { formerDisclosure?: unknown }).formerDisclosure = {
      de: {
        purpose: [marked("Früherer Zweck"), "Ganz früherer Zweck"],
        dataProcessed: [marked("Frühere Daten")],
        thirdCountryTransfer: [marked("Früher keine Übermittlung")],
      },
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);

    for (const [field, former] of [
      ["retention", marked("Früher")],
      ["name", marked("Früher")],
      ["purpose", { text: "Früher" }],
      ["purpose", { text: "Früher", sameMeaning: false }],
      ["purpose", { text: "", sameMeaning: true }],
    ] as const) {
      const wrong = validEntry();
      (wrong as { formerDisclosure?: unknown }).formerDisclosure = {
        de: { [field]: [former] },
      };
      expect(
        errorsFor(wrong).some((e) =>
          e.path.startsWith(`formerDisclosure.de.${field}[0]`),
        ),
        `${field}: ${JSON.stringify(former)}`,
      ).toBe(true);
    }
  });

  test("requires both facts, each yes, no or unknown", () => {
    const entry = validEntry() as unknown as { facts: Record<string, string> };
    entry.facts.profiling = "maybe";
    delete entry.facts.outsideEea;
    expect(
      errorsFor(entry)
        .map((e) => e.path)
        .sort(),
    ).toEqual(["facts.outsideEea", "facts.profiling"]);
  });

  test("requires sources and reviewedAt", () => {
    const entry = validEntry();
    entry.sources = [];
    entry.reviewedAt = "21.10.2026";
    expect(
      errorsFor(entry)
        .map((e) => e.path)
        .sort(),
    ).toEqual(["reviewedAt", "sources"]);
  });

  test("accepts an entry without a detection rule: the catalog takes it only where another entry implies it", () => {
    const entry = validEntry();
    entry.detect = {};
    expect(validateCatalogEntry(entry).ok).toBe(true);
  });

  test("refuses globals, storage keys, hosts and iframe URLs in the first tier of an entry of a hosted platform's family: an embed can set them", () => {
    const family = (extra: Partial<CatalogEntryInput>) => ({
      ...validEntry(),
      detect: {
        globals: ["Shopify"],
        storageKeys: ["platform_state"],
        hosts: ["assets.platform.test"],
        cookies: ["_platform_session"],
        scriptUrls: ["*/_platform/runtime/*", "https://assets.platform.test/*"],
      },
      embed: { iframeUrls: ["https://shop.platform.test/pay/*"] },
      ...extra,
    });
    const refused = [
      "detect.globals",
      "detect.storageKeys",
      "detect.hosts",
      "embed.iframeUrls",
    ];
    expect(
      errorsFor(family({ implies: ["platform-analytics"] })).map((e) => e.path),
    ).toEqual(refused);
    expect(
      errorsFor(
        family({ consentInterface: { type: "wix", purpose: "analytics" } }),
      ).map((e) => e.path),
    ).toEqual(refused);
    // Cookies, own-host paths and a named host's script URLs stay.
    const allowed = validEntry();
    allowed.implies = ["platform-analytics"];
    allowed.detect = {
      cookies: ["_platform_session"],
      scriptUrls: ["*/_platform/runtime/*", "https://assets.platform.test/*"],
    };
    expect(validateCatalogEntry(allowed).ok).toBe(true);
    // A placeholder in a box or for a launcher names no address.
    expect(
      validateCatalogEntry({
        ...allowed,
        embed: { kind: "reviews", boxes: ["#reviews"] },
      }).ok,
    ).toBe(true);
    // Outside a family, as before.
    expect(validateCatalogEntry(family({})).ok).toBe(true);
  });

  test("accepts rules that count only beside a detect rule, with defaults", () => {
    const entry = validEntry();
    entry.corroborated = { scriptUrls: ["*/script.js", "*/api/send"] };
    const result = validateCatalogEntry(entry);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.corroborated).toEqual({
      hosts: [],
      scriptUrls: ["*/script.js", "*/api/send"],
    });
    expect(validateCatalogEntry(validEntry()).ok).toBe(true);
  });

  test("rejects corroborated rules without a rule, or a script URL pattern without a literal path part", () => {
    const empty = validEntry();
    empty.corroborated = { hosts: [], scriptUrls: [] };
    expect(errorsFor(empty).map((e) => e.path)).toEqual(["corroborated"]);

    // A service's default file names on any host.
    const accepted = [
      "*/script.js",
      "*/script.js?*",
      "*/api/send",
      "*/api/send?*",
      "*/api/event",
      "*/js/script*.js",
      "*/js/pa-*.js",
      "*/piwik.php?*",
      "*/matomo.js",
      "*/js/container_*.js",
      "https://*/api/send",
      "*/js/script.*.js",
      "*/piwik.js",
      "*/matomo.php?*",
    ];
    const named = validEntry();
    named.corroborated = { scriptUrls: accepted };
    expect(validateCatalogEntry(named).ok).toBe(true);

    // Patterns that would match much of the web: no path, a path that ends
    // in a wildcard, or a last segment without three literal characters first.
    const refused = [
      "*",
      "*/*",
      "https://*/*",
      "*.*",
      "*?*",
      "https://*.*",
      "*.js",
      "*/*.js",
      "*/a*",
      "*/*/a*",
      "*//*.com/a*",
      "*/api/*",
      "*//w*",
      "*/j*",
      "*//www.*",
      "*/v*",
      "*/js/*",
      "*/a*.js",
      "*/ap*",
      // A `*` in the last segment spans folders without a literal parent.
      "*/wp-*.js",
      "*/sta*.js",
      "*/ass*.js",
      "https://*/wp-*.js",
      // A root address only of a named host, exactly or with any query (the
      // catalog decides whether the entry may name it: `familyProblems`).
      "https://*/",
      "*/",
      "*/?*",
      "https://log.example.test/*",
      "https://log.example.test/?a*",
      "https://log.example.test/?*x",
    ];
    const wide = validEntry();
    wide.corroborated = { scriptUrls: refused };
    expect(errorsFor(wide).map((e) => e.path)).toEqual(
      refused.map((_, n) => `corroborated.scriptUrls[${n}]`),
    );

    const host = validEntry();
    host.corroborated = { hosts: ["*"] };
    expect(errorsFor(host).map((e) => e.path)).toEqual([
      "corroborated.hosts[0]",
    ]);
  });

  test("accepts a literal path with a literal query prefix, such as Google's tag on a tagging server", () => {
    // A literal folder and file, then a literal `name=` and the start of its
    // value: a vendor's script on any host, by the id its query names.
    const accepted = ["*/gtag/js?id=G-*", "https://*/sdk/load?key=pk_*"];
    const named = validEntry();
    named.corroborated = { scriptUrls: accepted };
    expect(validateCatalogEntry(named).ok).toBe(true);

    const refused = [
      // No query prefix: the path alone is too short.
      "*/gtag/js",
      "*/gtag/js?*",
      "*/gtag/js*",
      // No literal folder before the last segment, or no path at all.
      "*/js?id=G-*",
      "*?id=G-*",
      // A wildcard in the path.
      "*/g*/js?id=G-*",
      // No literal start of the value, a wildcard in the name, or more after
      // the value's wildcard.
      "*/gtag/js?id=*",
      "*/gtag/js?*=G-*",
      "*/gtag/js?id=G-*&x=1",
    ];
    const wide = validEntry();
    wide.corroborated = { scriptUrls: refused };
    expect(errorsFor(wide).map((e) => e.path)).toEqual(
      refused.map((_, n) => `corroborated.scriptUrls[${n}]`),
    );
  });

  test("accepts the entries a platform implies and the consent interface a part is handed to", () => {
    const platform = memberEntry();
    platform.category = "necessary";
    platform.legalBasisHint = "necessary";
    platform.implies = ["example-analytics", "example-marketing"];
    expect(validateCatalogEntry(platform).ok).toBe(true);

    for (const purpose of ["preferences", "analytics", "marketing"] as const) {
      const part = memberEntry();
      part.consentInterface = { type: "shopify", purpose };
      expect(validateCatalogEntry(part).ok, purpose).toBe(true);
    }
    const wix = memberEntry();
    wix.consentInterface = { type: "wix", purpose: "analytics" };
    expect(validateCatalogEntry(wix).ok).toBe(true);
  });

  test("refuses a consent interface on an entry whose service needs no consent by default", () => {
    // The configured service needs consent where the hint is `consent`
    // (`requiresConsent`), and a configuration refuses an interface without it.
    for (const hint of ["necessary", "legitimate-interest"] as const) {
      const part = memberEntry();
      part.legalBasisHint = hint;
      part.consentInterface = { type: "shopify", purpose: "analytics" };
      expect(
        errorsFor(part).map((e) => e.path),
        hint,
      ).toEqual(["legalBasisHint"]);
    }
  });

  test("refuses a necessary entry whose service needs consent, and accepts one with another hint", () => {
    const consent = validEntry();
    consent.category = "necessary";
    expect(errorsFor(consent).map((e) => e.path)).toEqual(["category"]);
    for (const hint of ["necessary", "legitimate-interest"] as const) {
      const entry = validEntry();
      entry.category = "necessary";
      entry.legalBasisHint = hint;
      expect(validateCatalogEntry(entry).ok, hint).toBe(true);
    }
  });

  test("accepts the entries proposed with an entry beside its own detection, and refuses an empty, repeated or own id there", () => {
    const search = validEntry();
    search.proposeWith = ["example-stats"];
    expect(validateCatalogEntry(search).ok).toBe(true);

    const empty = validEntry();
    empty.proposeWith = [];
    expect(errorsFor(empty).map((e) => e.path)).toEqual(["proposeWith"]);

    const repeated = validEntry();
    repeated.proposeWith = ["example-stats", "example-stats"];
    expect(errorsFor(repeated).map((e) => e.path)).toEqual(["proposeWith"]);

    const own = validEntry();
    own.proposeWith = ["example-service"];
    expect(errorsFor(own).map((e) => e.path)).toEqual(["proposeWith[0]"]);
  });

  test("rejects an empty, repeated or own id in implies, and an unknown consent interface", () => {
    const empty = memberEntry();
    empty.implies = [];
    expect(errorsFor(empty).map((e) => e.path)).toEqual(["implies"]);

    const repeated = memberEntry();
    repeated.implies = ["example-analytics", "example-analytics"];
    expect(errorsFor(repeated).map((e) => e.path)).toEqual(["implies"]);

    const own = memberEntry();
    own.implies = ["example-service"];
    expect(errorsFor(own).map((e) => e.path)).toEqual(["implies[0]"]);

    const notKebab = memberEntry();
    notKebab.implies = ["Example Analytics"];
    expect(errorsFor(notKebab).map((e) => e.path)).toEqual(["implies[0]"]);

    const type = memberEntry();
    type.consentInterface = {
      type: "squarespace" as "wix",
      purpose: "analytics",
    };
    const purpose = memberEntry();
    purpose.consentInterface = {
      type: "wix",
      purpose: "necessary" as "analytics",
    };
    const extra = memberEntry();
    extra.consentInterface = {
      type: "wix",
      purpose: "analytics",
      ...{ version: 1 },
    };
    expect(errorsFor(type).map((e) => e.path)).toEqual([
      "consentInterface.type",
    ]);
    expect(errorsFor(purpose).map((e) => e.path)).toEqual([
      "consentInterface.purpose",
    ]);
    expect(errorsFor(extra).map((e) => e.path)).toEqual(["consentInterface"]);
  });

  test("lets an entry that holds nothing by address name a path of a named host, and nothing on any host", () => {
    const platform = () => {
      const entry = validEntry();
      entry.category = "necessary";
      entry.legalBasisHint = "necessary";
      return entry;
    };
    // The platform's own part of a host other companies serve from too.
    const paths = [
      "https://cdn.platform.test/shop/*",
      "https://cdn.platform.test/cloud/*",
      "https://cdn.platform.test/actions.js",
      // One endpoint with any query: a literal first segment, then `?`.
      "https://log.platform.test/pa?*",
    ];
    const shared = platform();
    shared.corroborated = { scriptUrls: paths };
    expect(validateCatalogEntry(shared).ok).toBe(true);
    const handed = memberEntry();
    handed.consentInterface = { type: "shopify", purpose: "analytics" };
    handed.corroborated = { scriptUrls: paths };
    expect(validateCatalogEntry(handed).ok).toBe(true);

    // A default file name on any host, a wildcard host, the whole host (that
    // is `corroborated.hosts`), or a path without a literal first segment,
    // which claims the host's other tenants (`/extensions/`) too: never for an
    // entry that holds nothing.
    const refused = [
      "*/script.js",
      "https://*/api/send",
      "https://*.platform.test/shop/*",
      "https://cdn.platform.test/*",
      "https://cdn.platform.test/*.js",
      "https://cdn.platform.test/*s*",
      "https://cdn.platform.test/*/assets/*",
      "https://cdn.platform.test/e*",
      "https://cdn.platform.test/?*",
      "https://cdn.platform.test/p*?*",
    ];
    const anywhere = platform();
    anywhere.corroborated = { scriptUrls: refused };
    expect(errorsFor(anywhere).map((e) => e.path)).toEqual(
      refused.map((_, n) => `corroborated.scriptUrls[${n}]`),
    );

    // An entry held by address still needs a narrow path, also on a named host.
    const held = validEntry();
    held.corroborated = { scriptUrls: ["https://cdn.platform.test/shop/*"] };
    expect(errorsFor(held).map((e) => e.path)).toEqual([
      "corroborated.scriptUrls[0]",
    ]);
  });

  test("accepts a self-hosted variant with a placeholder provider, its own texts and facts, and refuses one whose provider is a real company", () => {
    const entry = validEntry();
    const disclosure = structuredClone(validEntry().disclosure);
    entry.selfHosted = {
      provider: {
        name: "Placeholder: operator of the self-hosted Example instance (the website operator)",
        address: "Placeholder: address of the operator",
        country: "unknown",
        privacyPolicyUrl: "https://example.com/placeholder-operator-privacy",
      },
      disclosure,
      facts: { profiling: "no", outsideEea: "unknown" },
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);

    const named = structuredClone(entry);
    if (named.selfHosted) named.selfHosted.provider.name = "Example GmbH";
    expect(errorsFor(named).map((e) => e.path)).toEqual([
      "selfHosted.provider.name",
    ]);

    // Only provider, texts and facts: nothing else of the entry changes.
    const more = { ...entry, selfHosted: { ...entry.selfHosted, block: {} } };
    expect(errorsFor(more)[0]?.path).toBe("selfHosted");
  });

  test("refuses a self-hosted variant whose placeholder is not the operator's, as one that says no source names the provider", () => {
    const entry = validEntry();
    entry.selfHosted = {
      provider: {
        name: "Placeholder: the provider of the Example app is not in the sources yet",
        address: "Placeholder: address of the provider",
        country: "unknown",
        privacyPolicyUrl: "https://example.com/placeholder-provider-privacy",
      },
      disclosure: structuredClone(validEntry().disclosure),
      facts: { profiling: "no", outsideEea: "unknown" },
    };
    expect(errorsFor(entry).map((e) => e.path)).toEqual([
      "selfHosted.provider.name",
    ]);
  });

  test("lets a self-hosted variant name the vendor's own hosted service, never with an empty name", () => {
    const entry = validEntry();
    entry.selfHosted = {
      provider: {
        name: "Placeholder: operator of the self-hosted Example instance (the website operator)",
        address: "Placeholder: address of the operator",
        country: "unknown",
        privacyPolicyUrl: "https://example.com/placeholder-operator-privacy",
      },
      disclosure: structuredClone(validEntry().disclosure),
      facts: { profiling: "no", outsideEea: "unknown" },
      hostedServiceName: "Example Cloud",
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);
    if (entry.selfHosted) entry.selfHosted.hostedServiceName = " ";
    expect(errorsFor(entry).map((e) => e.path)).toEqual([
      "selfHosted.hostedServiceName",
    ]);
  });

  test("lets a self-hosted variant be the proposal's default, said only as true", () => {
    const entry = validEntry();
    entry.selfHosted = {
      provider: {
        name: "Placeholder: operator of the self-hosted Example instance (the website operator)",
        address: "Placeholder: address of the operator",
        country: "unknown",
        privacyPolicyUrl: "https://example.com/placeholder-operator-privacy",
      },
      disclosure: structuredClone(validEntry().disclosure),
      facts: { profiling: "no", outsideEea: "unknown" },
      byDefault: true,
    };
    expect(validateCatalogEntry(entry).ok).toBe(true);
    const off = {
      ...entry,
      selfHosted: { ...entry.selfHosted, byDefault: false },
    };
    expect(errorsFor(off).map((e) => e.path)).toEqual(["selfHosted.byDefault"]);
  });

  test("rejects unknown fields", () => {
    const entry = { ...validEntry(), extra: true };
    expect(errorsFor(entry)[0]?.path).toBe("");
  });

  test("rejects a bad block action, signal and duplicate signal", () => {
    const entry = validEntry();
    entry.block = {
      resources: [
        { pattern: "https://example.com/*", action: "delete" as "drop" },
      ],
    };
    entry.consentMode = ["analytics_storage", "analytics_storage"];
    expect(
      errorsFor(entry)
        .map((e) => e.path)
        .sort(),
    ).toEqual(["block.resources[0].action", "consentMode"]);
  });

  test("rejects non-object input", () => {
    expect(errorsFor(null)).toHaveLength(1);
    expect(errorsFor("text")).toHaveLength(1);
  });
});
