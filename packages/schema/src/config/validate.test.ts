import { describe, expect, test } from "vitest";
import { DEFAULT_THEME } from "./default-theme";
import { SCHEMA_VERSION } from "./schema";
import type { SiteConfigInput } from "./types";
import { validateSiteConfig } from "./validate";

const disclosureText = () => ({
  purpose: "Purpose",
  dataProcessed: "Data",
  retention: "unknown",
  thirdCountryTransfer: "unknown",
});

const languageTexts = (suffix: string) => ({
  title: `Title ${suffix}`,
  description: "Description",
  acceptAll: "Accept all",
  rejectAll: "Reject all",
  settings: "Settings",
  save: "Save",
  close: "Close",
  categories: {
    necessary: { label: "Necessary", description: "Always on" },
    analytics: { label: "Analytics", description: "Statistics" },
  },
  privacyPolicyUrl: "https://example.com/privacy",
  imprintUrl: "https://example.com/imprint",
});

function validConfig(): SiteConfigInput {
  return {
    schemaVersion: 1,
    siteId: "site-1",
    revision: 1,
    languages: ["de", "en"],
    defaultLanguage: "de",
    categories: ["analytics"],
    services: [
      {
        id: "example-service",
        name: "Example Service",
        provider: {
          name: "Example GmbH",
          privacyPolicyUrl: "https://example.com/privacy",
        },
        category: "analytics",
        requiresConsent: true,
        disclosure: { de: disclosureText(), en: disclosureText() },
      },
    ],
    texts: { de: languageTexts("de"), en: languageTexts("en") },
  };
}

function errorsFor(input: unknown) {
  const result = validateSiteConfig(input);
  if (result.ok) throw new Error("expected validation to fail");
  return result.errors;
}

// biome-ignore lint/suspicious/noExplicitAny: tests edit arbitrary paths of the input
type Draft = Record<string, any>;

function mutate(change: (config: Draft) => void) {
  const config = validConfig() as Draft;
  change(config);
  return config;
}

