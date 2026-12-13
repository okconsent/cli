import { describe, expect, test } from "vitest";
import { consentModeConfigSchema } from "./config/schema";
import {
  CONSENT_SIGNALS,
  mappedSignals,
  signalsAfter,
} from "./consent-signals";

/** The defaults and mapping a configuration gets when it sets none. */
const consentMode = consentModeConfigSchema.parse({});

describe("mappedSignals", () => {
  test("grants what an accepted category maps and denies the other mapped signals", () => {
    expect(
      mappedSignals(consentMode.mapping, ["necessary", "analytics"]),
    ).toEqual({
      ad_storage: "denied",
      analytics_storage: "granted",
      ad_user_data: "denied",
      ad_personalization: "denied",
      personalization_storage: "denied",
    });
  });

  test("a signal two categories map is granted when either is accepted", () => {
    const mapping = {
      analytics: ["analytics_storage"],
      marketing: ["ad_storage", "analytics_storage"],
    } as const;
    expect(mappedSignals(mapping, ["analytics"])).toEqual({
      ad_storage: "denied",
      analytics_storage: "granted",
    });
    expect(mappedSignals(mapping, ["marketing"])).toEqual({
      ad_storage: "granted",
      analytics_storage: "granted",
    });
  });

  test("lists the signals in Google's order, whatever the mapping's", () => {
    const mapping = {
      media: ["security_storage", "ad_storage"],
      functional: ["functionality_storage", "analytics_storage"],
    } as const;
    expect(Object.keys(mappedSignals(mapping, []))).toEqual([
      "ad_storage",
      "analytics_storage",
      "functionality_storage",
      "security_storage",
    ]);
  });

  test("with no category accepted every mapped signal is denied", () => {
    const signals = mappedSignals(consentMode.mapping, []);
    expect(Object.values(signals).every((state) => state === "denied")).toBe(
      true,
    );
    expect(signals).not.toHaveProperty("functionality_storage");
    expect(signals).not.toHaveProperty("security_storage");
  });
});

describe("signalsAfter", () => {
  test("keeps the defaults of the signals no category maps", () => {
    const after = signalsAfter(consentMode, [
      "necessary",
      "functional",
      "analytics",
      "marketing",
      "media",
    ]);
    expect(Object.keys(after).sort()).toEqual([...CONSENT_SIGNALS].sort());
    expect(after).toMatchObject({
      ad_storage: "granted",
      analytics_storage: "granted",
      ad_user_data: "granted",
      ad_personalization: "granted",
      personalization_storage: "granted",
      functionality_storage: "granted",
      security_storage: "granted",
    });
    expect(
      signalsAfter(
        {
          defaults: {
            ...consentMode.defaults,
            functionality_storage: "denied",
          },
          mapping: {},
        },
        ["functional"],
      ).functionality_storage,
    ).toBe("denied");
  });
});
