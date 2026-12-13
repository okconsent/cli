import { describe, expect, test } from "vitest";
import { withProposed } from "./propose-with";

const entries = [
  { id: "search", proposeWith: ["search-stats"] },
  { id: "search-stats" },
  { id: "other" },
];

describe("withProposed", () => {
  test("adds the entries a proposed one names, after the ones given", () => {
    expect(withProposed(entries, ["other", "search"])).toEqual([
      "other",
      "search",
      "search-stats",
    ]);
  });

  test("adds an entry once, also when it was proposed already", () => {
    expect(withProposed(entries, ["search-stats", "search"])).toEqual([
      "search-stats",
      "search",
    ]);
    expect(
      withProposed(
        [...entries, { id: "search-too", proposeWith: ["search-stats"] }],
        ["search", "search-too"],
      ),
    ).toEqual(["search", "search-too", "search-stats"]);
  });

  test("goes one step only: an added entry's own proposeWith adds nothing", () => {
    const chain = [
      { id: "a", proposeWith: ["b"] },
      { id: "b", proposeWith: ["c"] },
      { id: "c" },
    ];
    expect(withProposed(chain, ["a"])).toEqual(["a", "b"]);
  });

  test("adds nothing where no proposed entry names another", () => {
    expect(withProposed(entries, ["other", "search-stats"])).toEqual([
      "other",
      "search-stats",
    ]);
    expect(withProposed(entries, [])).toEqual([]);
  });
});
