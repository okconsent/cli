/**
 * Size limits of a site configuration.
 * They keep one account from making the platform build, store and serve an
 * oversized script. Each is several times the longest value in the catalog,
 * the test sites, the examples and the default texts, so a real configuration
 * never reaches one. Lengths count characters (UTF-16 code units) after
 * trimming.
 *
 * The limits bound each value, not the sum: a configuration can still be too
 * large as a whole. The API refuses drafts over its own byte cap and
 * `buildBundle` refuses a bundle over `MAX_BUNDLE_BYTES`.
 */
export const CONFIG_LIMITS = {
  /** Services in one configuration; the records endpoint assumes the same. */
  services: 200,
  /** Site and service ids. */
  id: 64,
  /** Names, titles, button labels and category labels. */
  name: 200,
  /** Category and settings descriptions (the banner's own description: `DESCRIPTION_LIMIT`). */
  text: 1000,
  /** Each field of a service's disclosure (purpose, data, retention, transfer). */
  disclosure: 2000,
  /** Links, and URL patterns (a scanned URL can be that long). */
  url: 2048,
  /** Cookie and storage key patterns. */
  keyPattern: 256,
  /** Global function names such as `posthog.identify`. */
  globalName: 128,
  /** Host patterns (a hostname is at most 253 characters). */
  hostPattern: 253,
  /** Entries in one list of rules (block, cleanup, detect, embed URLs). */
  rules: 100,
  /** The name of the platform's consent cookie. */
  cookieName: 100,
  /** CSS font stack. */
  fontFamily: 200,
  /** CSS length such as `0.5rem`. */
  cssLength: 20,
  /** Aspect ratio such as `16:9`. */
  aspectRatio: 10,
  /** CSS selector of a placeholder's box, such as `#looxReviews`. */
  selector: 256,
} as const;

/**
 * The most characters of the owner's own description in the banner
 * (`texts.<language>.description`), the short paragraph above the facts the
 * banner states itself: one limit for the schema, so for the API and the MCP
 * server, and for the Banner page's field, which says so and takes no more.
 */
export const DESCRIPTION_LIMIT = 200;

/** Validation message for a text over its limit. */
export const tooLong = (max: number): string =>
  `must be at most ${max} characters`;

/** Validation message for a list over its limit. */
export const tooMany = (max: number, what: string): string =>
  `must contain at most ${max} ${what}`;
