import { describe, expect, test } from "vitest";
import { configServiceOf } from "./config-service";
import { type CatalogEntryInput, validateCatalogEntry } from "./entry";

const text = (language: string) => ({
  purpose: `Purpose ${language}`,
  dataProcessed: `Data ${language}`,
  retention: "unknown",
  thirdCountryTransfer: "unknown",
});

/** A catalog entry with every field a configured service can take. */
function catalogEntry(fields: Partial<CatalogEntryInput> = {}) {
  const result = validateCatalogEntry({
    id: "example-analytics",
    name: "Example Analytics",
    provider: {
      name: "Example GmbH",
      address: "Musterstraße 1, 10115 Berlin",
      country: "DE",
      privacyPolicyUrl: "https://example.com/privacy",
    },
    category: "analytics",
    legalBasisHint: "consent",
    detect: { hosts: ["stats.example.com"] },
    block: {
      resources: [{ pattern: "https://stats.example.com/*" }],
      network: [{ pattern: "https://stats.example.com/collect*" }],
      cookies: [{ pattern: "_ex_id" }],
    },
    cleanup: { cookies: ["_ex_id"] },
    consentMode: ["analytics_storage"],
    embed: { iframeUrls: ["https://player.example.com/*"] },
    disclosure: { de: text("de"), en: text("en") },
    facts: { profiling: "yes", outsideEea: "no" },
    sources: ["https://example.com/docs"],
    reviewedAt: "2026-11-19",
    ...fields,
  });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

describe("a catalog entry as a configured service", () => {
  const entry = catalogEntry();
  const service = configServiceOf(entry);

  test("keeps the entry's id", () => {
    expect(service.id).toBe("example-analytics");
  });

  test("keeps of its provider only the name and the privacy link", () => {
    expect(service.provider).toEqual({
      name: "Example GmbH",
      privacyPolicyUrl: "https://example.com/privacy",
    });
  });

  test("keeps its category", () => {
    expect(service.category).toBe("analytics");
  });

  test("needs consent only where the hint is consent", () => {
    expect(service.requiresConsent).toBe(true);
    for (const legalBasisHint of [
      "legitimate-interest",
      "necessary",
    ] as const) {
      expect(
        configServiceOf(catalogEntry({ legalBasisHint })).requiresConsent,
        legalBasisHint,
      ).toBe(false);
    }
  });

  test("keeps its block rules", () => {
    expect(service.block).toEqual(entry.block);
  });

  test("keeps its cleanup rules", () => {
    expect(service.cleanup).toEqual({ cookies: ["_ex_id"], storageKeys: [] });
  });

  test("keeps its Consent Mode signals, and has none where the entry has none", () => {
    expect(service.consentMode).toEqual(["analytics_storage"]);
    const without = catalogEntry();
    delete without.consentMode;
    expect(configServiceOf(without)).not.toHaveProperty("consentMode");
  });

  test("keeps its embed, and has none where the entry has none", () => {
    expect(service.embed).toEqual({
      iframeUrls: ["https://player.example.com/*"],
    });
    const placeholder: CatalogEntryInput["embed"] = {
      kind: "chat",
      iframeUrls: ["https://chat.example.com/frame/*"],
      boxes: ["#example-chat"],
      launcher: true,
      aspectRatio: "4:3",
    };
    expect(configServiceOf(catalogEntry({ embed: placeholder })).embed).toEqual(
      placeholder,
    );
    const without = catalogEntry();
    delete without.embed;
    expect(configServiceOf(without)).not.toHaveProperty("embed");
  });

  test("keeps the platform's consent interface it is handed to, and has none where the entry has none", () => {
    const part = catalogEntry({
      detect: { cookies: ["_platform_analytics"] },
      embed: undefined,
      consentInterface: { type: "wix", purpose: "analytics" },
    });
    expect(configServiceOf(part).consentInterface).toEqual({
      type: "wix",
      purpose: "analytics",
    });
    expect(service).not.toHaveProperty("consentInterface");
  });

  test("takes nothing that is only the catalog's", () => {
    for (const field of [
      "detect",
      "corroborated",
      "implies",
      "legalBasisHint",
      "facts",
      "sources",
      "reviewedAt",
    ]) {
      expect(service, field).not.toHaveProperty(field);
    }
  });
});
