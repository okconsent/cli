import { matchesPattern } from "./wildcard";

const hostOf = (address: string) => {
  try {
    return new URL(address).hostname;
  } catch {
    return "";
  }
};

/**
 * Whether one of an entry's `namedOnly` rules matches an address, as `detect`
 * matches them: a host rule (no `/`) against the address's host, a URL rule
 * against the address. The one test of "named, not held": the verification's
 * `countedCatalogIds`, the fixture check and the entry's own refinement use it.
 */
export function matchedByNamedOnly(
  rules: readonly string[],
  address: string,
): boolean {
  return rules.some((rule) =>
    matchesPattern(rule, rule.includes("/") ? address : hostOf(address)),
  );
}
