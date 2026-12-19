/**
 * Whether our script is first: the one rule for the banner's script (its
 * console warning) and the verification (its install check, and whether a
 * platform's script that stands above ours is tracking by its load alone). The
 * install guides' "first" means first after a platform's own scripts that no
 * site can move. No Zod here, so the runtime's bundle may import it.
 */

/**
 * Shopify puts a script with this `data-source-attribution` at the very top
 * of a storefront's `<head>`, before anything a theme can place (seen on our
 * development store, 22 Nov 2026).
 */
export const SHOPIFY_EXIT_INTERSTITIAL = "shopify.exit_interstitial";

/** What a script before ours is known by, named as a script element names it. */
export interface ScriptBefore {
  /** Its `data-source-attribution`. */
  dataset?: { sourceAttribution?: string | undefined } | undefined;
  /** Its absolute address; none for an inline script. */
  src?: string | null | undefined;
  /** An inline script's text. */
  text?: string | null | undefined;
  /** Its `type` attribute; none or empty for a classic script. */
  type?: string | null | undefined;
}

/**
 * The JavaScript MIME types: a script element of one of them, whole and in any
 * case, is a classic script (the HTML standard's "prepare the script element",
 * with the list of the MIME Sniffing standard). The one list: the skill's
 * `check-install.mjs`, which cannot import it, holds a copy a test compares.
 */
export const JAVASCRIPT_TYPES: ReadonlySet<string> = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/**
 * Whether the browser runs a script element of this type as code: a classic
 * script (no type, an exactly empty one, or a JavaScript MIME type) or a
 * module. Any other type is trimmed and must match, so a blank one (" ") runs
 * nothing, as an import map, `application/json`, `application/ld+json`,
 * speculation rules, a template such as `text/javascript-template`, or a
 * script our markup holds back (`text/plain`) do not.
 */
export const runsCode = ({ type }: Pick<ScriptBefore, "type">): boolean => {
  if (type === undefined || type === null || type === "") return true;
  const name = type.trim().toLowerCase();
  return name === "module" || JAVASCRIPT_TYPES.has(name);
};

/**
 * Jimdo Creator's own files above the code of Edit Head, each by its name and
 * whole address, the file's hash the only part that varies (seen on our test
 * site, 23 Nov 2026). `at` is the file of Jimdo's statistics: that it stands
 * there is no tracking, what it sends is.
 */
const JIMDO_FILE =
  /^https:\/\/assets\.jimstatic\.com\/(ckies|cookieControl|web|at)\.js\.[\da-f]{20}\.js$/;

/**
 * Its inline scripts there that have the same text on every page, each by the
 * 32-bit hash of its whole text (djb2a, started at 0), so that no visitor
 * loads their texts; the harness's fixture has them (`jimdo-head.ts`). What
 * varies in two of them stands as one word before the hash: the hash of a
 * style file (`css.<hash>`), and the page's own settings, one object with other
 * values on every page and site, where it is strict JSON: data, which runs and
 * sends nothing. Its comment lines, its `var` and whatever else the script
 * holds are in the hash. Any other text has a chance of 1 in 859 million, and
 * only on a page that has Jimdo's two opening files by their addresses. The
 * files are never known by a hash: the check excuses a load by their address.
 */
const sameAsJimdos = ({ text }: ScriptBefore): boolean => {
  let hash = 0;
  try {
    // No text is no name either: it throws.
    for (const char of (text as string).replace(
      /css\.[\da-f]{20}|= ({.*})/,
      // Throws where the settings are no JSON; else the word each becomes.
      (_, data) => data && JSON.parse(data),
    )) {
      hash = (hash * 33) ^ char.charCodeAt(0);
    }
  } catch {}
  return [1655521345, -534781734, -790695851, 1560900680, 1282218525].includes(
    hash,
  );
};

/**
 * Which of Jimdo Creator's own files above an address is, by its name (`at`
 * for its statistics); `undefined` for any other address.
 */
export const jimdoFileName = (src: string | null | undefined) =>
  (JIMDO_FILE.exec(`${src}`) ?? [])[1];

const jimdoFile = ({ src }: ScriptBefore) => jimdoFileName(src);

/**
 * The scripts of the page's design, from Jimdo's design server, which stand
 * last of Jimdo's above the code of Edit Head (`stickyNav.js` of design 376 on
 * our test site with our code, 24 Nov 2026). They only stand before ours:
 * their load is judged as any other's (`platformFile` knows none of them).
 */
const JIMDO_DESIGN_FILE =
  /^https:\/\/api\.dmp\.jimdo-server\.com\/designs\/\d+\/versions\/[\d.]+\/assets\/js\/[\w.-]+\.js$/;

/** A script by one of Jimdo's names above. */
const namedByJimdo = (script: ScriptBefore) =>
  script.src
    ? !!jimdoFile(script) || JIMDO_DESIGN_FILE.test(script.src)
    : sameAsJimdos(script);

/** Creator opens every page's `<head>` with these two, in this order, so a page without both above ours is not Jimdo's. */
const onJimdo = (before: readonly ScriptBefore[]) =>
  /ckies.*cookieControl/.test(`${before.map(jimdoFile)}`);

/**
 * Whether a script that stands before ours is a platform's own file, named
 * above, whose load alone is no tracking: no site can move it. Never by
 * Shopify's attribute, which any script may carry: that only says what is
 * first. `before`: all the scripts that stand there.
 */
export const platformFile = (
  script: ScriptBefore,
  before: readonly ScriptBefore[],
): boolean => !!jimdoFile(script) && onJimdo(before);

/**
 * Whether a script that stands before ours in the document makes ours not
 * first: every one that runs code does, except a platform's own scripts named
 * above, which no site can move. A data block (an import map, JSON) runs
 * nothing, so it never does. `before`: all the scripts that stand there.
 */
export const countsBeforeOurs = (
  script: ScriptBefore,
  before: readonly ScriptBefore[],
): boolean =>
  runsCode(script) &&
  script.dataset?.sourceAttribution !== SHOPIFY_EXIT_INTERSTITIAL &&
  !(namedByJimdo(script) && onJimdo(before));
