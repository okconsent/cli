import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CONFIG_LIMITS, DESCRIPTION_LIMIT } from "../limits";
import { validateSiteConfig } from "./validate";

const typical = JSON.parse(
  readFileSync(new URL("../../examples/typical.json", import.meta.url), "utf8"),
);

type Path = (string | number)[];

/** A copy of the typical configuration with one value replaced. */
function withValue(path: Path, value: unknown) {
  const config = structuredClone(typical);
  let target = config;
  for (const key of path.slice(0, -1)) target = target[key];
  target[path[path.length - 1] as string | number] = value;
  return config;
}

function errorsOf(config: unknown) {
  const result = validateSiteConfig(config);
  return result.ok ? [] : result.errors;
}

const url = (length: number) =>
  `https://example.com/${"a".repeat(length - 20)}`;
const pattern = (length: number) =>
  `https://example.com/${"a".repeat(length - 20)}`;

/** Every limited text: where it is, its limit, and a value of a given length. */
const TEXTS: { path: Path; max: number; make: (length: number) => string }[] = [
  { path: ["siteId"], max: CONFIG_LIMITS.id, make: (n) => "a".repeat(n) },
  {
    path: ["services", 0, "id"],
    max: CONFIG_LIMITS.id,
    make: (n) => "a".repeat(n),
  },
  {
    path: ["services", 0, "name"],
    max: CONFIG_LIMITS.name,
    make: (n) => "x".repeat(n),
  },
  {
    path: ["services", 0, "provider", "name"],
    max: CONFIG_LIMITS.name,
    make: (n) => "x".repeat(n),
  },
  {
    path: ["services", 0, "provider", "privacyPolicyUrl"],
    max: CONFIG_LIMITS.url,
    make: url,
  },
  ...(
    ["purpose", "dataProcessed", "retention", "thirdCountryTransfer"] as const
  ).map((field) => ({
    path: ["services", 0, "disclosure", "en", field],
    max: CONFIG_LIMITS.disclosure,
    make: (n: number) => "x".repeat(n),
  })),
  {
    path: ["services", 0, "block", "resources", 0, "pattern"],
    max: CONFIG_LIMITS.url,
    make: pattern,
  },
  {
    path: ["services", 0, "block", "functions", 0, "name"],
    max: CONFIG_LIMITS.globalName,
    make: (n) => "g".repeat(n),
  },
  {
    path: ["services", 0, "block", "cookies", 0, "pattern"],
    max: CONFIG_LIMITS.keyPattern,
    make: (n) => "c".repeat(n),
  },
  {
    path: ["services", 0, "block", "network", 0, "pattern"],
    max: CONFIG_LIMITS.url,
    make: pattern,
  },
  {
    path: ["services", 0, "cleanup", "cookies", 0],
    max: CONFIG_LIMITS.keyPattern,
    make: (n) => "c".repeat(n),
  },
  {
    path: ["services", 2, "embed", "iframeUrls", 0],
    max: CONFIG_LIMITS.url,
    make: pattern,
  },
  ...(
    ["title", "acceptAll", "rejectAll", "settings", "save", "close"] as const
  ).map((field) => ({
    path: ["texts", "en", field],
    max: CONFIG_LIMITS.name,
    make: (n: number) => "x".repeat(n),
  })),
  {
    path: ["texts", "en", "description"],
    max: DESCRIPTION_LIMIT,
    make: (n) => "x".repeat(n),
  },
  {
    path: ["texts", "en", "categories", "analytics", "label"],
    max: CONFIG_LIMITS.name,
    make: (n) => "x".repeat(n),
  },
  {
    path: ["texts", "en", "categories", "analytics", "description"],
    max: CONFIG_LIMITS.text,
    make: (n) => "x".repeat(n),
  },
  {
    path: ["texts", "en", "privacyPolicyUrl"],
    max: CONFIG_LIMITS.url,
    make: url,
  },
  { path: ["texts", "en", "imprintUrl"], max: CONFIG_LIMITS.url, make: url },
  {
    path: ["storage", "cookieName"],
    max: CONFIG_LIMITS.cookieName,
    make: (n) => "c".repeat(n),
  },
  {
    path: ["ui", "theme", "fontFamily"],
    max: CONFIG_LIMITS.fontFamily,
    make: (n) => "f".repeat(n),
  },
  { path: ["records", "endpoint"], max: CONFIG_LIMITS.url, make: url },
];

const dotted = (path: Path) =>
  path.reduce<string>(
    (text, key) =>
      typeof key === "number"
        ? `${text}[${key}]`
        : text
          ? `${text}.${key}`
          : key,
    "",
  );

describe("text limits", () => {
  test.each(TEXTS.map((entry) => [dotted(entry.path), entry] as const))(
    "%s accepts its limit and refuses one more",
    (_name, { path, max, make }) => {
      expect(errorsOf(withValue(path, make(max)))).toEqual([]);
      expect(errorsOf(withValue(path, make(max + 1)))).toEqual([
        { path: dotted(path), message: expect.any(String) },
      ]);
    },
  );

  test("the length counts after trimming", () => {
    const path = ["texts", "en", "title"];
    expect(
      errorsOf(withValue(path, ` ${"x".repeat(CONFIG_LIMITS.name)} `)),
    ).toEqual([]);
  });
});

describe("list limits", () => {
  const service = (index: number) => ({
    ...structuredClone(typical.services[0]),
    id: `service-${index}`,
  });

  test("a configuration may hold 200 services and not 201", () => {
    const at = (count: number) => ({
      ...structuredClone(typical),
      services: Array.from({ length: count }, (_, i) => service(i)),
    });
    expect(errorsOf(at(CONFIG_LIMITS.services))).toEqual([]);
    expect(errorsOf(at(CONFIG_LIMITS.services + 1))).toEqual([
      { path: "services", message: expect.any(String) },
    ]);
  });

  test.each([
    [
      "block.resources",
      ["services", 0, "block", "resources"],
      { pattern: "https://example.com/*" },
    ],
    ["block.cookies", ["services", 0, "block", "cookies"], { pattern: "_c" }],
    ["cleanup.storageKeys", ["services", 0, "cleanup", "storageKeys"], "key"],
    [
      "embed.iframeUrls",
      ["services", 2, "embed", "iframeUrls"],
      "https://example.com/*",
    ],
  ] as [string, Path, unknown][])(
    "%s accepts 100 entries and refuses one more",
    (_name, path, entry) => {
      const list = (count: number) =>
        Array.from({ length: count }, () => entry);
      expect(errorsOf(withValue(path, list(CONFIG_LIMITS.rules)))).toEqual([]);
      expect(errorsOf(withValue(path, list(CONFIG_LIMITS.rules + 1)))).toEqual([
        { path: dotted(path), message: expect.any(String) },
      ]);
    },
  );
});
