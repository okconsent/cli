import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { siteConfigJsonSchema } from "./validate";

const jsonSchemaFile = new URL(
  "../../json/site-config.schema.json",
  import.meta.url,
);

describe("committed JSON Schema", () => {
  test("is up to date (run `bun run --filter @okconsent/schema build:json`)", () => {
    const committed: unknown = JSON.parse(readFileSync(jsonSchemaFile, "utf8"));
    expect(committed).toEqual(siteConfigJsonSchema());
  });
});
