import { z } from "zod";
import { CONFIG_LIMITS, tooMany } from "../limits";
import {
  attributeNameSchema,
  globalNameSchema,
  hostPatternSchema,
  namePatternSchema,
  urlPatternSchema,
} from "./patterns";

/** A list of rules, at most `CONFIG_LIMITS.rules` long. */
function rules<T extends z.ZodType>(schema: T) {
  return z
    .array(schema)
    .max(CONFIG_LIMITS.rules, tooMany(CONFIG_LIMITS.rules, "entries"));
}

/**
 * Rule types shared by catalog entries and, later, site configuration.
 * Arrays default to empty so an entry lists only what applies.
 */

/** What happens to a blocked action: held until consent, or discarded. */
export const blockActionSchema = z.enum(["queue", "drop"]);

/** Each block rule may override the default action of its `block` section. */
export const resourceRuleSchema = z.strictObject({
  pattern: urlPatternSchema,
  action: blockActionSchema.optional(),
  /**
   * Holds an element matching `pattern` only when it carries this attribute
   * with a non-empty value: the tag's own mark, such as Umami's
   * `data-website-id` on `*` + `/script.js`, so a site's own `script.js` is
   * not held.
   */
  requiresAttribute: attributeNameSchema.optional(),
});
export const functionRuleSchema = z.strictObject({
  name: globalNameSchema,
  action: blockActionSchema.optional(),
});
export const cookieRuleSchema = z.strictObject({
  pattern: namePatternSchema,
  action: blockActionSchema.optional(),
});
export const storageKeyRuleSchema = z.strictObject({
  pattern: namePatternSchema,
  action: blockActionSchema.optional(),
});
export const networkRuleSchema = z.strictObject({
  pattern: urlPatternSchema,
  action: blockActionSchema.optional(),
});

/**
 * An entry's own signals. Empty only for an entry another entry implies,
 * recognised through its platform: the catalog checks that
 * (`familyProblems`), as it alone knows who implies whom.
 */
export const detectRulesSchema = z.strictObject({
  hosts: rules(hostPatternSchema).default([]),
  scriptUrls: rules(urlPatternSchema).default([]),
  cookies: rules(namePatternSchema).default([]),
  storageKeys: rules(namePatternSchema).default([]),
  globals: rules(globalNameSchema).default([]),
});

/**
 * The `detect` lists an embed on any page can set, which a hosted platform's
 * family may not use: its signals exist only on the site's own pages
 * (cookies for the site's domain, paths on its own hosts, which the scan
 * checks, and script URLs of a host it names).
 */
export const EMBEDDABLE_DETECT = ["globals", "storageKeys", "hosts"] as const;

/**
 * Whether a URL pattern names a path narrow enough to stand for one service's
 * default file on any host, such as `/script.js` or `/api/send`: apart from a
 * trailing `?*` it ends with a literal character, and its last segment starts
 * with at least three. A `*` in the last segment also matches `/`, so such a
 * segment needs a literal folder before it (`/js/pa-*.js`, not `/wp-*.js`).
 * `*.js`, `/api/*`, `/a*.js` or `/sta*.js` would match much of the web.
 *
 * One more case names a vendor's script by the id its query carries, such as
 * Google's tag on a tagging server (`*\/gtag/js?id=G-*`): before the `?`, a
 * path without `*` apart from the host part, with a literal folder before its
 * last segment (`/gtag/js`); after it, a literal `name=` with at least one
 * literal character of its value, then only a trailing `*`.
 */
