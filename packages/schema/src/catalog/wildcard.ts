/**
 * What a service's patterns hold before consent: whether a pattern matches a
 * value, and which services own a value when several patterns match. The one
 * implementation of these rules (`@okconsent/schema/wildcard`), kept free of
 * Zod so that the runtime's bundle and the CLI can use it without loading it.
 */

/**
 * Matches `value` against a pattern in which `*` stands for any run of
 * characters (including none, and including `/` and `.`). The whole value must
 * match; matching is case-sensitive. A pattern without `*` is an exact match.
 */
export function matchesPattern(pattern: string, value: string): boolean {
  const parts = pattern.split("*");
  if (parts.length === 1) return value === pattern;

  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (value.length < first.length + last.length) return false;
  if (!value.startsWith(first) || !value.endsWith(last)) return false;

  let position = first.length;
  const end = value.length - last.length;
  for (const part of parts.slice(1, -1)) {
    if (part === "") continue;
    const index = value.indexOf(part, position);
    if (index === -1 || index + part.length > end) return false;
    position = index + part.length;
  }
  return true;
}

export type ResourceKind = "script" | "iframe" | "img" | "link";

/** A pattern owned by a service, and what happens to what it catches. */
export interface PatternRule {
  pattern: string;
  serviceId: string;
  /** Discarded instead of held until consent. */
  drop: boolean;
}

export interface ResourceRule extends PatternRule {
  /** Without it the rule applies to every kind; embed and network patterns name theirs. */
  kinds?: readonly ResourceKind[];
  /** Holds only an element that carries this attribute with a non-empty value. */
  requiresAttribute?: string | undefined;
}

/** An element that has attributes, as `getAttribute` reads them. */
export interface HasAttributes {
  getAttribute(name: string): string | null;
}

/**
 * Whether a resource rule holds an element with these attributes: one without
 * `requiresAttribute` always, one with it only when the element carries that
 * attribute with a non-empty value. The one predicate for the runtime's
 * blocker and the scanner's check.
 */
export function ruleHoldsElement(
  { requiresAttribute }: { requiresAttribute?: string | undefined },
  element?: HasAttributes,
): boolean {
  return (
    !requiresAttribute ||
    !!(element ? element.getAttribute(requiresAttribute) : null)
  );
}

/** Resolves a possibly relative URL the way the browser would; null if invalid. */
export function resolveUrl(raw: string, base: string): string | null {
  try {
    return new URL(raw.trim(), base).href;
  } catch {
    return null;
  }
}

/**
 * The addresses of a `srcset` (an image's, a picture's `<source>`, a preload's
 * `imagesrcset`), as the HTML specification parses it: an address runs to the
 * next whitespace, so a comma inside it stays (`/w_100,h_100/a.jpg`, a `data:`
 * URL); a comma ending it, or one after its descriptors (outside
 * parentheses), ends the candidate.
 */
export function srcsetUrls(value: string): string[] {
  const urls: string[] = [];
  let at = 0;
  while (at < value.length) {
    while (at < value.length && /[\s,]/.test(value.charAt(at))) at++;
    const start = at;
    while (at < value.length && !/\s/.test(value.charAt(at))) at++;
    let url = value.slice(start, at);
    if (url.endsWith(",")) url = url.replace(/,+$/, "");
    else {
      let depth = 0;
      while (at < value.length) {
        const char = value.charAt(at++);
        if (char === "(") depth++;
        else if (char === ")") depth = Math.max(0, depth - 1);
        else if (char === "," && depth === 0) break;
      }
    }
    if (url) urls.push(url);
  }
  return urls;
}

/** Query parameters named like a visitor's, client's, session's or device's identifier, or an ad click's. */
const TRACKING_PARAMETERS = new Set([
  "uid",
  "cid",
  "cuid",
  "userid",
  "user_id",
  "visitor",
  "visitorid",
  "visitor_id",
  "clientid",
  "client_id",
  "sessionid",
  "session_id",
  "deviceid",
  "device_id",
  "anonymousid",
  "anonymous_id",
  "fpid",
  "gclid",
  "fbclid",
  "msclkid",
]);

/**
 * Whether an address carries a parameter named like an identifier
 * (`TRACKING_PARAMETERS`, any case): a sign of tracking, the scanner's
 * `tracking-parameter` and the runtime's for an image. False for an address it
 * cannot read.
 */
export function hasTrackingParameter(url: string | URL): boolean {
  let parsed: URL;
  try {
    parsed = typeof url === "string" ? new URL(url) : url;
  } catch {
    return false;
  }
  return [...parsed.searchParams.keys()].some((name) =>
    TRACKING_PARAMETERS.has(name.toLowerCase()),
  );
}

const literalLength = (pattern: string) => pattern.replaceAll("*", "").length;

/**
 * How specific a pattern is, compared by whether it names a path (a pattern for
 * a whole origin is less specific) and then by the number of literal
 * characters. The same idea as the scanner's classification.
 */
function specificity(pattern: string): [number, number] {
  const rest = pattern.replace(/^https?:\/\/[^/]*/, "");
  const namesPath = rest.replaceAll(/[*/]/g, "") !== "";
  return [namesPath ? 1 : 0, literalLength(pattern)];
}

/** Specificity of a name pattern (cookie or storage key): its literal characters. */
export const nameSpecificity = (pattern: string): [number, number] => [
  0,
  literalLength(pattern),
];

export interface Owners {
  /** More than one means a tie: every one of them must be allowed. */
  serviceIds: string[];
  /** Only when every tied rule drops. */
  drop: boolean;
}

/**
 * The owners of a value: those of the most specific matching rule. Rules the
 * caller has filtered out are not passed in. Null when no rule matches.
 */
export function findOwners(
  rules: readonly PatternRule[],
  value: string,
  specificityOf: (pattern: string) => [number, number] = specificity,
): Owners | null {
  let best: [number, number] = [-1, -1];
  let ids: string[] = [];
  let drop = true;
  for (const rule of rules) {
    if (!matchesPattern(rule.pattern, value)) continue;
    const score = specificityOf(rule.pattern);
    const order = score[0] - best[0] || score[1] - best[1];
    if (order > 0) {
      best = score;
      ids = [rule.serviceId];
      drop = rule.drop;
    } else if (order === 0) {
      if (!ids.includes(rule.serviceId)) ids.push(rule.serviceId);
      drop = drop && rule.drop;
    }
  }
  return ids.length === 0 ? null : { serviceIds: ids, drop };
}

/**
 * The services that own a resource: those of the most specific matching rule.
 * More than one means a tie, and the element needs every one of them.
 */
export function findMatch(
  rules: readonly ResourceRule[],
  kind: ResourceKind,
  rawUrl: string,
  base: string,
  element?: HasAttributes,
): Owners | null {
  const url = resolveUrl(rawUrl, base);
  if (url === null) return null;
  return findOwners(
    rules.filter(
      (rule) =>
        (!rule.kinds || rule.kinds.includes(kind)) &&
        ruleHoldsElement(rule, element),
    ),
    url,
  );
}
