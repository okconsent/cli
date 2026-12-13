import { describe, expect, test } from "vitest";
import { CONFIGURABLE_CATEGORIES, DEFAULT_TEXTS } from "./default-texts";

describe("default texts", () => {
  test("cover necessary and every configurable category in both languages", () => {
    for (const language of ["de", "en"] as const) {
      expect(Object.keys(DEFAULT_TEXTS[language].categories).sort()).toEqual(
        ["necessary", ...CONFIGURABLE_CATEGORIES].sort(),
      );
    }
  });
});
