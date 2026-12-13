import { describe, expect, test } from "vitest";
import { type CatalogEntryInput, validateCatalogEntry } from "./entry";
import {
  asSelfHosted,
  entryForService,
  entryWithoutScan,
  onOwnServer,
} from "./self-hosted";

const text = (purpose: string) => ({
  purpose,
  dataProcessed: "Page views",
  retention: "unknown",
  thirdCountryTransfer: "unknown",
});

const VARIANT = {
  provider: {
    name: "Placeholder: operator of the self-hosted Example instance (the website operator)",
    address: "Placeholder: address of the operator",
    country: "unknown",
    privacyPolicyUrl: "https://example.com/placeholder-operator-privacy",
  },
  disclosure: { de: text("Selbst betrieben"), en: text("Run by the operator") },
  facts: { profiling: "no", outsideEea: "unknown" },
} as const;

function entry(variant: boolean) {
  const input: CatalogEntryInput = {
    id: "example-analytics",
    name: "Example Analytics",
    provider: {
      name: "Example Cloud OÜ",
      address: "Example Street 1, Tallinn",
      country: "EE",
      privacyPolicyUrl: "https://example.test/privacy",
    },
    category: "analytics",
    legalBasisHint: "legitimate-interest",
    detect: { globals: ["example"] },
    block: { network: [{ pattern: "*/api/event", action: "drop" }] },
    disclosure: { de: text("In der Cloud"), en: text("In the cloud") },
    facts: { profiling: "no", outsideEea: "no" },
    sources: ["https://example.test/docs"],
    reviewedAt: "2026-11-20",
    ...(variant && { selfHosted: structuredClone(VARIANT) }),
  };
  const result = validateCatalogEntry(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

describe("asSelfHosted", () => {
  test("takes the variant's provider, texts and facts, and keeps the rest of the entry", () => {
    const own = entry(true);
    const variant = asSelfHosted(own);
    expect(variant.provider).toEqual(VARIANT.provider);
    expect(variant.disclosure).toEqual(VARIANT.disclosure);
    expect(variant.facts).toEqual(VARIANT.facts);
    // Recognition, holding and the legal-basis hint stay the entry's.
    expect(variant.legalBasisHint).toBe(own.legalBasisHint);
    expect(variant.detect).toEqual(own.detect);
    expect(variant.block).toEqual(own.block);
    expect(variant.cleanup).toEqual(own.cleanup);
  });

  test("is the entry itself where it has no variant", () => {
    const own = entry(false);
    expect(asSelfHosted(own)).toBe(own);
  });

  test("takes nothing else of the variant: the vendor's hosted service's name and the proposal's default are no fields of the entry", () => {
    const own = entry(true);
    if (own.selfHosted) {
      own.selfHosted.hostedServiceName = "Example Cloud";
      own.selfHosted.byDefault = true;
    }
    const variant = asSelfHosted(own);
    expect(variant).not.toHaveProperty("hostedServiceName");
    expect(variant).not.toHaveProperty("byDefault");
  });
});

describe("entryWithoutScan", () => {
  test("an entry whose variant is the default enters as its variant, naming the operator's placeholder", () => {
    const own = entry(true);
    if (own.selfHosted) own.selfHosted.byDefault = true;
    const entered = entryWithoutScan(own);
    expect(entered.provider).toEqual(VARIANT.provider);
    expect(entered.disclosure).toEqual(VARIANT.disclosure);
    expect(entered.facts).toEqual(VARIANT.facts);
  });

  test("an entry whose variant is not the default enters as itself (Plausible)", () => {
    const own = entry(true);
    expect(entryWithoutScan(own)).toBe(own);
  });

  test("an entry without a variant enters as itself", () => {
    const own = entry(false);
    expect(entryWithoutScan(own)).toBe(own);
  });
});

describe("entryForService", () => {
  const configured = (name: string) => ({ provider: { name } });

  test("a service that names the entry's own provider is the entry", () => {
    const own = entry(true);
    expect(entryForService(own, configured("Example Cloud OÜ"))).toBe(own);
  });

  test.each([
    ["in another case", "example cloud oü"],
    ["with spaces around it", "  Example Cloud OÜ \n"],
    ["with a decomposed umlaut", "Example Cloud OÜ"],
    ["without its umlaut", "Example Cloud OU"],
    ["without its umlaut, in capitals", "EXAMPLE CLOUD OU"],
  ])(
    "a service that names the entry's own provider %s is the entry",
    (_, name) => {
      const own = entry(true);
      expect(entryForService(own, configured(name))).toBe(own);
    },
  );

  test("an entry whose own provider is written decomposed still knows it", () => {
    const own = entry(true);
    own.provider.name = "Example Cloud OÜ";
    expect(entryForService(own, configured("Example Cloud OÜ"))).toBe(own);
  });

  test("a service that names another company is the self-hosted variant", () => {
    expect(
      entryForService(entry(true), configured("Example Cloud GmbH")).provider,
    ).toEqual(VARIANT.provider);
  });

  test("a service with the variant's placeholder is the self-hosted variant", () => {
    expect(
      entryForService(entry(true), configured(VARIANT.provider.name)).provider,
    ).toEqual(VARIANT.provider);
  });

  test("a service whose owner named the operator stays the self-hosted variant", () => {
    expect(
      entryForService(entry(true), configured("Example Shop GmbH")).facts,
    ).toEqual(VARIANT.facts);
  });

  test("an entry without a variant is the entry, whatever the service names", () => {
    const own = entry(false);
    expect(entryForService(own, configured("Example Shop GmbH"))).toBe(own);
  });
});

describe("onOwnServer", () => {
  const configured = (name: string) => ({ provider: { name } });
  const OPERATOR =
    "Placeholder: operator of the self-hosted Umami instance (the website operator)";
  const umami = { provider: { name: OPERATOR } };

  test("Umami always does: its entry only ever runs on the operator's server", () => {
    expect(onOwnServer(umami, configured(OPERATOR))).toBe(true);
    expect(onOwnServer(umami, configured("Example Shop GmbH"))).toBe(true);
  });

  test("a service of an entry with a variant does while it names the placeholder or the operator", () => {
    expect(onOwnServer(entry(true), configured(VARIANT.provider.name))).toBe(
      true,
    );
    expect(onOwnServer(entry(true), configured("Example Shop GmbH"))).toBe(
      true,
    );
  });

  test("the vendor's hosted service does not, nor a vendor without a variant", () => {
    const vendor = entry(true).provider.name;
    expect(onOwnServer(entry(true), configured(vendor))).toBe(false);
    expect(onOwnServer(entry(false), configured("Example Shop GmbH"))).toBe(
      false,
    );
  });
});
