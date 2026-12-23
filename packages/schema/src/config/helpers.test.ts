import { describe, expect, test } from "vitest";
import {
  complianceWarnings,
  contrastRatio,
  siteRequiresConsent,
} from "./helpers";

const DEFAULT_THEME = { textColor: "#111827", backgroundColor: "#ffffff" };

/** A named service: its company and purpose are the owner's. */
const service = (fields: Record<string, unknown>) => ({
  name: "Plausible",
  provider: {
    name: "Plausible Insights OÜ",
    privacyPolicyUrl: "https://plausible.io/privacy",
  },
  disclosure: { en: { purpose: "Counts visits." } },
  ...fields,
});

const ui = (
  firstLayer: {
    showReject: boolean;
    equalWeight: boolean;
    equalSaveWeight?: boolean;
  },
  requiresConsent = true,
  theme: { textColor: string; backgroundColor: string } = DEFAULT_THEME,
) =>
  ({
    ui: { firstLayer, theme },
    languages: ["en"],
    services: [service({ requiresConsent })],
  }) as unknown as Parameters<typeof complianceWarnings>[0];

const services = (...flags: boolean[]) =>
  ({
    languages: ["en"],
    services: flags.map((requiresConsent) => service({ requiresConsent })),
  }) as unknown as Parameters<typeof siteRequiresConsent>[0];

describe("siteRequiresConsent", () => {
  test("is false without services", () => {
    expect(siteRequiresConsent(services())).toBe(false);
  });

  test("is false when no service requires consent", () => {
    expect(siteRequiresConsent(services(false, false))).toBe(false);
  });

  test("is true when any service requires consent", () => {
    expect(siteRequiresConsent(services(false, true))).toBe(true);
  });

  test("is false when only stand-by services require consent", () => {
    const config = {
      languages: ["en"],
      services: [
        service({ requiresConsent: false }),
        service({ requiresConsent: true, standby: true }),
      ],
    } as unknown as Parameters<typeof siteRequiresConsent>[0];
    expect(siteRequiresConsent(config)).toBe(false);
  });

  // Stored, the mark means only that details are not entered yet: a tracker
  // with its company and purpose named is asked about while its link is open.
  test("is false when the only service that needs consent is one nobody has named, stored or delivered", () => {
    const of = (fields: Record<string, unknown>) =>
      siteRequiresConsent({
        languages: ["en"],
        services: [
          service({ requiresConsent: false }),
          service({ requiresConsent: true, ...fields }),
        ],
      } as unknown as Parameters<typeof siteRequiresConsent>[0]);
    const tracker = {
      name: "cdn.example.net",
      provider: { name: "cdn.example.net", privacyPolicyUrl: "" },
      detailsMissing: true,
    };
    expect(of(tracker)).toBe(false);
    expect(of({ disclosure: { en: { purpose: "Purpose not known." } } })).toBe(
      false,
    );
    expect(
      of({ ...tracker, provider: { name: "CDN Ltd", privacyPolicyUrl: "" } }),
    ).toBe(true);
  });
});

