/**
 * The domain a site is on the platforms the public suffix list lacks: pure,
 * from the host and the registrable domain the caller parsed. Shared by the
 * API's rules and the scanner's product scans, so both decide which hosts
 * belong to one site alike.
 */

/**
 * Platforms that hand out a subdomain per customer and that the public suffix
 * list (including its private section) does not know: a gap in the list, not
 * a rule of ours. Each customer's name is the domain there (`a.wordpress.com`
 * and `b.wordpress.com` are two sites). Everything the list knows is handled
 * by the list (`blogspot.com`, `framer.website`, `myshopify.com`, `or.at`, …).
 * Jimdo's free addresses are `<name>.jimdosite.com` (its Website Builder) and
 * `<name>.jimdoweb.com` or, for older sites, `<name>.jimdofree.com` (Jimdo
 * Creator), as Jimdo's help names them: "Which Jimdo product am I using?"
 * (help.jimdo.com, article 26930493036700).
 */
export const PLATFORMS_MISSING_FROM_THE_LIST: ReadonlySet<string> = new Set([
  "wordpress.com",
  "squarespace.com",
  "jimdosite.com",
  "jimdoweb.com",
  "jimdofree.com",
  "weebly.com",
  "tumblr.com",
  "ghost.io",
  "substack.com",
]);

/**
 * The domain a site is: the registrable domain the caller parsed for the host
 * (`example.com` for `shop.example.com`, `example.co.uk` for
 * `www.example.co.uk`, and for a customer of a platform such as `blogspot.com`
 * or `vercel.app` the customer's own name: `shop.myshopify.com`), plus the
 * platforms the list misses. An empty registrable domain leaves the host as
 * it is.
 */
export function siteDomainFrom(
  host: string,
  registrableDomain: string,
): string {
  const name = host.toLowerCase();
  const domain = registrableDomain.toLowerCase();
  if (!domain) return name;
  if (PLATFORMS_MISSING_FROM_THE_LIST.has(domain) && name !== domain) {
    const labels = name.split(".");
    return labels.slice(-(domain.split(".").length + 1)).join(".");
  }
  return domain;
}
