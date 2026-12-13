import { matchesPattern } from "../catalog/wildcard";
import { CONSENT_TOOLS } from "./signatures";

export const CONSENT_TOOL_SIGNAL_TYPES = [
  "url",
  "cookie",
  "storage-key",
  "global",
  "wordpress-plugin",
  "package",
  "snippet",
] as const;

export type ConsentToolSignalType = (typeof CONSENT_TOOL_SIGNAL_TYPES)[number];

/** One thing seen (a URL, cookie, ...) and the signature pattern it matched. */
export interface ConsentToolSignal {
  tool: string;
  type: ConsentToolSignalType;
  value: string;
  pattern: string;
}

/** `//host/x` is `https://host/x`; a fragment is not part of the resource. */
function normalizeUrl(url: string): string {
  const withoutFragment = url.split("#")[0] ?? url;
  return withoutFragment.startsWith("//")
    ? `https:${withoutFragment}`
    : withoutFragment;
}

/**
 * Which tools a single observation points to. `value` is a URL, cookie name,
 * storage key, global (dotted path), WordPress plugin folder, npm package name
 * or, for `snippet`, a piece of source text that may contain a snippet.
 */
export function consentToolSignals(
  type: ConsentToolSignalType,
  value: string,
): ConsentToolSignal[] {
  const signals: ConsentToolSignal[] = [];
  const add = (tool: string, pattern: string) =>
    signals.push({ tool, type, value, pattern });

  for (const tool of CONSENT_TOOLS) {
    switch (type) {
      case "url": {
        const url = normalizeUrl(value);
        const pattern = [
          ...tool.urls,
          ...tool.wordpressPlugins.map(
            (slug) => `*/wp-content/plugins/${slug}/*`,
          ),
        ].find((candidate) => matchesPattern(candidate, url));
        if (pattern) add(tool.id, pattern);
        break;
      }
      case "cookie": {
        const pattern = tool.cookies.find((p) => matchesPattern(p, value));
        if (pattern) add(tool.id, pattern);
        break;
      }
      case "storage-key": {
        const pattern = tool.storageKeys.find((p) => matchesPattern(p, value));
        if (pattern) add(tool.id, pattern);
        break;
      }
      case "global":
        if (tool.globals.includes(value)) add(tool.id, value);
        break;
      case "wordpress-plugin":
        if (tool.wordpressPlugins.includes(value)) add(tool.id, value);
        break;
      case "package":
        if (tool.packages.includes(value)) add(tool.id, value);
        break;
      case "snippet":
        for (const snippet of tool.snippets) {
          if (value.includes(snippet)) add(tool.id, snippet);
        }
        break;
    }
  }
  return signals;
}

/** The npm packages any signature names, for scanning import statements. */
export const CONSENT_TOOL_PACKAGES: readonly string[] = [
  ...new Set(CONSENT_TOOLS.flatMap((tool) => tool.packages)),
];
