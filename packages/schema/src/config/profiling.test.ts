import { describe, expect, it } from "vitest";
import { profileAnswerOf } from "./profiling";

const service = (category: string, profiling?: "yes" | "no" | "unknown") => ({
  category,
  ...(profiling && { facts: { profiling } }),
});

describe("profileAnswerOf", () => {
  it("says personalised ads only for a Marketing service that says yes or leaves profiling unknown", () => {
    expect(profileAnswerOf([service("marketing", "yes")])).toEqual({
      kind: "ads",
      fact: "yes",
    });
    expect(profileAnswerOf([service("marketing", "unknown")])).toEqual({
      kind: "ads",
      fact: "unknown",
    });
    // Marketing unknown beside a statistics service that says yes stays the ads
    // wording (and its fact).
    expect(
      profileAnswerOf([
        service("marketing", "unknown"),
        service("analytics", "yes"),
      ]),
    ).toEqual({ kind: "ads", fact: "unknown" });
  });

  it("says usage profiles when no Marketing service profiles or may, and none when every service says no", () => {
    expect(
      profileAnswerOf([
        service("marketing", "no"),
        service("analytics", "yes"),
      ]),
    ).toEqual({ kind: "usage", fact: "yes" });
    expect(profileAnswerOf([service("analytics", "unknown")])).toEqual({
      kind: "usage",
      fact: "unknown",
    });
    expect(profileAnswerOf([service("analytics", "no")])).toEqual({
      kind: "none",
      fact: "no",
    });
    expect(profileAnswerOf([])).toEqual({ kind: "none", fact: "no" });
  });
});
