import { describe, expect, test } from "vitest";
import {
  CATEGORY_PURPOSES,
  CONFIGURABLE_CATEGORIES,
  categoryDescription,
  categoryPurpose,
  DEFAULT_TEXTS,
  resolveCategoryDescription,
  resolveCategoryPurpose,
  resolveGeneratedText,
  SELF_RUN_CATEGORY_PURPOSES,
} from "./default-texts";

describe("default texts", () => {
  test("cover necessary and every configurable category in both languages", () => {
    for (const language of ["de", "en"] as const) {
      expect(Object.keys(DEFAULT_TEXTS[language].categories).sort()).toEqual(
        ["necessary", ...CONFIGURABLE_CATEGORIES].sort(),
      );
    }
  });
});

describe("the resolver for generated texts", () => {
  test("replaces a recognised generated text with the current one and keeps handwritten text and placeholders", () => {
    expect(
      resolveGeneratedText(
        "Catalog v1",
        ["Catalog v1", "Catalog v2"],
        "Catalog v3",
      ),
    ).toBe("Catalog v3");
    expect(
      resolveGeneratedText(
        "Written by the owner.",
        ["Catalog v1"],
        "Catalog v3",
      ),
    ).toBe("Written by the owner.");
    expect(resolveGeneratedText("Unknown", ["Catalog v1"], "Catalog v3")).toBe(
      "Unknown",
    );
    expect(resolveGeneratedText(undefined, ["Catalog v1"], "Catalog v3")).toBe(
      undefined,
    );
  });

  test("resolves category purposes and default descriptions for the self-run status, keeping a handwritten description", () => {
    expect(
      resolveCategoryPurpose(
        "de",
        "marketing",
        CATEGORY_PURPOSES.de.marketing,
        true,
      ),
    ).toBe("Misst den Erfolg unserer Werbung.");
    expect(categoryPurpose("en", "marketing", true)).toBe(
      "Measures the success of our advertising.",
    );
    expect(categoryDescription("de", "media", true)).toBe(
      "Lädt Inhalte wie Videos von unserem eigenen Server.",
    );
    expect(categoryPurpose("en", "media", true)).toBe(
      "Loads content such as videos from our own server.",
    );
    // A sentence the owner wrote stays, even when it is one of our self-run
    // sentences: those were never stored as defaults before.
    expect(
      resolveCategoryPurpose(
        "de",
        "marketing",
        "Misst den Erfolg unserer Werbung.",
        false,
      ),
    ).toBe("Misst den Erfolg unserer Werbung.");
    expect(
      resolveCategoryPurpose(
        "en",
        "marketing",
        SELF_RUN_CATEGORY_PURPOSES.en.marketing ?? "",
        false,
      ),
    ).toBe(SELF_RUN_CATEGORY_PURPOSES.en.marketing);
    expect(
      resolveCategoryDescription(
        "en",
        "marketing",
        "Measures the success of our advertising.",
        false,
      ),
    ).toBe("Measures the success of our advertising.");
    expect(
      resolveCategoryDescription(
        "en",
        "marketing",
        DEFAULT_TEXTS.en.categories.marketing?.description,
        true,
      ),
    ).toBe("Measures the success of our advertising.");
    expect(
      resolveCategoryDescription(
        "en",
        "marketing",
        "Our own advertising.",
        true,
      ),
    ).toBe("Our own advertising.");
  });

  test("recognises only the exact default stored for that category, never another category's sentence or explicit owner text", () => {
    // A picked category stored its own sentence; another category's sentence
    // is text the owner wrote.
    expect(
      resolveCategoryPurpose(
        "de",
        "marketing",
        CATEGORY_PURPOSES.de.analytics,
        false,
      ),
    ).toBe(CATEGORY_PURPOSES.de.analytics);
    expect(
      resolveCategoryDescription(
        "de",
        "marketing",
        DEFAULT_TEXTS.de.categories.analytics?.description,
        true,
      ),
    ).toBe(DEFAULT_TEXTS.de.categories.analytics?.description);
    // Explicitly owner-written text stays, even when it matches the default
    // the product stored for this category.
    expect(
      resolveCategoryPurpose(
        "de",
        "marketing",
        CATEGORY_PURPOSES.de.marketing,
        true,
        true,
      ),
    ).toBe(CATEGORY_PURPOSES.de.marketing);
    expect(
      resolveCategoryDescription(
        "de",
        "marketing",
        DEFAULT_TEXTS.de.categories.marketing?.description,
        true,
        true,
      ),
    ).toBe(DEFAULT_TEXTS.de.categories.marketing?.description);
  });
});
