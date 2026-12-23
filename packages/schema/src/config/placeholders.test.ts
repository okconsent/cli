import { describe, expect, it } from "vitest";
import typical from "../../examples/typical.json";
import { categoryPurpose, DEFAULT_TEXTS } from "./default-texts";
import { canBeAllowed } from "./holding";
import {
  type HostedLinks,
  hostedLink,
  liveConfig,
  openDetails,
  providerIsSelfHostedPlaceholder,
  siteLink,
  unnamed,
  withHostedLinks,
} from "./placeholders";
import {
  addTrackerService,
  isPlaceholderPurpose,
  type UnknownTracker,
} from "./tracker";
import type { ConfigService, SiteConfig } from "./types";
import { validateSiteConfig } from "./validate";

const base = (): SiteConfig => {
  const result = validateSiteConfig(typical);
  if (!result.ok) throw new Error("the example must be valid");
  return result.value;
};

const tracker: UnknownTracker = {
  id: "tracker:example-analytics.test",
  confidence: "confirmed",
  domain: "example-analytics.test",
  origins: ["https://tracker.example-analytics.test"],
  cookies: ["fp_visitor"],
  storageKeys: [],
  category: "analytics",
  states: ["first-visit"],
  evidence: "A request.",
};

const withTracker = () => addTrackerService(base(), tracker);

const fill = (
  service: ConfigService,
  parts: Partial<Record<"provider" | "link" | "purpose", string>>,
) => {
  if (parts.provider) service.provider.name = parts.provider;
  if (parts.link) service.provider.privacyPolicyUrl = parts.link;
  if (parts.purpose) {
    for (const text of Object.values(service.disclosure)) {
      if (text) text.purpose = parts.purpose;
    }
  }
};

