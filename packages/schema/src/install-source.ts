/**
 * Where an install of the site script came from. A site is created with the
 * source of the path that created it, and the snippet carries it as the query
 * parameter `src` of the
 * script address (`<CDN>/s/<site-id>.js?src=<id>`), which our own scan reads
 * when it finds the script on the site; the site keeps the first one. The
 * value names a channel or
 * platform, never a person or a page.
 *
 * This is the one list. Everything that produces a snippet picks its value
 * from here: the CLI (`cli`), the agent skill (`skill`), the MCP server
 * (`mcp`), the API (`api`), the WordPress plugin (`wordpress-plugin`), the
 * Google Tag Manager template (`gtm-template`) and the dashboard's guides (the
 * platform id). Code that cannot import this file (PHP, the Tag Manager
 * template, the skill's scripts) repeats its one value; tests compare those
 * with this list.
 */

export const INSTALL_SOURCE_PARAM = "src";

/** Install paths with a tool of their own. */
export const CHANNEL_SOURCES = [
  "cli",
  "skill",
  "mcp",
  "api",
  "wordpress-plugin",
  "gtm-template",
] as const;

/**
 * The platforms a scan can recognise (the scanner's `recognizePlatform`) that
 * have a guide and a choice in the dashboard's code task: the one list of
 * them, for the scanner, the guides and the code task.
 * A platform added here is a choice in the code task; the dashboard's type
 * check then asks for its guide.
 */
export const RECOGNIZED_PLATFORMS = [
  "wordpress",
  "shopify",
  "wix",
  "squarespace",
  "webflow",
  "framer",
  "ghost",
  "jimdo",
] as const;
export type RecognizedPlatform = (typeof RECOGNIZED_PLATFORMS)[number];

/**
 * Everything a scan can tell a site is built with: the platforms of the code
 * task, and Jimdo's Website Builder (`jimdo-website-builder`), which the scan
 * tells apart from Jimdo Creator (`jimdo`) because it takes no custom code. It
 * is no choice in the code task, which says so instead of showing a guide.
 */
export const SITE_PLATFORMS = [
  ...RECOGNIZED_PLATFORMS,
  "jimdo-website-builder",
] as const;
export type SitePlatform = (typeof SITE_PLATFORMS)[number];

/** The copy-and-paste guides of the dashboard (and of the agent skill's references). */
export const GUIDE_SOURCES = [
  "code",
  "html",
  "gtm",
  ...RECOGNIZED_PLATFORMS,
] as const;

export const INSTALL_SOURCES = [...CHANNEL_SOURCES, ...GUIDE_SOURCES] as const;
export type InstallSource = (typeof INSTALL_SOURCES)[number];

export const isInstallSource = (value: unknown): value is InstallSource =>
  typeof value === "string" &&
  (INSTALL_SOURCES as readonly string[]).includes(value);

/**
 * The script address with the install source. The address is the stable
 * `<CDN>/s/<site-id>.js` and has no query of its own.
 */
export function withInstallSource(url: string, source: InstallSource): string {
  return `${url}${url.includes("?") ? "&" : "?"}${INSTALL_SOURCE_PARAM}=${source}`;
}

/**
 * The install source a script address carries (`?src=<id>`), or null when it
 * carries none, one that is not on the list, or is no address.
 */
export function installSourceOf(url: string): InstallSource | null {
  let value: string | null;
  try {
    value = new URL(url).searchParams.get(INSTALL_SOURCE_PARAM);
  } catch {
    return null;
  }
  return isInstallSource(value) ? value : null;
}

/** The synchronous script tag for a script address. */
export const scriptTagFor = (url: string): string =>
  `<script src="${url}"></script>`;
