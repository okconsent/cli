import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  addTrackerService,
  CONFIG_LIMITS,
  findTrackerService,
  type UnknownTracker,
  validateSiteConfig,
} from "../index";
import { sharedHostPatternsOf } from "./tracker";

/** A site with Google Analytics, Meta Pixel, YouTube and a first-party tracker (`fixtures/tracker-site.json`). */
const staticConfig = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./fixtures/tracker-site.json", import.meta.url)),
    "utf8",
  ),
);

/** That configuration without the first-party tracker. */
function withoutTracker() {
  const parsed = validateSiteConfig({
    ...staticConfig,
    services: staticConfig.services.filter(
      (service: { id: string }) => service.id !== "first-party-tracker",
    ),
  });
  if (!parsed.ok) throw new Error("test configuration is invalid");
  return parsed.value;
}

const TRACKER: UnknownTracker = {
  id: "tracker:example-analytics.test",
  confidence: "confirmed",
  domain: "example-analytics.test",
  origins: ["https://tracker.example-analytics.test"],
  cookies: ["fp_visitor"],
  storageKeys: [],
  category: "analytics",
  states: ["first-visit"],
  evidence: "Cookie fp_visitor identifies the visitor.",
};

describe("a custom service for an unknown tracker", () => {
  test("is valid, needs consent and blocks the cookie and the requests until then", () => {
    const { config, service } = addTrackerService(withoutTracker(), TRACKER);
    expect(validateSiteConfig(config).ok).toBe(true);
    expect(service).toMatchObject({
      id: "example-analytics-test",
      requiresConsent: true,
      category: "analytics",
      block: {
        action: "queue",
        cookies: [{ pattern: "fp_visitor" }],
        network: [{ pattern: "https://tracker.example-analytics.test/*" }],
        resources: [{ pattern: "https://tracker.example-analytics.test/*" }],
      },
      cleanup: { cookies: ["fp_visitor"] },
      detailsMissing: true,
    });
    expect(Object.keys(service.disclosure)).toEqual(config.languages);
  });

  test("gets a notice where the tracker showed something, and none where it did not", () => {
    const shown = addTrackerService(withoutTracker(), {
      ...TRACKER,
      shows: true,
    });
    expect(shown.service.embed).toEqual({ notice: true });
    expect(validateSiteConfig(shown.config).ok).toBe(true);
    expect(
      addTrackerService(withoutTracker(), TRACKER).service,
    ).not.toHaveProperty("embed");
  });

  test("says that its host tracks where the scan saw it track, and nothing where it did not", () => {
    const tracking = addTrackerService(withoutTracker(), {
      ...TRACKER,
      tracks: true,
    });
    expect(tracking.service.tracks).toBe(true);
    expect(validateSiteConfig(tracking.config).ok).toBe(true);
    expect(
      addTrackerService(withoutTracker(), TRACKER).service,
    ).not.toHaveProperty("tracks");
  });

  test("switches its category on, with the draft texts, when the site did not use it", () => {
    const base = withoutTracker();
    const without = {
      ...base,
      categories: base.categories.filter((c) => c !== "marketing"),
      services: base.services.filter((s) => s.category !== "marketing"),
      texts: Object.fromEntries(
        Object.entries(base.texts).map(([language, texts]) => [
          language,
          {
            ...texts,
            categories: { ...texts?.categories, marketing: undefined },
          },
        ]),
      ),
    } as typeof base;
    const { config } = addTrackerService(without, TRACKER, "marketing");
    expect(config.categories).toContain("marketing");
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("takes a free id and leaves the configuration it was given untouched", () => {
    const base = withoutTracker();
    const first = addTrackerService(base, TRACKER);
    const second = addTrackerService(first.config, TRACKER);
    expect(second.service.id).toBe("example-analytics-test-2");
    expect(base.services.map((s) => s.id)).not.toContain(
      "example-analytics-test",
    );
  });

  test("holds exact addresses instead of the whole origin when it has them", () => {
    const { config, service } = addTrackerService(withoutTracker(), {
      ...TRACKER,
      domain: "/api/collect",
      origins: ["https://shop.example"],
      urls: ["https://shop.example/api/collect"],
      cookies: [],
      storageKeys: [],
    });
    const rules = [
      { pattern: "https://shop.example/api/collect" },
      { pattern: "https://shop.example/api/collect?*" },
    ];
    expect(service.id).toBe("api-collect");
    expect(service.block.network).toEqual(rules);
    expect(service.block.resources).toEqual(rules);
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("for a check's tracker of a public library CDN's file, holds its exact addresses, is named by its package for visitors, and is found again", () => {
    // As a verification reports it (`trackersOf`): the dashboard's „Als
    // Dienst hinzufügen“, the MCP tool and the CLI hand it here as it is.
    const file =
      "https://cdn.jsdelivr.net/npm/@growthbook/growthbook/dist/bundles/auto.min.js";
    const tracker: UnknownTracker = {
      ...TRACKER,
      id: "tracker:cdn.jsdelivr.net/npm/@growthbook/growthbook",
      domain: "jsdelivr.net",
      name: "@growthbook/growthbook",
      origins: ["https://cdn.jsdelivr.net"],
      urls: [file],
    };
    const { config, service } = addTrackerService(withoutTracker(), tracker);
    const rules = [{ pattern: file }, { pattern: `${file}?*` }];
    expect(service.block.network).toEqual(rules);
    expect(service.block.resources).toEqual(rules);
    expect(service.name).toBe("@growthbook/growthbook");
    expect(service.provider.name).toBe("@growthbook/growthbook");
    expect(service.id).toBe("growthbook-growthbook");
    expect(validateSiteConfig(config).ok).toBe(true);
    expect(findTrackerService(config, tracker)?.id).toBe(service.id);
  });

  test("keeps a long package's or file's id within the limit, also the second one's, and its name within the name limit", () => {
    const long = `a-really-long-tracking-script-file-name-that-goes-on-and-on-${"x".repeat(250)}.min.js`;
    const tracker: UnknownTracker = {
      ...TRACKER,
      id: "tracker:cdn.jsdelivr.net/wp/x.js",
      domain: "jsdelivr.net",
      name: long,
      origins: ["https://cdn.jsdelivr.net"],
      urls: [`https://cdn.jsdelivr.net/wp/${long}`],
    };
    const first = addTrackerService(withoutTracker(), tracker);
    const second = addTrackerService(first.config, {
      ...tracker,
      urls: [`https://cdn.jsdelivr.net/wp/other/${long}`],
    });
    for (const { service } of [first, second]) {
      expect(service.id.length).toBeLessThanOrEqual(CONFIG_LIMITS.id);
      expect(service.name.length).toBeLessThanOrEqual(CONFIG_LIMITS.name);
      expect(service.provider.name.length).toBeLessThanOrEqual(
        CONFIG_LIMITS.name,
      );
    }
    expect(second.service.id).toBe(`${first.service.id}-2`);
    expect(validateSiteConfig(second.config).ok).toBe(true);
  });

  test("gives a name without an ASCII letter or digit an id from its domain, also the second one's", () => {
    const tracker: UnknownTracker = {
      ...TRACKER,
      id: "tracker:cdn.jsdelivr.net/wp/трекер",
      domain: "jsdelivr.net",
      name: "трекер",
      origins: ["https://cdn.jsdelivr.net"],
      urls: ["https://cdn.jsdelivr.net/wp/трекер"],
    };
    const first = addTrackerService(withoutTracker(), tracker);
    const second = addTrackerService(first.config, {
      ...tracker,
      urls: ["https://cdn.jsdelivr.net/wp/other/трекер"],
    });
    expect(first.service.id).toBe("jsdelivr-net");
    expect(second.service.id).toBe("jsdelivr-net-2");
    expect(second.service.name).toBe("трекер");
    const valid = validateSiteConfig(second.config);
    expect(valid.ok ? [] : valid.errors).toEqual([]);
  });

  test("holds whole directories and exact addresses instead of the whole origin", () => {
    const { config, service } = addTrackerService(withoutTracker(), {
      ...TRACKER,
      domain: "platform.test",
      origins: ["https://cdn.platform.test"],
      prefixes: ["https://cdn.platform.test/extensions/*"],
      urls: ["https://cdn.platform.test/loose.js"],
      cookies: [],
      storageKeys: [],
    });
    const rules = [
      { pattern: "https://cdn.platform.test/extensions/*" },
      { pattern: "https://cdn.platform.test/loose.js" },
      { pattern: "https://cdn.platform.test/loose.js?*" },
    ];
    expect(service.block.network).toEqual(rules);
    expect(service.block.resources).toEqual(rules);
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("stays within the configuration's limits for a tracker of many origins", () => {
    const origins = Array.from(
      { length: 50 },
      (_, index) => `https://${"a".repeat(200)}${index}.example-analytics.test`,
    );
    const { config } = addTrackerService(withoutTracker(), {
      ...TRACKER,
      origins,
    });
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("covers storage keys of the site itself", () => {
    const { config, service } = addTrackerService(withoutTracker(), {
      ...TRACKER,
      id: "tracker:first-party",
      domain: null,
      origins: [],
      cookies: [],
      storageKeys: ["fp_tracking_id"],
    });
    expect(service.id).toBe("first-party-tracker");
    expect(service.block.storageKeys).toEqual([{ pattern: "fp_tracking_id" }]);
    expect(service.block.network).toEqual([]);
    expect(validateSiteConfig(config).ok).toBe(true);
  });
});

describe("the service that already blocks a tracker", () => {
  const CDN = "https://cdn.platform.test";
  const onShared: UnknownTracker = {
    ...TRACKER,
    id: "tracker:platform.test",
    domain: "platform.test",
    origins: [CDN, "https://checkout.platform.test"],
    cookies: [],
  };
  // Held as the owner's setup holds it: by path on the shared host, the other
  // origin whole.
  const byPath = addTrackerService(withoutTracker(), {
    ...onShared,
    prefixes: [`${CDN}/extensions/*`, "https://checkout.platform.test/*"],
    urls: [`${CDN}/loose.js`],
  });

  // What the latest scan's item holds the shared host by: the apps' folder
  // and a file at its root.
  const item = sharedHostPatternsOf({
    sharedHosts: ["cdn.platform.test"],
    sharedHostPatterns: {
      "cdn.platform.test": [
        `${CDN}/extensions/*`,
        `${CDN}/loose.js`,
        `${CDN}/loose.js?*`,
      ],
    },
  });

  test("is one that holds a shared host's origin by every pattern of the scan's item there, and the others whole", () => {
    expect(findTrackerService(byPath.config, onShared, item)?.id).toBe(
      byPath.service.id,
    );
    // By an exact address alone, where the item holds only that.
    const byAddress = addTrackerService(withoutTracker(), {
      ...onShared,
      prefixes: ["https://checkout.platform.test/*"],
      urls: [`${CDN}/loose.js`],
    });
    expect(
      findTrackerService(
        byAddress.config,
        onShared,
        sharedHostPatternsOf({
          sharedHosts: ["cdn.platform.test"],
          sharedHostPatterns: {
            "cdn.platform.test": [`${CDN}/loose.js`, `${CDN}/loose.js?*`],
          },
        }),
      )?.id,
    ).toBe(byAddress.service.id);
  });

  test("is none where a service holds one of the item's files there but not a path it saw since", () => {
    // An app's file held before; the item now also holds the apps' folder.
    const oneFile = addTrackerService(withoutTracker(), {
      ...onShared,
      prefixes: ["https://checkout.platform.test/*"],
      urls: [`${CDN}/loose.js`],
    });
    expect(findTrackerService(oneFile.config, onShared, item)).toBeUndefined();
    // A folder of its own there is not the item's either.
    const otherFolder = addTrackerService(withoutTracker(), {
      ...onShared,
      prefixes: [`${CDN}/other-app/*`, "https://checkout.platform.test/*"],
    });
    expect(
      findTrackerService(otherFolder.config, onShared, item),
    ).toBeUndefined();
  });

  test("is none where two services each hold one of the item's addresses", () => {
    const tracker = { ...onShared, origins: [CDN] };
    const [a, b] = [`${CDN}/files/a.js`, `${CDN}/files/b.js`] as const;
    const both = sharedHostPatternsOf({
      sharedHosts: ["cdn.platform.test"],
      sharedHostPatterns: {
        "cdn.platform.test": [a, b].flatMap((url) => [url, `${url}?*`]),
      },
    });
    const one = addTrackerService(withoutTracker(), { ...tracker, urls: [a] });
    const two = addTrackerService(one.config, { ...tracker, urls: [b] });
    expect(findTrackerService(two.config, tracker, both)).toBeUndefined();
  });

  test("still needs the whole origin of a host nobody shares, and holds none on a shared host without an item there", () => {
    expect(findTrackerService(byPath.config, onShared)).toBeUndefined();
    const noItem = sharedHostPatternsOf({ sharedHosts: ["cdn.platform.test"] });
    expect(findTrackerService(byPath.config, onShared, noItem)).toBeUndefined();
    const half = addTrackerService(withoutTracker(), {
      ...onShared,
      prefixes: [`${CDN}/extensions/*`],
      urls: [`${CDN}/loose.js`],
    });
    expect(findTrackerService(half.config, onShared, item)).toBeUndefined();
    // Nothing on the shared host: it holds only the rest.
    const rest = addTrackerService(withoutTracker(), {
      ...onShared,
      prefixes: ["https://checkout.platform.test/*"],
    });
    expect(findTrackerService(rest.config, onShared, item)).toBeUndefined();
  });
});