describe("the purposes of the unknown-tool card", () => {
  it("does not read a picked category's reviewed sentence as our placeholder, and still reads a legacy one as ours for the migration", () => {
    // The reviewed sentence equals the category's description, so the legacy
    // description recognitions are gone; only today's placeholder remains.
    expect(
      isPlaceholderPurpose(
        "Hilft uns zu verstehen, wie die Website genutzt wird.",
      ),
    ).toBe(false);
    expect(
      isPlaceholderPurpose(
        "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      ),
    ).toBe(false);
    expect(isPlaceholderPurpose("Zweck nicht bekannt.")).toBe(true);
    expect(isPlaceholderPurpose("Purpose not known.")).toBe(true);
    // Legacy texts are recognised only by the data migration.
    expect(
      isPlaceholderPurpose(
        "Noch nicht beschrieben. der Betreiber muss den Zweck noch eintragen.",
      ),
    ).toBe(false);
  });

  it("keeps every picked category's reviewed purpose in liveConfig", () => {
    for (const category of [
      "functional",
      "analytics",
      "marketing",
      "media",
    ] as const) {
      const { config, service } = withTracker();
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      held.category = category;
      fill(held, {
        provider: "Company",
        link: "https://company.example/privacy",
      });
      // The owner names the purpose with the category pick.
      const picked = structuredClone(config);
      const chosen = picked.services.find((s) => s.id === service.id);
      if (!chosen) throw new Error("added");
      if (!chosen.disclosure.de || !chosen.disclosure.en) {
        throw new Error("languages");
      }
      chosen.disclosure.de.purpose = categoryPurpose("de", category);
      chosen.disclosure.en.purpose = categoryPurpose("en", category);
      const live = liveConfig(picked).services.find((s) => s.id === service.id);
      expect(live?.disclosure.de?.purpose, category).toBe(
        categoryPurpose("de", category),
      );
      expect(live?.disclosure.en?.purpose, category).toBe(
        categoryPurpose("en", category),
      );
    }
  });

  it("keeps a previously unresolved provider unnamed even when the service carries siteOperator", () => {
    const { config, service } = withTracker();
    const held = config.services.find((s) => s.id === service.id);
    if (!held) throw new Error("added");
    fill(held, { purpose: "Helps us understand how the website is used." });
    held.provider.name = held.name;
    held.provider.siteOperator = true;
    expect(unnamed(held, config.languages)).toBe(true);
    expect(
      liveConfig(config).services.find((s) => s.id === service.id)
        ?.detailsMissing,
    ).toBe(true);
  });

  it("treats a service the owner runs themselves as named, with its site's operator, and keeps its own privacy link out of the open details", () => {
    const { config, service } = withTracker();
    const held = config.services.find((s) => s.id === service.id);
    if (!held) throw new Error("added");
    fill(held, { purpose: "Helps us understand how the website is used." });
    held.provider.name = held.name;
    held.provider.siteOperator = true;
    held.provider.named = true;
    expect(unnamed(held, config.languages)).toBe(false);
    const open = openDetails(config).filter(
      (detail) =>
        detail.subject === "service" && detail.serviceId === service.id,
    );
    expect(open).toEqual([]);
    const live = liveConfig(config).services.find((s) => s.id === service.id);
    expect(live?.provider.siteOperator).toBe(true);
    expect(live?.detailsMissing).toBeUndefined();
  });
});

describe("the generated texts of a self-run service", () => {
  const picked = () => {
    const { config, service } = withTracker();
    const held = config.services.find((s) => s.id === service.id);
    if (!held) throw new Error("added");
    held.category = "marketing";
    held.provider = {
      name: held.name,
      privacyPolicyUrl: "https://site.test/datenschutz",
      siteOperator: true,
      named: true,
    };
    delete held.detailsMissing;
    if (!held.disclosure.de || !held.disclosure.en) {
      throw new Error("languages");
    }
    held.disclosure.de.purpose = categoryPurpose("de", "marketing");
    held.disclosure.en.purpose = categoryPurpose("en", "marketing");
    return { config, id: service.id };
  };
  const purposeOf = (config: SiteConfig, id: string, language: "de" | "en") =>
    liveConfig(config).services.find((service) => service.id === id)
      ?.disclosure[language]?.purpose;

  it("resolves a pre-existing default to the self-run sentence, without changing what is stored", () => {
    const { config, id } = picked();
    const before = structuredClone(config);
    expect(purposeOf(config, id, "de")).toBe(
      "Misst den Erfolg unserer Werbung.",
    );
    expect(purposeOf(config, id, "en")).toBe(
      "Measures the success of our advertising.",
    );
    expect(config).toEqual(before);
  });

  it("follows the provider when it changes to another company and back", () => {
    const { config, id } = picked();
    const other = structuredClone(config);
    const service = other.services.find((each) => each.id === id);
    if (!service) throw new Error("added");
    service.provider = {
      name: "Agentur GmbH",
      privacyPolicyUrl: "https://agency.example/privacy",
    };
    expect(purposeOf(other, id, "de")).toBe(
      "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
    );
    expect(purposeOf(other, id, "en")).toBe(
      "Measures advertising success and enables advertising on other platforms.",
    );
    const back = structuredClone(other);
    const again = back.services.find((each) => each.id === id);
    if (!again) throw new Error("added");
    again.provider = {
      name: again.name,
      privacyPolicyUrl: "https://site.test/datenschutz",
      siteOperator: true,
    };
    expect(purposeOf(back, id, "de")).toBe("Misst den Erfolg unserer Werbung.");
    expect(purposeOf(back, id, "en")).toBe(
      "Measures the success of our advertising.",
    );
  });

  it("keeps a self-run sentence the owner wrote for a named company", () => {
    const { config, id } = picked();
    const service = config.services.find((each) => each.id === id);
    if (!service?.disclosure.de || !service.disclosure.en) {
      throw new Error("languages");
    }
    service.provider = {
      name: "Agentur GmbH",
      privacyPolicyUrl: "https://agency.example/privacy",
    };
    service.disclosure.de.purpose = "Misst den Erfolg unserer Werbung.";
    service.disclosure.en.purpose = "Measures the success of our advertising.";
    expect(purposeOf(config, id, "de")).toBe(
      "Misst den Erfolg unserer Werbung.",
    );
    expect(purposeOf(config, id, "en")).toBe(
      "Measures the success of our advertising.",
    );
  });

  it("removes the owner markers from every service and category, necessary ones included", () => {
    const config = base();
    const template = config.services[0];
    if (!template?.disclosure.de || !template.disclosure.en) {
      throw new Error("a service");
    }
    const necessary = structuredClone(template);
    if (!necessary.disclosure.de || !necessary.disclosure.en) {
      throw new Error("a service");
    }
    necessary.id = "necessary-tool";
    necessary.name = "Necessary tool";
    necessary.category = "necessary";
    necessary.requiresConsent = false;
    necessary.disclosure.de.purpose = "Unser eigener notwendiger Zweck.";
    necessary.disclosure.de.purposeOwner = true;
    necessary.disclosure.en.purposeOwner = true;
    config.services.push(necessary);
    template.disclosure.de.purposeOwner = true;
    const de = config.texts.de;
    const en = config.texts.en;
    if (!de || !en) throw new Error("texts");
    if (de.categories.necessary)
      de.categories.necessary.descriptionOwner = true;
    if (en.categories.necessary)
      en.categories.necessary.descriptionOwner = true;
    if (de.categories.analytics)
      de.categories.analytics.descriptionOwner = true;

    const live = liveConfig(config);
    for (const service of live.services) {
      for (const text of Object.values(service.disclosure)) {
        if (text) expect(text).not.toHaveProperty("purposeOwner");
      }
    }
    for (const texts of Object.values(live.texts)) {
      for (const category of Object.values(texts?.categories ?? {})) {
        if (category) expect(category).not.toHaveProperty("descriptionOwner");
      }
    }
    // The necessary service's purpose is not resolved; only its marker goes.
    expect(
      live.services.find((service) => service.id === "necessary-tool")
        ?.disclosure.de?.purpose,
    ).toBe("Unser eigener notwendiger Zweck.");
  });

  it("keeps an explicitly owner-written default purpose and category description, in banner delivery", () => {
    const { config, id } = picked();
    const service = config.services.find((each) => each.id === id);
    if (!service?.disclosure.de || !service.disclosure.en) {
      throw new Error("languages");
    }
    service.disclosure.de.purpose =
      "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.";
    (service.disclosure.de as { purposeOwner?: true }).purposeOwner = true;
    expect(purposeOf(config, id, "de")).toBe(
      "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
    );
    const texts = config.texts.de;
    if (!texts) throw new Error("texts");
    texts.categories.marketing = {
      label: "Marketing",
      description:
        "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      ...({ descriptionOwner: true } as object),
    };
    expect(liveConfig(config).texts.de?.categories.marketing?.description).toBe(
      "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
    );
  });

  it("keeps a handwritten override in one language and keeps placeholders", () => {
    const { config, id } = picked();
    const service = config.services.find((each) => each.id === id);
    if (!service?.disclosure.de || !service.disclosure.en) {
      throw new Error("languages");
    }
    service.disclosure.de.purpose = "Werbung in unserem Laden.";
    expect(purposeOf(config, id, "de")).toBe("Werbung in unserem Laden.");
    expect(purposeOf(config, id, "en")).toBe(
      "Measures the success of our advertising.",
    );
    service.disclosure.de.purpose = "Zweck nicht bekannt.";
    service.disclosure.en.purpose = "Purpose not known.";
    expect(purposeOf(config, id, "de")).toBe("Zweck nicht bekannt.");
    expect(purposeOf(config, id, "en")).toBe("Purpose not known.");
  });

  it("resolves a default category description from the services offered: all self-run, mixed or external; an owner-written description stays", () => {
    const marketing = (allSelfRun: boolean, mixed = false) => {
      const config = base();
      const template = config.services[0];
      if (!template) throw new Error("a service");
      const self = structuredClone(template);
      self.id = "self-marketing";
      self.category = "marketing";
      self.provider = {
        name: self.name,
        privacyPolicyUrl: "https://site.test/datenschutz",
        siteOperator: true,
      };
      delete self.detailsMissing;
      if (!self.disclosure.de || !self.disclosure.en) {
        throw new Error("languages");
      }
      self.disclosure.de.purpose = categoryPurpose("de", "marketing");
      self.disclosure.en.purpose = categoryPurpose("en", "marketing");
      const other = structuredClone(template);
      other.id = "other-marketing";
      other.category = "marketing";
      other.provider = {
        name: "Google Ireland Limited",
        privacyPolicyUrl: "https://policies.google.com/privacy",
      };
      delete other.detailsMissing;
      if (!other.disclosure.de || !other.disclosure.en) {
        throw new Error("languages");
      }
      other.disclosure.de.purpose = "Misst Werbeerfolg.";
      other.disclosure.en.purpose = "Measures advertising success.";
      config.services = allSelfRun ? [self] : mixed ? [self, other] : [other];
      return config;
    };
    for (const [config, expected] of [
      [marketing(true), "Misst den Erfolg unserer Werbung."],
      [
        marketing(false, true),
        "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      ],
      [
        marketing(false),
        "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      ],
    ] as const) {
      expect(
        liveConfig(config).texts.de?.categories.marketing?.description,
      ).toBe(expected);
    }
    const own = marketing(true);
    if (!own.texts.de) throw new Error("texts");
    own.texts.de.categories.marketing = {
      label: "Marketing",
      description: "Unsere eigene Werbung.",
    };
    expect(liveConfig(own).texts.de?.categories.marketing?.description).toBe(
      "Unsere eigene Werbung.",
    );
    // The owner wrote the self-run sentence for a mixed category: it stays.
    const ownerSelfRun = marketing(false, true);
    if (!ownerSelfRun.texts.de) throw new Error("texts");
    ownerSelfRun.texts.de.categories.marketing = {
      label: "Marketing",
      description: "Misst den Erfolg unserer Werbung.",
    };
    expect(
      liveConfig(ownerSelfRun).texts.de?.categories.marketing?.description,
    ).toBe("Misst den Erfolg unserer Werbung.");
    // The owner wrote the general description for an all-self-run category,
    // marked explicitly: it stays.
    const ownerGeneral = marketing(true);
    if (!ownerGeneral.texts.de) throw new Error("texts");
    ownerGeneral.texts.de.categories.marketing = {
      label: "Marketing",
      description:
        "Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.",
      ...({ descriptionOwner: true } as object),
    };
    expect(
      liveConfig(ownerGeneral).texts.de?.categories.marketing?.description,
    ).toBe("Misst Werbeerfolg und ermöglicht Werbung auf anderen Plattformen.");
  });

  it("uses the general description when a standby player of another company can appear in the category", () => {
    const config = base();
    const template = config.services[0];
    if (!template) throw new Error("a service");
    const selfRun = structuredClone(template);
    selfRun.id = "own-video";
    selfRun.name = "Eigenes Video";
    selfRun.category = "media";
    selfRun.provider = {
      name: selfRun.name,
      privacyPolicyUrl: "https://site.test/datenschutz",
      siteOperator: true,
    };
    delete selfRun.detailsMissing;
    if (!selfRun.disclosure.de || !selfRun.disclosure.en) {
      throw new Error("languages");
    }
    selfRun.disclosure.de.purpose = categoryPurpose("de", "media");
    selfRun.disclosure.en.purpose = categoryPurpose("en", "media");
    const standby = structuredClone(template);
    standby.id = "youtube";
    standby.name = "YouTube";
    standby.category = "media";
    standby.provider = {
      name: "Google Ireland Limited",
      privacyPolicyUrl: "https://policies.google.com/privacy",
    };
    standby.standby = true;
    delete standby.detailsMissing;
    config.services = [selfRun, standby];
    if (config.texts.de?.categories.media) {
      config.texts.de.categories.media.description =
        DEFAULT_TEXTS.de.categories.media?.description ?? "";
    }
    expect(liveConfig(config).texts.de?.categories.media?.description).toBe(
      "Lädt Inhalte von Drittanbietern, zum Beispiel Videos.",
    );
  });
});

describe("placeholders", () => {
  describe("siteLink", () => {
    const texts = (): SiteConfig["texts"] => {
      const config = base();
      (config.texts.de as { linksMissing?: unknown }).linksMissing = [];
      return config.texts;
    };

    it("is a language's own link once it is known", () => {
      expect(siteLink(texts(), "en", "privacyPolicyUrl")).toBe(
        "https://www.muster-shop.example/privacy",
      );
    });

    it("is the German link while the English one is not known", () => {
      const all = texts();
      (all.en as { linksMissing?: unknown }).linksMissing = [
        "privacyPolicyUrl",
      ];
      expect(siteLink(all, "en", "privacyPolicyUrl")).toBe(
        "https://www.muster-shop.example/datenschutz",
      );
      expect(siteLink(all, "en", "imprintUrl")).toBe(
        "https://www.muster-shop.example/imprint",
      );
    });

    it("is the English link where only that one is known", () => {
      const all = texts();
      (all.de as { linksMissing?: unknown }).linksMissing = ["imprintUrl"];
      expect(siteLink(all, "de", "imprintUrl")).toBe(
        "https://www.muster-shop.example/imprint",
      );
    });

    it("is none while no language knows it", () => {
      const all = texts();
      (all.de as { linksMissing?: unknown }).linksMissing = ["imprintUrl"];
      (all.en as { imprintUrl: string }).imprintUrl =
        "https://example.com/imprint";
      expect(siteLink(all, "de", "imprintUrl")).toBeNull();
      expect(siteLink(all, "en", "imprintUrl")).toBeNull();
    });
  });

  describe("hostedLink and withHostedLinks", () => {
    const policy = {
      de: "https://cdn.test/l/s1/privacy-policy.de.html",
      en: "https://cdn.test/l/s1/privacy-policy.en.html",
    };
    const hosted: HostedLinks = {
      privacyPolicyUrl: policy,
      imprintUrl: {
        de: "https://cdn.test/l/s1/impressum.de.html",
        en: "https://cdn.test/l/s1/impressum.en.html",
      },
    };
    /** Both languages' links still the guesses a new site starts with. */
    const guessed = (): SiteConfig => {
      const config = base();
      for (const texts of Object.values(config.texts)) {
        if (texts) texts.linksMissing = ["privacyPolicyUrl", "imprintUrl"];
      }
      return config;
    };

    it("links the hosted page in each language where the owner has no link", () => {
      const config = guessed();
      expect(hostedLink(config.texts, "de", "imprintUrl", hosted)).toBe(
        "https://cdn.test/l/s1/impressum.de.html",
      );
      expect(hostedLink(config.texts, "en", "privacyPolicyUrl", hosted)).toBe(
        "https://cdn.test/l/s1/privacy-policy.en.html",
      );
    });

    it("keeps the owner's own link, also one known only in German", () => {
      const config = guessed();
      if (config.texts.de) config.texts.de.linksMissing = ["imprintUrl"];
      expect(
        hostedLink(config.texts, "en", "privacyPolicyUrl", hosted),
      ).toBeNull();
      expect(withHostedLinks(config, hosted).texts.en?.privacyPolicyUrl).toBe(
        "https://www.muster-shop.example/privacy",
      );
      expect(
        liveConfig(withHostedLinks(config, hosted)).texts.en?.privacyPolicyUrl,
      ).toBe("https://www.muster-shop.example/datenschutz");
    });

    it("is none without a hosted page of that text", () => {
      const config = guessed();
      expect(
        hostedLink(config.texts, "de", "imprintUrl", {
          privacyPolicyUrl: policy,
        }),
      ).toBeNull();
    });

    it("keeps a tracker's stand-in privacy link a placeholder, which no banner shows", () => {
      const { config, service: added } = addTrackerService(guessed(), tracker);
      // It starts with the site's privacy policy as its provider's link.
      expect(added.provider.privacyPolicyUrl).toBe(
        "https://www.muster-shop.example/datenschutz",
      );
      const open = (details: ReturnType<typeof openDetails>) =>
        details.filter(
          (detail) =>
            detail.subject === "service" && detail.field === "privacyLink",
        );
      expect(open(openDetails(config))).toHaveLength(1);
      const view = withHostedLinks(config, hosted);
      expect(open(openDetails(view))).toHaveLength(1);
      const delivered = liveConfig(view).services.find(
        (service) => service.id === added.id,
      );
      expect(delivered?.provider.privacyPolicyUrl).toBe("");
      // The stored one is untouched.
      expect(
        config.services.find((service) => service.id === added.id)?.provider
          .privacyPolicyUrl,
      ).toBe("https://www.muster-shop.example/datenschutz");
    });

    it("asks only for the text OKConsent does not host, and the banner links the hosted one", () => {
      const config = withHostedLinks(guessed(), {
        privacyPolicyUrl: policy,
      });
      expect(openDetails(config)).toEqual([
        { subject: "site", field: "imprint" },
      ]);
      const live = liveConfig(config);
      expect(live.texts.en?.privacyPolicyUrl).toBe(
        "https://cdn.test/l/s1/privacy-policy.en.html",
      );
      expect(live.texts.en?.imprintUrl).toBe("");
    });

    it("leaves the stored configuration as it is", () => {
      const stored = guessed();
      const before = structuredClone(stored);
      const view = withHostedLinks(stored, hosted);
      expect(stored).toEqual(before);
      expect(view.texts.de?.linksMissing).toBeUndefined();
      expect(withHostedLinks(stored, {})).toBe(stored);
    });
  });

  describe("providerIsSelfHostedPlaceholder", () => {
    const of = (name: string) =>
      providerIsSelfHostedPlaceholder({ provider: { name } });

    it("is the catalog's placeholder for the operator of a self-hosted instance", () => {
      expect(
        of(
          "Placeholder: operator of the self-hosted Umami instance (the website operator)",
        ),
      ).toBe(true);
      expect(
        of(
          "  placeholder:  Operator of the self-hosted Matomo instance (the website operator); for Matomo Cloud: InnoCraft Limited",
        ),
      ).toBe(true);
    });

    it("is not a placeholder that says no source names the provider", () => {
      expect(
        of(
          "Placeholder: the provider of the Propel Shopify app is not in the sources yet",
        ),
      ).toBe(false);
    });

    it("is not a company, also one the owner named for their own server", () => {
      expect(of("Muster GmbH")).toBe(false);
      expect(of("tracker.example.net")).toBe(false);
    });
  });

  describe("unnamed", () => {
    it("is a service added from a finding until its company and purpose are named, whatever its link", () => {
      const { config, service } = withTracker();
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      const { languages } = config;
      expect(unnamed(held, languages)).toBe(true);
      fill(held, {
        provider: "Example Analytics GmbH",
        link: "https://example-analytics.test/privacy",
      });
      // The editor takes the mark away once company and link are entered:
      // the purpose that is still ours keeps it unnamed.
      delete held.detailsMissing;
      expect(unnamed(held, languages)).toBe(true);
      fill(held, { purpose: "Counts visits." });
      expect(unnamed(held, languages)).toBe(false);
      // Named company and purpose, the site's own policy still its link.
      const other = withTracker().service;
      fill(other, { provider: "Example Analytics GmbH", purpose: "Counts." });
      expect(other.detailsMissing).toBe(true);
      expect(unnamed(other, languages)).toBe(false);
    });

    // German removed from the site, its disclosure kept.
    it("reads the purpose in the site's languages only: one of ours left in a removed language neither holds it nor asks for it", () => {
      const { config, service } = withTracker();
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      fill(held, {
        provider: "Example Analytics GmbH",
        link: "https://example-analytics.test/privacy",
      });
      delete held.detailsMissing;
      config.languages = ["en"];
      config.defaultLanguage = "en";
      const english = held.disclosure.en;
      if (!english) throw new Error("has English");
      english.purpose = "Counts visits.";
      expect(isPlaceholderPurpose(held.disclosure.de?.purpose ?? "")).toBe(
        true,
      );
      expect(unnamed(held, config.languages)).toBe(false);
      expect(
        liveConfig(config).services.find((s) => s.id === service.id)
          ?.detailsMissing,
      ).toBeUndefined();
      expect(
        openDetails(config).filter(
          (detail) =>
            detail.subject === "service" && detail.serviceId === service.id,
        ),
      ).toEqual([]);
    });

    it("is not a tracker the owner says needs no consent: it is not marked, and the banner lets it run", () => {
      const { config, service } = withTracker();
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      held.requiresConsent = false;
      expect(unnamed(held, config.languages)).toBe(false);
      const live = liveConfig(config).services.find((s) => s.id === service.id);
      expect(live?.detailsMissing).toBeUndefined();
      expect(live && canBeAllowed(live)).toBe(true);
    });

    it("is not a catalog service whose operator is a placeholder", () => {
      const config = base();
      const first = config.services[0];
      if (!first) throw new Error("the example has a service");
      first.provider.name =
        "Placeholder: operator of the self-hosted Umami instance (the website operator)";
      expect(unnamed(first, config.languages)).toBe(false);
    });
  });

  describe("liveConfig", () => {
    it("is the configuration as it is when nothing is a placeholder", () => {
      expect(liveConfig(base())).toEqual(base());
    });

    it("marks exactly the services nobody has named", () => {
      const { config, service } = withTracker();
      const marked = () =>
        liveConfig(config)
          .services.filter((s) => s.detailsMissing)
          .map((s) => s.id);
      expect(marked()).toEqual([service.id]);
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      fill(held, { provider: "Example Analytics GmbH", purpose: "Counts." });
      // Stored, it keeps the mark while its link is the site's own.
      expect(held.detailsMissing).toBe(true);
      expect(marked()).toEqual([]);
    });

    it("gives English the German links, and leaves out links no language knows", () => {
      const config = base();
      (config.texts.de as { linksMissing?: unknown }).linksMissing = [
        "imprintUrl",
      ];
      (config.texts.en as { linksMissing?: unknown }).linksMissing = [
        "privacyPolicyUrl",
        "imprintUrl",
      ];
      const live = liveConfig(config);
      expect(live.texts.en?.privacyPolicyUrl).toBe(
        "https://www.muster-shop.example/datenschutz",
      );
      expect(live.texts.de?.imprintUrl).toBe("");
      expect(live.texts.en?.imprintUrl).toBe("");
      expect(config.texts.en?.imprintUrl).toBe(
        "https://www.muster-shop.example/imprint",
      );
    });

    it("names the company of a service that may run on the owner's server after the service while it is a placeholder, and shows it once the owner names one", () => {
      const config = base();
      const first = config.services[0];
      if (!first) throw new Error("the example has a service");
      const real = first.provider.name;
      first.provider.name =
        "Placeholder: operator of the self-hosted Matomo instance (the website operator)";
      expect(liveConfig(config).services[0]?.provider.name).toBe(first.name);
      // The configuration itself keeps it: the setup still asks for it.
      expect(first.provider.name).toMatch(/^Placeholder/);
      first.provider.name = "Muster GmbH";
      expect(liveConfig(config).services[0]?.provider.name).toBe("Muster GmbH");
      first.provider.name = real;
      expect(liveConfig(config).services[0]?.provider.name).toBe(real);
    });

    it("marks a service on the owner's server whose operator nobody has named as the site's operator, and no other", () => {
      const config = base();
      const first = config.services[0];
      if (!first) throw new Error("the example has a service");
      first.provider.name =
        "Placeholder: operator of the self-hosted Umami instance (the website operator)";
      expect(liveConfig(config).services[0]?.provider.siteOperator).toBe(true);
      // The configuration itself is not marked.
      expect(first.provider.siteOperator).toBeUndefined();
      // A named operator keeps its name, unmarked.
      first.provider.name = "Hofladen GmbH";
      expect(liveConfig(config).services[0]?.provider).not.toHaveProperty(
        "siteOperator",
      );
      expect(liveConfig(config).services[0]?.provider.name).toBe(
        "Hofladen GmbH",
      );
      // A company no source names is no operator.
      first.provider.name =
        "Placeholder: the provider of the Propel Shopify app is not in the sources yet";
      expect(liveConfig(config).services[0]?.provider).not.toHaveProperty(
        "siteOperator",
      );
    });

    it("names a third party whose company no source names after its service, with no link", () => {
      const config = base();
      const first = config.services[0];
      if (!first) throw new Error("the example has a service");
      first.name = "Propel (Shopify app)";
      first.provider = {
        name: "Placeholder: the provider of the Propel Shopify app is not in the sources yet",
        privacyPolicyUrl:
          "https://example.com/placeholder-provider-privacy-policy",
      };
      expect(liveConfig(config).services[0]?.provider).toEqual({
        name: "Propel (Shopify app)",
        privacyPolicyUrl: "",
      });
    });

    it("names the company of a service added from a finding after the service until the owner names one", () => {
      const { config, service } = withTracker();
      const live = () =>
        liveConfig(config).services.find((s) => s.id === service.id);
      expect(live()?.provider.name).toBe(service.name);
      const held = config.services.find((s) => s.id === service.id);
      if (!held) throw new Error("added");
      fill(held, { provider: "Example Analytics GmbH" });
      expect(live()?.provider.name).toBe("Example Analytics GmbH");
    });

    it("leaves out a service's privacy link while it is a placeholder", () => {
      const { config, service } = withTracker();
      const live = liveConfig(config);
      expect(
        live.services.find((s) => s.id === service.id)?.provider
          .privacyPolicyUrl,
      ).toBe("");
      expect(live.services[0]?.provider.privacyPolicyUrl).toBe(
        config.services[0]?.provider.privacyPolicyUrl,
      );
    });

    it("leaves out a placeholder link's pages in other languages with it, and keeps a real link's", () => {
      const { config, service } = withTracker();
      const pages = { de: "https://vendor.example/de/datenschutz" };
      for (const each of config.services) {
        each.provider.privacyPolicyUrls = { ...pages };
      }
      const live = liveConfig(config);
      expect(
        live.services.find((s) => s.id === service.id)?.provider,
      ).not.toHaveProperty("privacyPolicyUrls");
      expect(live.services[0]?.provider.privacyPolicyUrls).toEqual(pages);
    });

    it("validate, and an unknown link does not", () => {
      const config = structuredClone(typical) as {
        texts: { de: Record<string, unknown> };
      };
      config.texts.de.linksMissing = ["imprintUrl"];
      expect(validateSiteConfig(config).ok).toBe(true);
      config.texts.de.linksMissing = ["title"];
      expect(validateSiteConfig(config).ok).toBe(false);
    });
  });
});
