import { describe, expect, test } from "vitest";
import {
  namesOf,
  renamed,
  serviceName,
  storedServiceName,
} from "./service-name";

type Text = { name?: string; purpose: string };
const shopify: {
  id: string;
  name: string;
  disclosure: { de: Text; en: Text };
} = {
  id: "shopify-analytics",
  name: "Shopify Analytics",
  disclosure: {
    de: { name: "Shopify Statistik", purpose: "Statistik" },
    en: { purpose: "Statistics" },
  },
};

describe("serviceName", () => {
  test("takes the language's name where the disclosure has one", () => {
    expect(serviceName(shopify, "de")).toBe("Shopify Statistik");
  });

  test("falls back to the name in a language without one, and without a disclosure", () => {
    expect(serviceName(shopify, "en")).toBe("Shopify Analytics");
    expect(serviceName({ name: "Matomo" }, "de")).toBe("Matomo");
  });
});

describe("namesOf", () => {
  test("keeps only the names, in the languages that have one", () => {
    expect(namesOf(shopify)).toEqual({
      name: "Shopify Analytics",
      disclosure: { de: { name: "Shopify Statistik" } },
    });
  });

  test("has no disclosure when no language names the service", () => {
    expect(namesOf({ name: "Matomo", disclosure: { de: {} } })).toEqual({
      name: "Matomo",
    });
  });
});

describe("storedServiceName", () => {
  test("reads stored names in the language, and an older row's plain name", () => {
    const stored = JSON.parse(JSON.stringify(namesOf(shopify)));
    expect(storedServiceName(stored, "de")).toBe("Shopify Statistik");
    expect(storedServiceName(stored, "en")).toBe("Shopify Analytics");
    expect(storedServiceName("Shopify Analytics", "de")).toBe(
      "Shopify Analytics",
    );
  });

  test("is null where nothing names a service", () => {
    expect(storedServiceName({ id: "x" }, "de")).toBeNull();
    expect(storedServiceName(null, "de")).toBeNull();
  });
});

describe("renamed", () => {
  test("the owner's name applies in every language and the rest stays", () => {
    const service = renamed(shopify, "Shop-Statistik");
    expect(service).toEqual({
      id: "shopify-analytics",
      name: "Shop-Statistik",
      disclosure: {
        de: { purpose: "Statistik" },
        en: { purpose: "Statistics" },
      },
    });
    expect(serviceName(service, "de")).toBe("Shop-Statistik");
    expect(serviceName(service, "en")).toBe("Shop-Statistik");
  });

  test("leaves the service it is given unchanged", () => {
    renamed(shopify, "Shop-Statistik");
    expect(shopify.disclosure.de.name).toBe("Shopify Statistik");
  });
});
