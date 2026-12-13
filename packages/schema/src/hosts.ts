/**
 * Whether a host lies under a site's domains: the one rule for the platform's
 * access to a site's addresses, its scan targets and its domain verification
 * (the API), and for the domains a site is configured with in the scanner
 * (`isFirstPartyHost`). Strict on purpose: a site's registrable domain would
 * let another customer of the same shared platform pass.
 */

const bare = (name: string) => name.toLowerCase().replace(/^\./, "");

/**
 * Whether `host` is one of `domains` or a subdomain of one, by whole labels:
 * `www.example.com` lies under `example.com`, `badexample.com` does not, and
 * neither does another customer of a shared platform (`tracker.myshopify.com`
 * under `shop.myshopify.com`). Case does not matter, and a leading dot, as a
 * cookie's domain has, is removed, on both sides. An empty domain takes in
 * nothing.
 */
export function hostBelongsTo(
  host: string,
  domains: readonly string[],
): boolean {
  const name = bare(host);
  return domains.some((domain) => {
    const own = bare(domain);
    return own !== "" && (name === own || name.endsWith(`.${own}`));
  });
}
