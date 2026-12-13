import { writeFileSync } from "node:fs";
import { catalogEntryJsonSchema } from "../src/catalog";
import { siteConfigJsonSchema } from "../src/config";

const outputs = [
  ["../json/catalog-entry.schema.json", catalogEntryJsonSchema()],
  ["../json/site-config.schema.json", siteConfigJsonSchema()],
] as const;

for (const [file, schema] of outputs) {
  const target = new URL(file, import.meta.url);
  writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`Wrote ${target.pathname}`);
}