describe("validateSiteConfig", () => {
  test("accepts a minimal configuration and applies defaults", () => {
    const result = validateSiteConfig(validConfig());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { value } = result;
    expect(value.schemaVersion).toBe(SCHEMA_VERSION);
    expect(value.ui.layout).toBe("box");
    expect(value.ui.firstLayer).toEqual({
      showReject: true,
      equalWeight: true,
      equalSaveWeight: true,
    });
    expect(value.ui.floatingButton).toBe(true);
    expect(value.ui.theme).toEqual(DEFAULT_THEME);
    expect(value.storage).toEqual({
      cookieName: "okc_consent",
      lifetimeDays: 365,
    });
    expect(value.records).toEqual({ enabled: false });
    expect(value.services[0]?.block.action).toBe("queue");
    expect(value.services[0]?.cleanup).toEqual({
      cookies: [],
      storageKeys: [],
    });
  });

  test("accepts purposeOwner on a disclosure text, and refuses any other owner marker", () => {
    const result = validateSiteConfig(
      mutate((config) => {
        config.services[0].disclosure.de = {
          ...disclosureText(),
          purposeOwner: true,
        };
      }),
    );
    expect(result.ok).toBe(true);
    for (const marker of [
      "dataProcessedOwner",
      "retentionOwner",
      "thirdCountryTransferOwner",
    ]) {
      expect(
        errorsFor(
          mutate((config) => {
            config.services[0].disclosure.de = {
              ...disclosureText(),
              [marker]: true,
            };
          }),
        ).map((e) => e.path),
        marker,
      ).toEqual(["services[0].disclosure.de"]);
    }
  });

  test("keeps equalSaveWeight off, with the other defaults in place", () => {
    const result = validateSiteConfig(
      mutate((config) => {
        config.ui = { firstLayer: { equalSaveWeight: false } };
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ui.firstLayer).toEqual({
      showReject: true,
      equalWeight: true,
      equalSaveWeight: false,
    });
  });

  test("keeps a resource rule's requiresAttribute", () => {
    const result = validateSiteConfig(
      mutate((config) => {
        config.services[0].block = {
          resources: [
            { pattern: "*/script.js", requiresAttribute: "data-website-id" },
          ],
        };
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.services[0]?.block.resources).toEqual([
      { pattern: "*/script.js", requiresAttribute: "data-website-id" },
    ]);
  });

  test("the owner's theme values win over every default, and the values left out keep it", () => {
    const own = {
      primaryColor: "#ffe600",
      backgroundColor: "#101010",
      textColor: "#f5f5f5",
      fontFamily: "Georgia, serif",
      borderRadius: "0",
    };
    const full = validateSiteConfig(
      mutate((config) => {
        config.ui = { theme: own };
      }),
    );
    if (!full.ok) throw new Error("expected validation to pass");
    expect(full.value.ui.theme).toEqual(own);

    const partial = validateSiteConfig(
      mutate((config) => {
        config.ui = { theme: { primaryColor: "#ffe600" } };
      }),
    );
    if (!partial.ok) throw new Error("expected validation to pass");
    expect(partial.value.ui.theme).toEqual({
      ...DEFAULT_THEME,
      primaryColor: "#ffe600",
    });
  });

  test("dark colors are all three hex colors or none: without them the banner keeps one look", () => {
    const dark = {
      primaryColor: "#f9fafb",
      backgroundColor: "#111827",
      textColor: "#f9fafb",
    };
    const withDark = validateSiteConfig(
      mutate((config) => {
        config.ui = { theme: { dark } };
      }),
    );
    if (!withDark.ok) throw new Error("expected validation to pass");
    expect(withDark.value.ui.theme.dark).toEqual(dark);
    const without = validateSiteConfig(mutate(() => {}));
    if (!without.ok) throw new Error("expected validation to pass");
    expect(without.value.ui.theme.dark).toBeUndefined();
    for (const wrong of [
      { primaryColor: "#f9fafb", backgroundColor: "#111827" },
      { ...dark, textColor: "white" },
      { ...dark, fontFamily: "Georgia" },
    ]) {
      expect(
        validateSiteConfig(
          mutate((config) => {
            config.ui = { theme: { dark: wrong } };
          }),
        ).ok,
        JSON.stringify(wrong),
      ).toBe(false);
    }
  });

  test("the chosen look is one of four, and absent in a configuration from before", () => {
    for (const look of ["site", "light", "dark", "custom"] as const) {
      const result = validateSiteConfig(
        mutate((config) => {
          config.ui = { look };
        }),
      );
      if (!result.ok) throw new Error(`expected ${look} to pass`);
      expect(result.value.ui.look).toBe(look);
    }
    const without = validateSiteConfig(mutate(() => {}));
    if (!without.ok) throw new Error("expected validation to pass");
    expect(without.value.ui.look).toBeUndefined();
    expect(
      validateSiteConfig(
        mutate((config) => {
          config.ui = { look: "brand" };
        }),
      ).ok,
    ).toBe(false);
  });

  test("defaults Consent Mode to off, waiting 500 ms, with everything but functionality and security denied", () => {
    const result = validateSiteConfig(validConfig());
    if (!result.ok) throw new Error("expected validation to pass");
    const { consentMode } = result.value;
    expect(consentMode.enabled).toBe(false);
    expect(consentMode.waitForUpdate).toBe(500);
    expect(consentMode.defaults).toEqual({
      ad_storage: "denied",
      analytics_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      functionality_storage: "granted",
      personalization_storage: "denied",
      security_storage: "granted",
    });
    expect(consentMode.mapping.marketing).toEqual([
      "ad_storage",
      "ad_user_data",
      "ad_personalization",
    ]);
    expect(consentMode.mapping.analytics).toEqual(["analytics_storage"]);
  });

  test("accepts a partial Consent Mode override and keeps the other defaults", () => {
    const config = mutate((c) => {
      c.consentMode = {
        enabled: true,
        defaults: { analytics_storage: "granted" },
      };
    });
    const result = validateSiteConfig(config);
    if (!result.ok) throw new Error("expected validation to pass");
    expect(result.value.consentMode.defaults.analytics_storage).toBe("granted");
    expect(result.value.consentMode.defaults.ad_storage).toBe("denied");
  });

  test("accepts a service with consent mode, embed and one-language configuration", () => {
    const config = mutate((c) => {
      c.languages = ["en"];
      c.defaultLanguage = "en";
      delete c.texts.de;
      c.services[0].disclosure = { en: disclosureText() };
      c.services[0].consentMode = ["analytics_storage"];
      c.services[0].embed = { iframeUrls: ["https://example.com/embed/*"] };
    });
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("accepts a service's placeholder in a box or as a launcher, and an embed with neither and no frames not", () => {
    const withEmbed = (embed: unknown) =>
      validateSiteConfig(
        mutate((c) => {
          c.services[0].embed = embed;
        }),
      );
    expect(withEmbed({ kind: "reviews", boxes: ["#reviews"] }).ok).toBe(true);
    expect(withEmbed({ kind: "chat", launcher: true }).ok).toBe(true);
    expect(withEmbed({ notice: true }).ok).toBe(true);
    const result = withEmbed({ kind: "video" });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([
      "services[0].embed",
    ]);
  });

  test("accepts a stand-by service in a category the site does not use, and none that needs no consent", () => {
    const standby = (requiresConsent: boolean) =>
      mutate((c) => {
        c.services.push({
          id: "youtube",
          name: "YouTube",
          provider: {
            name: "Google Ireland Limited",
            privacyPolicyUrl: "https://policies.google.com/privacy",
          },
          category: "media",
          requiresConsent,
          standby: true,
          disclosure: { de: disclosureText(), en: disclosureText() },
        });
      });
    const result = validateSiteConfig(standby(true));
    expect(result.ok && result.value.services[1]?.standby).toBe(true);
    expect(errorsFor(standby(false)).map((e) => e.path)).toEqual([
      "services[1].requiresConsent",
    ]);
  });

  test("accepts a service handed to its platform's consent interface, and no unknown platform", () => {
    const handed = mutate((c) => {
      c.services[0].consentInterface = {
        type: "shopify",
        purpose: "analytics",
      };
    });
    const result = validateSiteConfig(handed);
    expect(result.ok && result.value.services[0]?.consentInterface).toEqual({
      type: "shopify",
      purpose: "analytics",
    });
    const unknown = mutate((c) => {
      c.services[0].consentInterface = { type: "jimdo", purpose: "analytics" };
    });
    expect(errorsFor(unknown).map((e) => e.path)).toEqual([
      "services[0].consentInterface.type",
    ]);
  });

  test("refuses a second service handed to the same purpose of the same platform, at the second", () => {
    const handed = (
      ...interfaces: { type: string; purpose: string }[]
    ): Draft =>
      mutate((c) => {
        const [first] = c.services;
        c.services = interfaces.map((consentInterface, index) => ({
          ...first,
          id: `platform-part-${index}`,
          consentInterface,
        }));
      });
    const twice = handed(
      { type: "shopify", purpose: "analytics" },
      { type: "shopify", purpose: "marketing" },
      { type: "shopify", purpose: "analytics" },
    );
    expect(errorsFor(twice)).toEqual([
      {
        path: "services[2].consentInterface",
        message: expect.any(String),
      },
    ]);
    // Another purpose, or the same purpose of another platform, is another place.
    expect(
      validateSiteConfig(
        handed(
          { type: "shopify", purpose: "analytics" },
          { type: "shopify", purpose: "marketing" },
          { type: "wix", purpose: "analytics" },
        ),
      ).ok,
    ).toBe(true);
  });

  test("refuses a service handed to its platform's consent interface that needs no consent", () => {
    const noConsent = mutate((c) => {
      c.services[0].consentInterface = { type: "wix", purpose: "analytics" };
      c.services[0].requiresConsent = false;
    });
    expect(errorsFor(noConsent)).toEqual([
      {
        path: "services[0].requiresConsent",
        message: expect.any(String),
      },
    ]);
    // Without the interface it may need none.
    const plain = mutate((c) => {
      c.services[0].requiresConsent = false;
    });
    expect(validateSiteConfig(plain).ok).toBe(true);
  });

  test("refuses a service that needs consent in necessary, and accepts one that needs none there", () => {
    const necessary = (requiresConsent: boolean) =>
      mutate((c) => {
        c.services[0].category = "necessary";
        c.services[0].requiresConsent = requiresConsent;
      });
    expect(errorsFor(necessary(true))).toEqual([
      {
        path: "services[0].category",
        message: expect.any(String),
      },
    ]);
    expect(validateSiteConfig(necessary(false)).ok).toBe(true);
  });

  test("accepts a site without services or used categories", () => {
    const config = mutate((c) => {
      c.categories = [];
      c.services = [];
      delete c.texts.de.categories.analytics;
      delete c.texts.en.categories.analytics;
    });
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("rejects non-objects with a root error", () => {
    expect(errorsFor(null)[0]?.path).toBe("");
  });

  test("rejects another schema version", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.schemaVersion = 2;
      }),
    );
    expect(errors.map((e) => e.path)).toEqual(["schemaVersion"]);
  });

  test("rejects a revision below 1 or a fraction", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.revision = 0;
        }),
      )[0]?.path,
    ).toBe("revision");
    expect(
      errorsFor(
        mutate((c) => {
          c.revision = 1.5;
        }),
      )[0]?.path,
    ).toBe("revision");
  });

  test("accepts the highest revision and rejects one more, so the platform can always add one", () => {
    expect(
      validateSiteConfig(
        mutate((c) => {
          c.revision = 2_147_483_646;
        }),
      ).ok,
    ).toBe(true);
    expect(
      errorsFor(
        mutate((c) => {
          c.revision = 2_147_483_647;
        }),
      )[0]?.path,
    ).toBe("revision");
  });

  test("rejects unknown fields at every level", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.extra = 1;
        }),
      )[0]?.path,
    ).toBe("");
    expect(
      errorsFor(
        mutate((c) => {
          c.services[0].provider.address = "x";
        }),
      )[0]?.path,
    ).toBe("services[0].provider");
    expect(
      errorsFor(
        mutate((c) => {
          c.ui = { firstLayer: { hide: true } };
        }),
      )[0]?.path,
    ).toBe("ui.firstLayer");
  });

  test("rejects empty, unknown or duplicate languages", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.languages = [];
        }),
      )[0]?.path,
    ).toBe("languages");
    expect(
      errorsFor(
        mutate((c) => {
          c.languages = ["fr"];
        }),
      )[0]?.path,
    ).toBe("languages[0]");
    expect(
      errorsFor(
        mutate((c) => {
          c.languages = ["de", "de"];
        }),
      )[0]?.path,
    ).toBe("languages");
  });

  test("rejects a default language outside the configured languages", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.languages = ["en"];
        c.defaultLanguage = "de";
        delete c.texts.de;
        c.services[0].disclosure = { en: disclosureText() };
      }),
    );
    expect(errors).toEqual([
      {
        path: "defaultLanguage",
        message: expect.any(String),
      },
    ]);
  });

  test("rejects `necessary` in categories because it is implicit", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.categories = ["necessary"];
        }),
      )[0]?.path,
    ).toBe("categories[0]");
  });

  test("rejects a service whose category is not used", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.services[0].category = "marketing";
      }),
    );
    expect(errors).toEqual([
      {
        path: "services[0].category",
        message: expect.any(String),
      },
    ]);
  });

  test("accepts a necessary service without listing the category", () => {
    const config = mutate((c) => {
      c.services[0].category = "necessary";
      c.services[0].requiresConsent = false;
    });
    expect(validateSiteConfig(config).ok).toBe(true);
  });

  test("rejects duplicate service ids", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.services.push(structuredClone(c.services[0]));
      }),
    );
    expect(errors.map((e) => e.path)).toEqual(["services[1].id"]);
  });

  test("requires texts for every language", () => {
    const errors = errorsFor(
      mutate((c) => {
        delete c.texts.en;
      }),
    );
    expect(errors.map((e) => e.path)).toEqual(["texts.en"]);
  });

  test("requires labels for necessary and every used category", () => {
    const errors = errorsFor(
      mutate((c) => {
        delete c.texts.de.categories.analytics;
        delete c.texts.en.categories.necessary;
        c.categories = ["analytics", "media"];
      }),
    );
    expect(errors.map((e) => e.path).sort()).toEqual([
      "texts.de.categories.analytics",
      "texts.de.categories.media",
      "texts.en.categories.media",
      "texts.en.categories.necessary",
    ]);
  });

  test("requires a service disclosure for every language", () => {
    const errors = errorsFor(
      mutate((c) => {
        delete c.services[0].disclosure.en;
      }),
    );
    expect(errors.map((e) => e.path)).toEqual(["services[0].disclosure.en"]);
  });

  test("reads a service without facts as unknown and refuses a value that is not yes, no or unknown", () => {
    const result = validateSiteConfig(validConfig());
    if (!result.ok) throw new Error("expected a valid configuration");
    expect(result.value.services[0]?.facts).toEqual({
      profiling: "unknown",
      outsideEea: "unknown",
    });

    const errors = errorsFor(
      mutate((c) => {
        c.services[0].facts = { profiling: "sometimes", outsideEea: "no" };
      }),
    );
    expect(errors.map((e) => e.path)).toEqual(["services[0].facts.profiling"]);
  });

  test("accepts whether a service passes data to further advertising partners, leaves it out when absent, and refuses another value", () => {
    for (const value of ["yes", "no", "unknown"] as const) {
      const result = validateSiteConfig(
        mutate((c) => {
          c.services[0].facts = {
            profiling: "unknown",
            outsideEea: "no",
            furtherPartners: value,
          };
        }),
      );
      expect(result.ok && result.value.services[0]?.facts.furtherPartners).toBe(
        value,
      );
    }
    const errors = errorsFor(
      mutate((c) => {
        c.services[0].facts = {
          profiling: "unknown",
          outsideEea: "no",
          furtherPartners: "sometimes",
        };
      }),
    );
    expect(errors.map((e) => e.path)).toEqual([
      "services[0].facts.furtherPartners",
    ]);
  });

  test("keeps a provider's pages in other languages, and refuses one that is no web address", () => {
    const pages = { de: "https://example.com/datenschutz" };
    const result = validateSiteConfig(
      mutate((c) => {
        c.services[0].provider.privacyPolicyUrls = pages;
      }),
    );
    expect(result.ok && result.value.services[0]?.provider).toEqual({
      name: "Example GmbH",
      privacyPolicyUrl: "https://example.com/privacy",
      privacyPolicyUrls: pages,
    });
    const errors = errorsFor(
      mutate((c) => {
        c.services[0].provider.privacyPolicyUrls = {
          en: "ftp://example.com/privacy-en",
        };
      }),
    );
    expect(errors.map((e) => e.path)).toEqual([
      "services[0].provider.privacyPolicyUrls.en",
    ]);
  });

  test("reports readable field paths for nested errors", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.services[0].provider.privacyPolicyUrl = "not a url";
        c.services[0].block = { resources: [{ pattern: "example.com/x" }] };
        c.texts.de.imprintUrl = "ftp://example.com";
        c.services[0].disclosure.de.purpose = "";
      }),
    );
    expect(errors.map((e) => e.path).sort()).toEqual([
      "services[0].block.resources[0].pattern",
      "services[0].disclosure.de.purpose",
      "services[0].provider.privacyPolicyUrl",
      "texts.de.imprintUrl",
    ]);
  });

  test("rejects invalid theme tokens", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.ui = {
          theme: {
            primaryColor: "blue",
            fontFamily: "Arial; } body { display: none",
            borderRadius: "big",
          },
        };
      }),
    );
    expect(errors.map((e) => e.path).sort()).toEqual([
      "ui.theme.borderRadius",
      "ui.theme.fontFamily",
      "ui.theme.primaryColor",
    ]);
  });

  test("accepts a bar layout and rejects a position that does not fit the layout", () => {
    expect(
      validateSiteConfig(
        mutate((c) => {
          c.ui = { layout: "bar", position: "top" };
        }),
      ).ok,
    ).toBe(true);
    const errors = errorsFor(
      mutate((c) => {
        c.ui = { layout: "bar" };
      }),
    );
    expect(errors).toEqual([
      {
        path: "ui.position",
        message: expect.any(String),
      },
    ]);
  });

  test("validates storage", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.storage = { cookieName: "a b", lifetimeDays: 0 };
        }),
      )
        .map((e) => e.path)
        .sort(),
    ).toEqual(["storage.cookieName", "storage.lifetimeDays"]);
    expect(
      errorsFor(
        mutate((c) => {
          c.storage = { lifetimeDays: 401 };
        }),
      )[0]?.path,
    ).toBe("storage.lifetimeDays");
  });

  test("requires a records endpoint when records are enabled", () => {
    expect(
      errorsFor(
        mutate((c) => {
          c.records = { enabled: true };
        }),
      ),
    ).toEqual([
      {
        path: "records.endpoint",
        message: expect.any(String),
      },
    ]);
    expect(
      validateSiteConfig(
        mutate((c) => {
          c.records = {
            enabled: true,
            endpoint: "https://api.example.com/records",
          };
        }),
      ).ok,
    ).toBe(true);
  });

  // Records are on for every site, so a local API's publication carries its
  // own address: it must stay valid, as a public one does.
  test("takes a local API's records endpoint, and only an http(s) one", () => {
    const withEndpoint = (endpoint: string) =>
      mutate((c) => {
        c.records = { enabled: true, endpoint };
      });
    for (const endpoint of [
      "http://localhost:3000/v1/records",
      "http://127.0.0.1:4111/v1/records",
      "https://api.okconsent.com/v1/records",
    ]) {
      expect(validateSiteConfig(withEndpoint(endpoint)).ok, endpoint).toBe(
        true,
      );
    }
    for (const endpoint of [
      "javascript:alert(1)",
      "ftp://api.example.com/v1/records",
      "http://intranet/v1/records",
      "http://10.0.0.1/v1/records",
    ]) {
      expect(errorsFor(withEndpoint(endpoint))[0]?.path, endpoint).toBe(
        "records.endpoint",
      );
    }
  });

  test("rejects invalid Consent Mode values", () => {
    const errors = errorsFor(
      mutate((c) => {
        c.consentMode = {
          defaults: { ad_storage: "maybe" },
          mapping: {
            marketing: ["ad_storage", "ad_storage"],
            media: ["bogus"],
          },
        };
      }),
    );
    expect(errors.map((e) => e.path).sort()).toEqual([
      "consentMode.defaults.ad_storage",
      "consentMode.mapping.marketing",
      "consentMode.mapping.media[0]",
    ]);
  });
});