describe("complianceWarnings", () => {
  test("returns nothing for the compliant defaults", () => {
    expect(
      complianceWarnings(ui({ showReject: true, equalWeight: true })),
    ).toEqual([]);
  });

  test("reports nothing for an unweighted save button", () => {
    expect(
      complianceWarnings(
        ui({ showReject: true, equalWeight: true, equalSaveWeight: false }),
      ),
    ).toEqual([]);
  });

  test("reports a hidden Reject button", () => {
    const warnings = complianceWarnings(
      ui({ showReject: false, equalWeight: true }),
    );
    expect(warnings.map((w) => w.code)).toEqual(["first-layer-reject-hidden"]);
    expect(warnings[0]?.path).toBe("ui.firstLayer.showReject");
  });

  test("reports unequal button weight", () => {
    const warnings = complianceWarnings(
      ui({ showReject: true, equalWeight: false }),
    );
    expect(warnings.map((w) => w.code)).toEqual(["unequal-button-weight"]);
    expect(warnings[0]?.path).toBe("ui.firstLayer.equalWeight");
  });

  test("reports nothing when the site needs no banner", () => {
    expect(
      complianceWarnings(ui({ showReject: false, equalWeight: false }, false)),
    ).toEqual([]);
  });

  test("reports both deviations", () => {
    const warnings = complianceWarnings(
      ui({ showReject: false, equalWeight: false }),
    );
    expect(warnings.map((w) => w.code)).toEqual([
      "first-layer-reject-hidden",
      "unequal-button-weight",
    ]);
  });

  describe("text contrast", () => {
    const compliant = { showReject: true, equalWeight: true };

    test("the default colors pass", () => {
      expect(contrastRatio("#111827", "#ffffff")).toBeGreaterThan(15);
      expect(complianceWarnings(ui(compliant))).toEqual([]);
    });

    test("light grey text on white warns at the text color, with the ratio", () => {
      const warnings = complianceWarnings(
        ui(compliant, true, { textColor: "#999999", backgroundColor: "#fff" }),
      );
      expect(warnings.map((w) => [w.code, w.path])).toEqual([
        ["low-text-contrast", "ui.theme.textColor"],
      ]);
    });

    test("the dark colors are checked too, at their own path", () => {
      const warnings = complianceWarnings(
        ui(compliant, true, {
          ...DEFAULT_THEME,
          dark: {
            primaryColor: "#f9fafb",
            backgroundColor: "#111827",
            textColor: "#4b5563",
          },
        } as typeof DEFAULT_THEME),
      );
      expect(warnings.map((w) => [w.code, w.path])).toEqual([
        ["low-text-contrast", "ui.theme.dark.textColor"],
      ]);
    });

    test("the lightest grey that reaches 4.5:1 passes; the next one warns", () => {
      // #767676 on white is 4.54:1, #777777 is 4.478:1.
      expect(contrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#777777", "#ffffff")).toBeLessThan(4.5);
      expect(
        complianceWarnings(
          ui(compliant, true, {
            textColor: "#767676",
            backgroundColor: "#ffffff",
          }),
        ),
      ).toEqual([]);
      const warnings = complianceWarnings(
        ui(compliant, true, {
          textColor: "#777777",
          backgroundColor: "#ffffff",
        }),
      );
      expect(warnings.map((w) => w.code)).toEqual(["low-text-contrast"]);
    });

    test("dark backgrounds with light text pass and the order does not matter", () => {
      expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
      expect(contrastRatio("#000", "#fff")).toBeCloseTo(21, 5);
      expect(
        complianceWarnings(
          ui(compliant, true, {
            textColor: "#f9fafb",
            backgroundColor: "#111827",
          }),
        ),
      ).toEqual([]);
    });

    test("is a warning next to the other ones, and silent without a banner", () => {
      const poor = { textColor: "#aaa", backgroundColor: "#bbb" };
      expect(
        complianceWarnings(
          ui({ showReject: false, equalWeight: true }, true, poor),
        ).map((w) => w.code),
      ).toEqual(["first-layer-reject-hidden", "low-text-contrast"]);
      expect(complianceWarnings(ui(compliant, false, poor))).toEqual([]);
    });
  });

  describe("a custom service set to necessary", () => {
    const withServices = (
      ...list: {
        id: string;
        name: string;
        category: string;
      }[]
    ) =>
      ({
        ...ui({ showReject: true, equalWeight: true }, false),
        services: list.map((each) =>
          service({ requiresConsent: false, ...each }),
        ),
      }) as unknown as Parameters<typeof complianceWarnings>[0];
    const catalogIds = new Set(["stripe-js"]);

    test("is a warning that names the service's category field, even when no banner is shown", () => {
      const warnings = complianceWarnings(
        withServices(
          { id: "stripe-js", name: "Stripe", category: "necessary" },
          { id: "my-chat", name: "Our chat", category: "necessary" },
        ),
        catalogIds,
      );
      expect(warnings).toMatchObject([
        {
          code: "necessary-custom-service",
          path: "services.1.category",
          subject: "Our chat",
        },
      ]);
    });

    test("is not one for another category, and not known without the catalog", () => {
      const custom = { id: "my-chat", name: "Our chat" };
      expect(
        complianceWarnings(
          withServices({ ...custom, category: "functional" }),
          catalogIds,
        ),
      ).toEqual([]);
      expect(
        complianceWarnings(withServices({ ...custom, category: "necessary" })),
      ).toEqual([]);
    });
  });
});
