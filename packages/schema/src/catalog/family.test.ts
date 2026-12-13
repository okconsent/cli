import { describe, expect, test } from "vitest";
import {
  familyOf,
  familyProblems,
  platformFamilyMember,
  withImplied,
} from "./family";

describe("whether an entry is of a hosted platform's family", () => {
  test("one that implies others, one another implies, and one handed to a consent interface are; any other is not", () => {
    const entries = [
      { id: "platform", implies: ["part"] },
      { id: "part" },
      {
        id: "interface-part",
        consentInterface: { type: "wix", purpose: "analytics" },
      },
      { id: "plain" },
    ];
    const member = platformFamilyMember(entries);
    expect(entries.filter(member).map((entry) => entry.id)).toEqual([
      "platform",
      "part",
      "interface-part",
    ]);
  });
});

const entry = (id: string, implies?: string[]) => ({
  id,
  ...(implies && { implies }),
});

describe("a platform's family of entries", () => {
  test("is the platform and every entry it implies, also through a part; others are alone", () => {
    const family = familyOf([
      entry("platform", ["platform-analytics", "platform-marketing"]),
      entry("platform-analytics"),
      entry("platform-marketing", ["platform-pixels"]),
      entry("platform-pixels"),
      entry("other-platform", ["other-analytics"]),
      entry("other-analytics"),
      entry("plain"),
    ]);
    const of = (id: string) => family(id);
    expect(of("platform-analytics")).toBe(of("platform"));
    expect(of("platform-marketing")).toBe(of("platform"));
    expect(of("platform-pixels")).toBe(of("platform"));
    expect(of("other-analytics")).toBe(of("other-platform"));
    expect(of("other-platform")).not.toBe(of("platform"));
    expect(of("plain")).not.toBe(of("platform"));
    expect(of("plain")).not.toBe(of("other-platform"));
    // An id the list does not have is its own family.
    expect(of("unknown")).not.toBe(of("plain"));
  });

  test("a recognised platform adds the entries it implies, also through a part, each once", () => {
    const entries = [
      entry("platform", ["analytics", "marketing"]),
      entry("analytics"),
      entry("marketing", ["pixels"]),
      entry("pixels"),
      entry("second", ["marketing", "missing"]),
      entry("plain"),
    ];
    expect([...withImplied(entries, ["platform", "second"])].sort()).toEqual([
      "analytics",
      "marketing",
      "pixels",
      "platform",
      "second",
    ]);
    expect([...withImplied(entries, ["plain"])]).toEqual(["plain"]);
    expect([...withImplied(entries, [])]).toEqual([]);
  });

  test("names an implied id that is no entry, and a cycle", () => {
    expect(familyProblems([entry("a", ["b"])])).toEqual([
      'Catalog entry a implies "b", which is no entry',
    ]);
    expect(
      familyProblems([entry("a", ["b"]), entry("b", ["a"]), entry("c")]),
    ).toEqual(["Catalog entry a implies itself: a, b, a"]);
    expect(
      familyProblems([entry("a", ["b", "c"]), entry("b"), entry("c", ["b"])]),
    ).toEqual([]);
  });

  test("names an entry with no detection rule that no entry implies, and one implied that detects what an embed can set", () => {
    const detect = (rules: Record<string, string[]> = {}) => ({
      hosts: [],
      scriptUrls: [],
      cookies: [],
      storageKeys: [],
      globals: [],
      ...rules,
    });
    expect(
      familyProblems([
        {
          id: "platform",
          implies: ["part"],
          detect: detect({ cookies: ["_p"] }),
        },
        // Recognised through its platform: no rule of its own needed.
        { id: "part", detect: detect() },
        { id: "alone", detect: detect() },
        {
          id: "other",
          implies: ["leaky"],
          detect: detect({ cookies: ["_o"] }),
        },
        {
          id: "leaky",
          detect: detect({ globals: ["Shop"], hosts: ["x.test"] }),
          embed: { iframeUrls: ["https://x.test/pay/*"] },
        },
        {
          id: "other-framed",
          implies: ["framed"],
          detect: detect({ cookies: ["_f"] }),
        },
        {
          id: "framed",
          detect: detect({ cookies: ["_framed"] }),
          embed: { iframeUrls: ["https://x.test/chat/*"] },
        },
        // Outside a family an iframe and a host stay signals, as for a video.
        {
          id: "video",
          detect: detect({ hosts: ["video.test"] }),
          embed: { iframeUrls: ["https://video.test/embed/*"] },
        },
      ]),
    ).toEqual([
      "Catalog entry alone has no detect rule, and no entry implies it",
      "Catalog entry leaky detects by detect.globals, detect.hosts, embed.iframeUrls: an entry of a hosted platform's family is known by its cookies and paths, which an embed cannot set",
      "Catalog entry framed detects by embed.iframeUrls: an entry of a hosted platform's family is known by its cookies and paths, which an embed cannot set",
    ]);
  });

  test("names an entry two platforms imply: it would join their families into one", () => {
    expect(
      familyProblems([
        entry("plat-a", ["shared-part"]),
        entry("plat-b", ["shared-part", "b-part"]),
        entry("shared-part"),
        entry("b-part"),
      ]),
    ).toEqual([
      "Catalog entry shared-part is implied by two families: plat-a, plat-b",
    ]);
  });
});
