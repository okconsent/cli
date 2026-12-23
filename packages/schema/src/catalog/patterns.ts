import { z } from "zod";
import { CONFIG_LIMITS, tooLong } from "../limits";

export { matchesPattern } from "./wildcard";

/** URL pattern matched against the full URL, e.g. `https://example.com/a*`. */
export const urlPatternSchema = z
  .string()
  .max(CONFIG_LIMITS.url, tooLong(CONFIG_LIMITS.url))
  .regex(
    /^(https?:\/\/|\*)\S*$/,
    "must be a URL pattern without spaces, starting with http://, https:// or *",
  );

/** Host pattern: a hostname, optionally with a leading `*.` for subdomains. */
export const hostPatternSchema = z
  .string()
  .max(CONFIG_LIMITS.hostPattern, tooLong(CONFIG_LIMITS.hostPattern))
  .regex(
    /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    "must be a lowercase hostname such as example.com, optionally starting with *.",
  );

/** Cookie or storage key name, with optional `*` wildcards. */
export const namePatternSchema = z
  .string()
  .max(CONFIG_LIMITS.keyPattern, tooLong(CONFIG_LIMITS.keyPattern))
  .regex(
    /^[^\s;,=]+$/,
    "must be a name without spaces, ';', ',' or '=', with optional * wildcards",
  );

/** Global variable or function path such as `gtag` or `umami.track`. */
export const globalNameSchema = z
  .string()
  .max(CONFIG_LIMITS.globalName, tooLong(CONFIG_LIMITS.globalName))
  .regex(
    /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/,
    "must be a global name or dotted path such as gtag or umami.track",
  );

/** An element's attribute that tells its tag, such as `data-website-id`. */
export const attributeNameSchema = z
  .string()
  .max(CONFIG_LIMITS.keyPattern, tooLong(CONFIG_LIMITS.keyPattern))
  .regex(
    /^[a-z][a-z0-9-]*$/,
    "must be a lowercase attribute name such as data-website-id",
  );

export type UrlPattern = z.infer<typeof urlPatternSchema>;
export type HostPattern = z.infer<typeof hostPatternSchema>;
export type NamePattern = z.infer<typeof namePatternSchema>;
export type GlobalName = z.infer<typeof globalNameSchema>;
