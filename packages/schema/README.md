# @okconsent/schema

Open source under the [MIT license](LICENSE) ([changelog](CHANGELOG.md)); not
published to npm yet ([release process](../../CONTRIBUTING.md#releasing)). The
published package is ES modules with type declarations, depends on Zod, and
exports the two JSON Schemas as `@okconsent/schema/site-config.schema.json`
and `/catalog-entry.schema.json`.

Zod 4 schemas, types and JSON Schemas for the two data contracts:

- **Catalog entry**: `src/catalog/`, `json/catalog-entry.schema.json`;
  `loadCatalog(dir)` reads and validates a catalog directory (Node only, the
  workspace subpath `@okconsent/schema/load-catalog`, not published)
- **Site configuration**: `src/config/`, `json/site-config.schema.json`,
  `validateSiteConfig(input)`, `siteRequiresConsent(config)`,
  `complianceWarnings(config)`. Examples in `examples/`.

- **Consent-tool signatures**: `src/consent-tools/`, subpath
  `@okconsent/schema/consent-tools`. Public data (script hosts, globals,
  cookie names, WordPress plugin slugs, npm packages) for recognising the other
  consent tools, shared by the scanner and the CLI; no dependencies. An entry
  may name a tool in another language (`names`, with `consentToolName(id,
  language)`) and mark it as one whose messages the site owner decides on
  (`ownerDecides`, with the provider and where it is switched off). How they
  are used:
  [Removing another cookie banner](https://okconsent.com/docs/remove-existing-consent-tool/).

The schema limits the number of services and the length of every text
(`CONFIG_LIMITS` in [src/limits.ts](src/limits.ts)).
After changing a schema, run `bun run --filter @okconsent/schema build:json`
(a test fails when the committed JSON Schema is stale).

## Using the types in the runtime

The runtime bundle must stay tiny and must not contain Zod. Import the types
with `import type`:

```ts
import type { SiteConfig } from "@okconsent/schema";
// or, from the module that holds nothing but types:
import type { SiteConfig } from "@okconsent/schema/types";
```

`import type` is erased at build time. `src/config/types.ts` contains only type
imports (keep it so; no test checks it). Runtime code may import values only
from the subpaths that do not use Zod, such as `@okconsent/schema/wildcard`,
`/default-theme`, `/default-texts` and `/contrast` (`contrastRatio`, the WCAG
contrast of two hex colors, and `readableOn`, black or white, whichever reads
better on a color), never from the package root or a Zod schema
(`validateSiteConfig`); validation happens in the SaaS, CLI and MCP server
before a bundle is built.

## Changing `schemaVersion`

`schemaVersion` is the literal `1`. Raise it only for a breaking change to the
configuration (a removed or renamed field, a changed meaning, a tighter type).
Additive, optional fields with defaults do not change it. Old bundles keep
working, because each bundle embeds its own configuration and the runtime
version it was built with.
