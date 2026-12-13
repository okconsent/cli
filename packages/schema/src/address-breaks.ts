/**
 * Where a long address may break: a domain, a page's address or an email
 * address. The one rule for the dashboard (`Breakable`) and for HTML written as
 * strings (the emails): only after a dot, a
 * slash, a hyphen or an `@`, never inside a name, so `shop.example.com` breaks
 * as `shop.` / `example.com`, never as `example.c` / `om`. The `//` after a
 * scheme stays whole. A caller puts a break opportunity (`<wbr>`) between the
 * parts; where a part is wider than the line, it may still break inside it.
 */

/** After a dot, an `@`, a hyphen, or a slash that is not followed by another. */
const AFTER = /(?<=[.@-]|\/(?!\/))/;

/** The address in the parts between which it may break; joined, they are the address. */
export function addressParts(address: string): string[] {
  return address.split(AFTER).filter((part) => part !== "");
}
