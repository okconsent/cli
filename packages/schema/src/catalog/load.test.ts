import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { CatalogEntryInput } from "./entry";
import { loadCatalog } from "./load";

const entry = (id: string): CatalogEntryInput => ({
  id,
  name: "Example Service",
  provider: {
    name: "Example GmbH",
    address: "Musterstraße 1, 10115 Berlin",
    country: "DE",
    privacyPolicyUrl: "https://example.com/privacy",
  },
  category: "analytics",
  legalBasisHint: "consent",
  detect: { hosts: ["*.example.com"] },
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
  facts: { profiling: "no", outsideEea: "unknown" },
  sources: ["https://example.com/docs"],
  reviewedAt: "2026-10-21",
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

/** A directory with the given files, by path relative to it. */
function catalogWith(files: Record<string, unknown>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), JSON.stringify(content));
  }
  return dir;
}

describe("loadCatalog", () => {
  test("reads every entry directly in the directory, sorted by id, not drafts or fixtures", () => {
    const dir = catalogWith({
      "b-service.json": entry("b-service"),
      "a-service.json": entry("a-service"),
      "drafts/c-service.json": entry("c-service"),
      "fixtures/a-service.json": {},
      "notes.txt": "not an entry",
    });
    expect(loadCatalog(dir).map((loaded) => loaded.id)).toEqual([
      "a-service",
      "b-service",
    ]);
  });

  test("names the file that is invalid", () => {
    const dir = catalogWith({ "broken.json": { id: "broken" } });
    expect(() => loadCatalog(dir)).toThrow(
      /Invalid catalog entry broken\.json/,
    );
  });

  test("refuses an entry proposed with one the catalog does not have", () => {
    const unknown = catalogWith({
      "a-service.json": { ...entry("a-service"), proposeWith: ["b-service"] },
    });
    expect(() => loadCatalog(unknown)).toThrow(
      'Catalog entry a-service is proposed with "b-service", which is no entry',
    );
    const known = catalogWith({
      "a-service.json": { ...entry("a-service"), proposeWith: ["b-service"] },
      "b-service.json": entry("b-service"),
    });
    expect(loadCatalog(known).map((loaded) => loaded.id)).toEqual([
      "a-service",
      "b-service",
    ]);
  });

  test("refuses a second entry handed to the same purpose of the same platform", () => {
    const part = (id: string, type: "shopify" | "wix", purpose: string) => ({
      ...entry(id),
      detect: { cookies: [`_${id}`] },
      consentInterface: { type, purpose },
    });
    const twice = catalogWith({
      "a-analytics.json": part("a-analytics", "shopify", "analytics"),
      "b-analytics.json": part("b-analytics", "shopify", "analytics"),
    });
    expect(() => loadCatalog(twice)).toThrow(
      'Catalog entry b-analytics is handed to shopify\'s purpose "analytics", as a-analytics is: one entry per platform and purpose',
    );
    const apart = catalogWith({
      "a-analytics.json": part("a-analytics", "shopify", "analytics"),
      "a-marketing.json": part("a-marketing", "shopify", "marketing"),
      "b-analytics.json": part("b-analytics", "wix", "analytics"),
    });
    expect(loadCatalog(apart)).toHaveLength(3);
  });

  test("takes a root address beside a recognised family only from a part of a family that holds exactly that address", () => {
    const ROOT = "https://log.platform.test/";
    // A part held by its addresses, recognised beside its platform: its
    // platform's logger sends to the root of the logger's host.
    const part = (id: string, held: string[] = [ROOT, `${ROOT}?*`]) => ({
      ...entry(id),
      detect: {},
      corroborated: { scriptUrls: [ROOT, `${ROOT}?*`] },
      block: { network: held.map((pattern) => ({ pattern })) },
    });
    const platform = {
      ...entry("platform"),
      category: "necessary",
      legalBasisHint: "necessary",
      detect: { cookies: ["_platform_session"] },
      implies: ["platform-monitoring"],
    };
    const family = catalogWith({
      "platform.json": platform,
      "platform-monitoring.json": part("platform-monitoring"),
    });
    expect(loadCatalog(family).map((loaded) => loaded.id)).toEqual([
      "platform",
      "platform-monitoring",
    ]);

    // Outside a family a root names no file: a self-hosted service's rules
    // name its default file names.
    const alone = catalogWith({
      "monitoring.json": {
        ...part("monitoring"),
        detect: { globals: ["monitoring"] },
      },
    });
    expect(() => loadCatalog(alone)).toThrow(
      `Catalog entry monitoring names the root address ${ROOT} in corroborated.scriptUrls: only a part of a hosted platform's family may, as a root names no file`,
    );

    // A part that does not hold exactly that address.
    const unheld = catalogWith({
      "platform.json": platform,
      "platform-monitoring.json": part("platform-monitoring", [`${ROOT}*`]),
    });
    expect(() => loadCatalog(unheld)).toThrow(
      `Catalog entry platform-monitoring names the root address ${ROOT} in corroborated.scriptUrls without holding exactly that address in block.resources or block.network`,
    );
  });

  test("refuses a file whose name is not its entry's id", () => {
    const dir = catalogWith({ "other.json": entry("a-service") });
    expect(() => loadCatalog(dir)).toThrow(
      'Catalog entry other.json has id "a-service"',
    );
  });
});