export function namesNarrowPath(pattern: string): boolean {
  if (namesPathWithQueryPrefix(pattern)) return true;
  const rest = pattern.replace(/^https?:\/\//, "").replace(/\?\*$/, "");
  const segments = rest.split("/");
  const last = segments.at(-1) ?? "";
  if (segments.length < 2 || rest.endsWith("*")) return false;
  if (!/^[^*?#/]{3}/.test(last)) return false;
  const parent = segments.at(-2) ?? "";
  return !last.includes("*") || (parent !== "" && !parent.includes("*"));
}

/** `namesNarrowPath`'s case of a literal path with a literal query prefix. */
function namesPathWithQueryPrefix(pattern: string): boolean {
  const rest = pattern.replace(/^https?:\/\//, "");
  const at = rest.indexOf("?");
  if (at < 0) return false;
  const [, ...path] = rest.slice(0, at).split("/");
  return (
    path.length >= 2 &&
    path.every((segment) => /^[^*?#]+$/.test(segment)) &&
    /^[^*?#&=]+=[^*?#&=]+\*$/.test(rest.slice(at + 1))
  );
}

/** The message for a `corroborated.scriptUrls` pattern of an entry held by address that `namesNarrowPath` refuses. */
export const NARROW_PATH_MESSAGE =
  "must name a path: apart from a trailing ?*, it ends with a literal character, its last /-segment starts with at least 3 literal characters, and a last segment with a * has a literal folder before it, such as */script.js or */js/pa-*.js; or a literal folder and last segment followed by a literal query prefix name=value and a trailing *, such as */gtag/js?id=G-*";

/**
 * Whether a URL pattern names one host, without a wildcard, and a literal
 * first path segment on it, such as `https://cdn.example.com/shop/*`, or that
 * segment alone with any query (`https://log.example.com/pa?*`): a part of a
 * host other companies serve from too. The whole host is a host rule, and a
 * first segment with a wildcard (`/*.js`, `/e*`, `/*\/assets/*`) would claim
 * the other companies' folders as well; the API holds what is left of such a
 * host by the same first segment (`sharedHostHolding`).
 */
export function namesHostPath(pattern: string): boolean {
  return /^https?:\/\/[^/*?]+\/[^/*?]+(\/|\?|$)/.test(pattern);
}

/**
 * Whether a URL pattern names a host (`https://cdn.matomo.cloud/*`,
 * `https://plausible.io/js/*`, `*\/\/bat.bing.com/bat.js*`, a wildcard
 * subdomain as `https://*-assets.i.posthog.com/static/*`), so it matches only
 * there, or names a file on whatever host serves it (`*\/matomo.js`, or
 * `https://*\/x`, whose host is only a wildcard). The scanner decides by it
 * which first-tier rules are the vendor's address and which of a platform's
 * rules count only on the site's own hosts.
 */
export function namesHost(pattern: string): boolean {
  const authority = /^(?:[a-z][a-z0-9+.-]*:|\*)?\/\/([^/?#]*)/i.exec(
    pattern,
  )?.[1];
  return (
    authority !== undefined && /[^*.]/.test(authority.replace(/:[\d*]+$/, ""))
  );
}

/** The message for a `corroborated.scriptUrls` pattern of an entry that holds nothing by address that `namesHostPath` refuses. */
export const HOST_PATH_MESSAGE =
  "must name its host and a literal first path segment on it, such as https://cdn.example.com/shop/* or https://log.example.com/pa?*: an entry that holds nothing by address takes no default file name on any host and no folder of the host it does not name";

/**
 * Rules too generic to recognise a service alone, such as a default file name
 * (`script.js`) on any server, or a host other sites embed too. They count
 * only on a scan where a `detect` or `embed.iframeUrls` rule of the same entry
 * (or of its family) matched. Which `scriptUrls` an entry may have depends on
 * how it holds (`holdsByAddress`), so the entry checks them.
 */
export const corroboratedRulesSchema = z
  .strictObject({
    hosts: rules(hostPatternSchema).default([]),
    scriptUrls: rules(urlPatternSchema).default([]),
  })
  .refine(
    (rules) => rules.hosts.length + rules.scriptUrls.length > 0,
    "must contain at least one rule",
  );

export const blockRulesSchema = z.strictObject({
  /** Default for every rule that has no `action` of its own. */
  action: blockActionSchema.default("queue"),
  /** Scripts, iframes, images and stylesheets by URL. */
  resources: rules(resourceRuleSchema).default([]),
  /** Global functions the runtime wraps, such as `gtag`. */
  functions: rules(functionRuleSchema).default([]),
  cookies: rules(cookieRuleSchema).default([]),
  storageKeys: rules(storageKeyRuleSchema).default([]),
  /** Requests made through fetch, XHR, sendBeacon or pixel images. */
  network: rules(networkRuleSchema).default([]),
});

export const cleanupRulesSchema = z.strictObject({
  cookies: rules(namePatternSchema).default([]),
  storageKeys: rules(namePatternSchema).default([]),
});

export type BlockAction = z.infer<typeof blockActionSchema>;
export type ResourceRule = z.infer<typeof resourceRuleSchema>;
export type FunctionRule = z.infer<typeof functionRuleSchema>;
export type CookieRule = z.infer<typeof cookieRuleSchema>;
export type StorageKeyRule = z.infer<typeof storageKeyRuleSchema>;
export type NetworkRule = z.infer<typeof networkRuleSchema>;
export type DetectRules = z.infer<typeof detectRulesSchema>;
export type CorroboratedRules = z.infer<typeof corroboratedRulesSchema>;
export type BlockRules = z.infer<typeof blockRulesSchema>;
export type CleanupRules = z.infer<typeof cleanupRulesSchema>;
