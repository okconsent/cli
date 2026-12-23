import { describe, expect, test } from "vitest";
import { resolveCatalogDisclosureWithSources } from "./catalog-disclosure";
import type { ConfigService } from "./types";

const text = (name?: string) => ({
  ...(name !== undefined && { name }),
  purpose: "Zweck",
  dataProcessed: "Daten",
  retention: "unknown",
  thirdCountryTransfer: "unknown",
});

describe("resolveCatalogDisclosureWithSources", () => {
  test("replaces a former localized catalog label with the current one", () => {
    const stored = {
      de: text("Shopify Statistik"),
      en: text(),
    };
    const { disclosure: resolved } = resolveCatalogDisclosureWithSources(
      stored,
      {
        disclosure: {
          de: text("Shopify Einstellungen"),
          en: text(),
        },
        formerDisclosure: { de: { name: ["Shopify Statistik"] } },
      },
    );
    expect(resolved.de?.name).toBe("Shopify Einstellungen");
  });

  test("removes a former localized label when the catalog falls back to the main name", () => {
    const stored = {
      de: text("Shopify Statistik"),
      en: text(),
    };
    const { disclosure: resolved } = resolveCatalogDisclosureWithSources(
      stored,
      {
        disclosure: { de: text(), en: text() },
        formerDisclosure: { de: { name: ["Shopify Statistik"] } },
      },
    );
    expect(resolved.de).not.toHaveProperty("name");
    const service = {
      name: "Shopify Analytics",
      disclosure: resolved,
    } as Pick<ConfigService, "name" | "disclosure">;
    expect(service.disclosure.de?.name).toBeUndefined();
  });

  test("delivers the current text for a stored former text marked as meaning the same, as for any former text", () => {
    const { disclosure: resolved, sources } =
      resolveCatalogDisclosureWithSources(
        { de: { ...text(), purpose: "Früherer Zweck" }, en: text() },
        {
          disclosure: { de: text(), en: text() },
          formerDisclosure: {
            de: { purpose: [{ text: "Früherer Zweck", sameMeaning: true }] },
          },
        },
      );
    expect(resolved.de?.purpose).toBe("Zweck");
    expect(sources.de?.purpose).toBe("catalog");
  });

  test("keeps a renamed label that matches no catalog text", () => {
    const stored = {
      de: text("Unser Shop"),
      en: text(),
    };
    const { disclosure: resolved } = resolveCatalogDisclosureWithSources(
      stored,
      {
        disclosure: {
          de: text("Shopify Einstellungen"),
          en: text(),
        },
        formerDisclosure: { de: { name: ["Shopify Statistik"] } },
      },
    );
    expect(resolved.de?.name).toBe("Unser Shop");
  });

  test("types a resolved localized name as optional, since the catalog may remove it", () => {
    const required = (name: string) => ({
      name,
      purpose: "Zweck",
      dataProcessed: "Daten",
      retention: "unknown",
      thirdCountryTransfer: "unknown",
    });
    const stored = {
      de: required("Shopify Statistik"),
      en: required("Shopify Insights"),
    };
    const { disclosure: resolved } = resolveCatalogDisclosureWithSources(
      stored,
      {
        disclosure: { de: text(), en: text() },
        formerDisclosure: {
          de: { name: ["Shopify Statistik"] },
          en: { name: ["Shopify Insights"] },
        },
      },
    );
    // @ts-expect-error the resolver removed the localized name, so its type must allow absence
    const name: string = resolved.de.name;
    expect(name).toBeUndefined();
    const optional: string | undefined = resolved.de.name;
    expect(optional).toBeUndefined();
  });
});
