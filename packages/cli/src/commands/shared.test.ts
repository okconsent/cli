import { describe, expect, it } from "vitest";
import type { Finding } from "../api";
import { findingLines } from "./shared";

const finding = (over: Partial<Finding>): Finding => ({
  kind: "technical",
  severity: "info",
  title: "A finding",
  detail: "What was seen",
  ...over,
});

describe("human findings output", () => {
  it("omits the empty Seen lead-in of an evidence-only finding", () => {
    expect(
      findingLines([
        finding({
          severity: "info",
          title: "Evidence: what the check saw after “Accept all”",
          detail: "Seen:",
        }),
      ]),
    ).toEqual([
      "Technical findings:",
      "  [info] Evidence: what the check saw after “Accept all”",
    ]);
  });

  it("prints a still-held sentence once when the title and detail repeat it", () => {
    const sentence =
      "Our script still holds Google Analytics 4 after “Accept all”. You don't need to change your website for this";
    expect(
      findingLines([
        finding({
          severity: "problem",
          title: sentence,
          detail: `${sentence}.`,
        }),
      ]),
    ).toEqual(["Technical findings:", `  [problem] ${sentence}`]);
  });

  it("prints a split title and its detail sentence once each", () => {
    const title =
      "Our script still holds Google Analytics 4 after “Accept all”";
    const detail = "You don't need to change your website for this.";
    expect(
      findingLines([finding({ severity: "problem", title, detail })]),
    ).toEqual(["Technical findings:", `  [problem] ${title}: ${detail}`]);
  });
});
