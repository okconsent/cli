import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { type CatalogEntry, validateCatalogEntry } from "./entry";
import { familyProblems, repeatedInterfaces } from "./family";
import { proposeWithProblems } from "./propose-with";

/**
 * Reads and validates every `*.json` file directly in `dir` (not `fixtures/`
 * or `drafts/`), sorted by id. Throws on the first invalid file, naming it,
 * on a file whose name is not its entry's id, on an `implies` that names
 * no entry, names an entry another platform implies, or leads back to its
 * entry (`familyProblems`), on a second entry handed to a platform's
 * purpose (`repeatedInterfaces`), and on a `proposeWith` that names no entry
 * (`proposeWithProblems`). Node only: the
 * workspace subpath `@okconsent/schema/load-catalog`, not published.
 */
export function loadCatalog(dir: string): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  for (const file of files) {
    const result = validateCatalogEntry(
      JSON.parse(readFileSync(path.join(dir, file), "utf8")),
    );
    if (!result.ok) {
      const lines = result.errors.map((e) => `${e.path}: ${e.message}`);
      throw new Error(`Invalid catalog entry ${file}:\n${lines.join("\n")}`);
    }
    if (`${result.value.id}.json` !== file) {
      throw new Error(`Catalog entry ${file} has id "${result.value.id}"`);
    }
    entries.push(result.value);
  }
  const [problem] = [
    ...familyProblems(entries),
    ...repeatedInterfaces(entries).map(
      ({ index, first, type, purpose }) =>
        `Catalog entry ${entries[index]?.id} is handed to ${type}'s purpose "${purpose}", as ${first} is: one entry per platform and purpose`,
    ),
    ...proposeWithProblems(entries),
  ];
  if (problem) throw new Error(problem);
  return entries.sort((a, b) => a.id.localeCompare(b.id));
}
