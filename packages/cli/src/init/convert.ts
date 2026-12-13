/**
 * Turns the tags of services that need consent into the runtime's explicit
 * markup, so that no browser requests them before the visitor decided.
 *
 * A tag the page's HTML carries (`<script src>`, `<iframe>`, `<img>`,
 * `<link rel="stylesheet">`) is fetched by the browser's preload scanner
 * before any script, ours included, can stop it, and the fetch hands the
 * visitor's IP address to the third party. Markup the runtime knows is inert
 * until consent: the address waits in `data-okc-src` (`data-okc-href` for a
 * stylesheet), the script gets `type="text/plain"` with its original type in
 * `data-okc-type`, and `data-okc-service` names the services.
 *
 * Which tags: those whose address the site's configuration assigns to
 * services that all need consent, with the runtime's own matching (the most
 * specific pattern wins, the kinds of element a pattern covers). Anything
 * else that looks related is reported and left as it is. Nothing is parsed
 * beyond the opening tags, and a tag that already carries `data-okc-service`
 * is not touched, so a second run changes nothing.
 */

import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  findMatch,
  matchesPattern,
  type Owners,
  type ResourceKind,
  type ResourceRule,
} from "@okconsent/schema/wildcard";
import { COMPONENTS, MAX_FILE_BYTES, SCRIPTS, TEMPLATES } from "./file-kinds";
import { walk } from "./frameworks";
import { maskComments } from "./head";
import { heldBackAction } from "./inline-actions";
import { openingTagEnd } from "./tags";

// --- the services ------------------------------------------------------------

type Kind = ResourceKind;

/** What `init` reads of a configured service. */
export interface TagService {
  id: string;
  requiresConsent: boolean;
  /** `block.resources`: any element. */
  resources: string[];
  /** `embed.iframeUrls`: iframes. */
  iframeUrls: string[];
  /** `block.network`: pixels (images); `drop` pixels are never loaded. */
  network: { pattern: string; drop: boolean }[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** The services of a site configuration (as the API returns it); read defensively. */
export function tagServices(config: unknown): TagService[] {
  if (!isRecord(config) || !Array.isArray(config.services)) return [];
  const services: TagService[] = [];
  for (const service of config.services) {
    if (!isRecord(service) || typeof service.id !== "string") continue;
    const block = isRecord(service.block) ? service.block : {};
    const fallback = block.action === "drop";
    const patterns = (list: unknown) =>
      Array.isArray(list)
        ? list.flatMap((rule) =>
            isRecord(rule) && typeof rule.pattern === "string"
              ? [{ pattern: rule.pattern, action: rule.action }]
              : [],
          )
        : [];
    services.push({
      id: service.id,
      requiresConsent: service.requiresConsent === true,
      resources: patterns(block.resources).map((rule) => rule.pattern),
      iframeUrls: isRecord(service.embed)
        ? strings(service.embed.iframeUrls)
        : [],
      network: patterns(block.network).map((rule) => ({
        pattern: rule.pattern,
        drop:
          (rule.action === undefined ? fallback : rule.action === "drop") ===
          true,
      })),
    });
  }
  return services;
}

// --- matching: the runtime's (`@okconsent/schema/wildcard`) ---------------------

export type Rule = ResourceRule;

export function buildRules(services: readonly TagService[]): Rule[] {
  const rules: Rule[] = [];
  for (const service of services) {
    for (const pattern of service.resources) {
      rules.push({ pattern, serviceId: service.id, drop: false });
    }
    for (const pattern of service.iframeUrls) {
      rules.push({
        pattern,
        serviceId: service.id,
        drop: false,
        kinds: ["iframe"],
      });
    }
    for (const { pattern, drop } of service.network) {
      rules.push({ pattern, serviceId: service.id, drop, kinds: ["img"] });
    }
  }
  return rules;
}

/**
 * The services of the most specific matching rule (several on a tie); null
 * when none matches. A relative address resolves against a page of no site.
 */
export const findOwners = (
  rules: readonly Rule[],
  kind: Kind,
  rawUrl: string,
): Owners | null => findMatch(rules, kind, rawUrl, "https://page.invalid/");

// --- results -----------------------------------------------------------------

type ConvertedElement =
  | "script"
  | "iframe"
  | "img"
  | "stylesheet"
  /** Next.js components rendered through a `ConsentGate` (`next-gate.ts`). */
  | "Script"
  | "GoogleTagManager"
  | "GoogleAnalytics";

/** A tag that was turned into explicit markup. */
export interface TagConversion {
  /** Path relative to the project root, with `/`. */
  file: string;
  line: number;
  element: ConvertedElement;
  /** The address as written in the file. */
  url: string;
  /** The services that hold it back until consent. */
  services: string[];
}

type LeftReason =
  /** Inside `<noscript>`: only loads with JavaScript off. */
  | "noscript"
  /** A `preload`, `prefetch`, `preconnect` or `dns-prefetch` hint to the host. */
  | "hint"
  /** A framework component (`next/script`'s `<Script>`, `@next/third-parties`) loads it. */
  | "component"
  /** The address is built when the page is rendered. */
  | "dynamic-url"
  /** The address belongs to services of which not all need consent. */
  | "ambiguous"
  /** A pixel the configuration drops for good. */
  | "dropped"
  /** An image with `srcset`: the browser picks another address. */
  | "srcset"
  /** The script is typed `text/plain` by something else, or its type is an expression. */
  | "script-type"
  /**
   * A synchronous `<script src>` directly followed by an inline script: held
   * back, it would run after the inline script that uses it.
   */
  | "dependent-inline"
  /** An `<img>` inside `<picture>`: a `<source srcset>` may be requested instead. */
  | "picture"
  /** The address is unquoted or in escaped quotes in a source file, where adding attributes could break the code. */
  | "unquoted-url"
  /** A head entry in a TypeScript source, whose types reject the explicit markup. */
  | "typed-source";

/** A tag of a service that needs consent which `init` did not change, and why. */
export interface TagLeftover {
  file: string;
  line: number;
  element: string;
  url: string;
  reason: LeftReason;
  services: string[];
  /** What to do about it. */
  detail: string;
}

export interface SourceResult {
  content: string;
  converted: TagConversion[];
  notConverted: TagLeftover[];
}

// --- reading a tag --------------------------------------------------------------

interface Attribute {
  /** Lower case. */
  name: string;
  nameStart: number;
  /** Text of a string literal (`"…"`, `'…'`, `{"…"}`, a bare word); null for an expression. */
  literal: string | null;
  /** How the value is written: in quotes, as `{…}`, bare, or not at all (a flag). */
  kind: "quoted" | "expression" | "bare" | "flag";
  /** The quote character of a quoted value; empty otherwise. */
  quote: '"' | "'" | "";
  /**
   * An expression that starts with a string or template literal (`{"https://x/" + id}`,
   * `` {`https://x/${id}`} ``): the literal part before what is built at render time.
   */
  prefix?: string;
}

function skipBraces(text: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index++;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "{") {
      depth++;
    } else if (char === "}" && --depth === 0) {
      return index + 1;
    }
  }
  return text.length;
}

const EXPRESSION_STRING = /^\{\s*(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)\s*\}$/;
/** The start of an expression that builds a string: `` `https://x/${…}` ``, `"https://x/" + …`. */
const EXPRESSION_PREFIX =
  /^\{\s*(?:`([^`$]*)\$\{|"([^"]*)"\s*\+|'([^']*)'\s*\+)/;

export type { Attribute };

/** The attributes of an opening tag; `from` is just past the tag name. */
export function readAttributes(tag: string, from: number): Attribute[] {
  const attributes: Attribute[] = [];
  let index = from;
  while (index < tag.length) {
    const char = tag[index] ?? "";
    // The first `>` between attributes ends the tag (quotes and braces are
    // skipped with their values): never read on into a later tag.
    if (char === ">") break;
    if (/\s/.test(char) || char === "/") {
      index++;
      continue;
    }
    // A spread or other expression between attributes.
    if (char === "{") {
      index = skipBraces(tag, index);
      continue;
    }
    const nameStart = index;
    while (
      index < tag.length &&
      !/[\s=>]/.test(tag[index] ?? "") &&
      !(tag[index] === "/" && tag[index + 1] === ">")
    ) {
      index++;
    }
    const name = tag.slice(nameStart, index).toLowerCase();
    let after = index;
    while (/\s/.test(tag[after] ?? "x")) after++;
    if (tag[after] !== "=") {
      attributes.push({
        name,
        nameStart,
        literal: "",
        kind: "flag",
        quote: "",
      });
      continue;
    }
    after++;
    while (/\s/.test(tag[after] ?? "x")) after++;
    const open = tag[after] ?? "";
    if (open === '"' || open === "'") {
      const close = tag.indexOf(open, after + 1);
      const end = close === -1 ? tag.length : close;
      attributes.push({
        name,
        nameStart,
        literal: tag.slice(after + 1, end),
        kind: "quoted",
        quote: open,
      });
      index = end + 1;
    } else if (open === "{") {
      const end = skipBraces(tag, after);
      const text = tag.slice(after, end);
      const match = EXPRESSION_STRING.exec(text);
      const built = match ? null : EXPRESSION_PREFIX.exec(text);
      attributes.push({
        name,
        nameStart,
        literal: match ? (match[1] ?? match[2] ?? match[3] ?? "") : null,
        kind: "expression",
        quote: "",
        ...(built ? { prefix: built[1] ?? built[2] ?? built[3] ?? "" } : {}),
      });
      index = end;
    } else {
      const start = after;
      while (after < tag.length && !/[\s>]/.test(tag[after] ?? "")) after++;
      attributes.push({
        name,
        nameStart,
        literal: tag.slice(start, after),
        kind: "bare",
        quote: "",
      });
      index = after;
    }
  }
  return attributes;
}

/** An address as the browser reads it, or the part before what is built at render time. */
export function addressOf(
  attribute: Attribute,
): { url: string } | { prefix: string } {
  const literal = attribute.literal;
  if (literal === null) return { prefix: attribute.prefix ?? "" };
  // `"<script src='https://x/?id=" + id + "'>"`: a string being put together in code.
  const dynamic = /[{}<>]|["'`]\s*\+|\+\s*["'`]/.exec(literal);
  if (dynamic) return { prefix: literal.slice(0, dynamic.index) };
  return { url: literal.trim().replaceAll(/&amp;|&#0*38;/gi, "&") };
}

/**
 * Whether the start of a built address names a host that a rule of a service
 * that needs consent covers: then the tag may belong to it and is reported.
 */
export function couldMatch(rules: readonly Rule[], prefix: string): boolean {
  const start = /^https?:\/\/([^/?#]+)(\/.*)$/.exec(
    prefix.trim().replace(/^\/\//, "https://"),
  );
  if (!start) return false;
  const [, host = "", path = ""] = start;
  return rules.some((rule) => {
    const parts = /^https?:\/\/([^/]*)(.*)$/.exec(rule.pattern);
    if (!parts || !matchesPattern(parts[1] ?? "", host)) return false;
    const known = (parts[2] ?? "").split("*")[0] ?? "";
    return known.startsWith(path) || path.startsWith(known);
  });
}

const HINT_RELS = [
  "preload",
  "prefetch",
  "modulepreload",
  "prerender",
  "preconnect",
  "dns-prefetch",
];

export const lineOf = (source: string, offset: number) =>
  source.slice(0, offset).split("\n").length;

/**
 * The content ranges of `<ConsentGate>…</ConsentGate>` (Next.js): what stands
 * inside renders only after consent, so nothing is left to convert there.
 */
export function gateRanges(
  masked: string,
  source: string = masked,
): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const open: number[] = [];
  // A tag counts when it starts outside a comment (`masked`); where it ends is
  // read from `source`, which a comment's blanking cannot have shortened.
  for (const found of masked.matchAll(/<(\/?)ConsentGate(?=[\s/>])/g)) {
    if (found[1]) {
      const from = open.pop();
      if (from !== undefined) ranges.push([from, found.index]);
      continue;
    }
    const end = openingTagEnd(source, found.index);
    if (end !== -1 && source[end - 2] !== "/") open.push(end);
  }
  return ranges;
}

/** A page of the Pages Router: Next writes no preload for what it loads. */
export const isPagesRouterFile = (file: string) =>
  /^(?:src\/)?pages\//.test(file);

/**
 * Ranges of `<name>…</name>`, found from the opening tag (so that a
 * self-closing `<noscript … />` of JSX is empty and swallows nothing).
 */
function elementRanges(
  masked: string,
  source: string,
  name: string,
): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const opening = new RegExp(`<${name}(?=[\\s/>])`, "gi");
  const closing = new RegExp(`</${name}\\s*>`, "gi");
  for (const open of masked.matchAll(opening)) {
    const end = openingTagEnd(source, open.index);
    if (end === -1 || source[end - 2] === "/") continue;
    // The closing tag is read from the source; one inside a comment is no end.
    closing.lastIndex = end;
    let close = closing.exec(source);
    while (close && masked[close.index] !== "<") close = closing.exec(source);
    ranges.push([open.index, close ? close.index : source.length]);
  }
  return ranges;
}

/** Ranges of `<noscript>…</noscript>`, where the HTML parser reads text when scripting is on. */
const noscriptRanges = (masked: string, source: string) =>
  elementRanges(masked, source, "noscript");

// --- comments -----------------------------------------------------------------

const JS_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
]);

/** Where a `//` comment ends: at the line, at `</script` (the HTML parser ends the script there) or at `?>` (PHP). */
const LINE_COMMENT_END = /[\r\n]|<\/script|\?>/gi;

/** Past the string that starts at `from`; one that runs into the end of its line ends there. */
function skipQuoted(text: string, from: number, to: number): number {
  const quote = text[from];
  for (let index = from + 1; index < to; index++) {
    const char = text[index];
    if (char === "\\") index++;
    else if (char === quote) return index + 1;
    else if (char === "\n") return index;
  }
  return to;
}

/** Past the `}` that closes the `${` before `from`, strings and templates inside skipped. */
function skipPlaceholder(text: string, from: number, to: number): number {
  let depth = 1;
  for (let index = from; index < to; index++) {
    const char = text[index];
    if (char === '"' || char === "'") index = skipQuoted(text, index, to) - 1;
    else if (char === "`") index = skipTemplate(text, index, to) - 1;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return index + 1;
  }
  return to;
}

/** Past the template literal that starts at `from`; one never closed is taken for a stray backtick. */
function skipTemplate(text: string, from: number, to: number): number {
  for (let index = from + 1; index < to; index++) {
    const char = text[index];
    if (char === "\\") index++;
    else if (char === "`") return index + 1;
    else if (char === "$" && text[index + 1] === "{") {
      index = skipPlaceholder(text, index + 2, to) - 1;
    }
  }
  return from + 1;
}

/**
 * Marks the comments of JavaScript-like code in `text[from, to)`. Strings and
 * template literals are skipped, so `"a // b"` and `"/*"` hold no comment. It
 * errs towards reading too few comments: a block comment is one that closes
 * in range, and a `//` is one when only whitespace or `;`, `{` or `}` comes
 * before it on its line (so `<p>1 // 2</p>`, `https://` and a regular
 * expression are not).
 */
function scanCode(
  text: string,
  from: number,
  to: number,
  mark: (start: number, end: number) => void,
) {
  /** The last character on the line that is not whitespace; empty at its start. */
  let before = "";
  for (let index = from; index < to; ) {
    const char = text[index] ?? "";
    if (char === "\n") {
      before = "";
    } else if (char === '"' || char === "'") {
      index = skipQuoted(text, index, to);
      before = char;
      continue;
    } else if (char === "`") {
      index = skipTemplate(text, index, to);
      before = char;
      continue;
    } else if (char === "/" && text[index + 1] === "/") {
      if (before === "" || before === ";" || before === "{" || before === "}") {
        LINE_COMMENT_END.lastIndex = index + 2;
        const found = LINE_COMMENT_END.exec(text);
        const end = found && found.index < to ? found.index : to;
        mark(index, end);
        index = end;
        continue;
      }
    } else if (char === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      if (close !== -1 && close + 2 <= to) {
        mark(index, close + 2);
        index = close + 2;
        continue;
      }
    }
    if (!/\s/.test(char)) before = char;
    index++;
  }
}

/** The types of a `<script>` whose content is JavaScript (or what is compiled to it). */
const JS_SCRIPT_TYPE = /^$|javascript|ecmascript|module|babel|jsx|typescript/i;

/**
 * The source with its comments blanked (same length, newlines kept), to tell
 * whether a tag STARTS inside one; nothing else may be read from it, because
 * what ends a tag, a script or an element is read from the source itself.
 *
 * What counts as a comment depends on where it stands: HTML comments anywhere;
 * `//` and block comments only where the text is code: a JavaScript or
 * TypeScript file, the content of a `<script>`, the front matter of an Astro
 * file, a `<?php` block (where `?>` ends a `//` comment). In markup, text,
 * attributes and CSS (`url(//fonts…)`) they are not comments, except the block
 * comment in braces that JSX-like templates have. Without `file` the text is
 * taken for a JavaScript file (the Next.js gate reads components).
 */
export function maskAllComments(
  source: string,
  file = "component.tsx",
): string {
  const text = maskComments(source);
  const marked: Array<[number, number]> = [];
  const mark = (start: number, end: number) => marked.push([start, end]);
  const extension = extname(file).toLowerCase();

  if (JS_EXTENSIONS.has(extension)) {
    scanCode(text, 0, text.length, mark);
  } else {
    if (extension === ".astro") {
      const front = /^---[ \t]*\r?\n[\s\S]*?\r?\n---/.exec(text);
      if (front) scanCode(text, 0, front[0].length, mark);
    }
    for (const open of text.matchAll(/<script(?=[\s/>])/gi)) {
      const end = openingTagEnd(text, open.index);
      if (end === -1 || text[end - 2] === "/") continue;
      const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(
        text.slice(open.index, end),
      )?.[1];
      if (!JS_SCRIPT_TYPE.test(type ?? "")) continue;
      const close = /<\/script/i.exec(text.slice(end));
      scanCode(text, end, close ? end + close.index : text.length, mark);
    }
    for (const open of text.matchAll(/<\?(?:php\b|=)?/gi)) {
      const from = open.index + open[0].length;
      const close = text.indexOf("?>", from);
      scanCode(text, from, close === -1 ? text.length : close, mark);
    }
    for (const found of text.matchAll(
      /\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g,
    )) {
      mark(found.index, found.index + found[0].length);
    }
  }

  const blanked = text.split("");
  for (const [start, end] of marked) {
    for (let index = start; index < end; index++) {
      if (blanked[index] !== "\n" && blanked[index] !== "\r") {
        blanked[index] = " ";
      }
    }
  }
  return blanked.join("");
}

/** Whether a TypeScript compiler reads the file: head entries in it are typed. */
function isTypedSource(file: string, source: string): boolean {
  const extension = extname(file).toLowerCase();
  if ([".ts", ".mts", ".cts", ".tsx"].includes(extension)) return true;
  if (extension === ".astro") return true;
  return (
    [".vue", ".svelte"].includes(extension) &&
    /<script[^>]*\blang\s*=\s*["']?ts\b/i.test(source)
  );
}

const OPENING = /<(script|iframe|img|link)(?=[\s/>])/gi;

interface Edit {
  at: number;
  remove: number;
  insert: string;
}

type Judgement =
  | { ids: string[] }
  | { ids: string[]; reason: LeftReason; detail: string }
  | null;

// --- head entries written as objects -----------------------------------------
//
// Nuxt/unhead (`app.head.script`, `useHead`) and Remix/React Router (`links`)
// describe tags as objects that the framework renders into the HTML:
//
//   { src: "https://…/script.js", defer: true }            in `script: [ … ]`
//   { rel: "stylesheet", href: "https://…/css" }
//
// Only flat objects of literals are read, so what is rewritten is exactly the
// descriptor and nothing around it.

const FLAT_OBJECT =
  /^\{(?:\s*(?:"[\w:-]+"|'[\w:-]+'|[\w$]+)\s*:\s*(?:"[^"\n\\]*"|'[^'\n\\]*'|true|false|-?\d+|[\w$.]+)\s*,?)+\s*\}$/;
const PROPERTY =
  /(?:"([\w:-]+)"|'([\w:-]+)'|([\w$]+))\s*:\s*("[^"\n]*"|'[^'\n]*'|[^,}\s]+)/g;
const URL_KEY = /(?:"(?:src|href)"|'(?:src|href)'|\b(?:src|href))\s*:\s*["']/g;

interface Property {
  key: string;
  /** Start of the key, and its length with quotes, relative to the object. */
  at: number;
  length: number;
  /** The string a literal holds; null for a number, a boolean or a name. */
  literal: string | null;
}

/** The innermost `{ … }` around `at`, found without reading strings. */
function enclosingObject(
  source: string,
  at: number,
): { start: number; end: number } | null {
  const limit = 2000;
  let depth = 0;
  let start = -1;
  for (let index = at; index >= 0 && at - index < limit; index--) {
    const char = source[index];
    if (char === "}") depth++;
    else if (char === "{") {
      if (depth === 0) {
        start = index;
        break;
      }
      depth--;
    }
  }
  if (start === -1) return null;
  depth = 0;
  for (
    let index = start;
    index < source.length && index - start < limit;
    index++
  ) {
    const char = source[index];
    if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return { start, end: index + 1 };
  }
  return null;
}

function properties(text: string): Property[] {
  return [...text.matchAll(PROPERTY)].map((match) => {
    const key = match[1] ?? match[2] ?? match[3] ?? "";
    const quoted = match[1] !== undefined || match[2] !== undefined;
    const value = match[4] ?? "";
    return {
      key,
      at: match.index,
      length: key.length + (quoted ? 2 : 0),
      literal: /^["']/.test(value) ? value.slice(1, -1) : null,
    };
  });
}

/** What stands before an entry of an array of flat objects: the `[` and the entries before it. */
const LIST_ENTRY = /\[(?:\s*\{[^{}]*\}\s*,)*\s*$/;
const SCRIPT_LIST_ENTRY =
  /\b["']?script["']?\s*:\s*\[(?:\s*\{[^{}]*\}\s*,)*\s*$/;

/** What to do by hand with a head entry whose types reject the explicit markup. */
const TYPED_ENTRY_ADVICE = (script: boolean, ids: string[]) =>
  `The file is TypeScript, and the type of this head entry rejects the explicit markup (${
    script
      ? 'type: "text/plain"'
      : "a stylesheet without href, or the data-okc-service attribute"
  }), so init left it. Write it by hand as ${
    script
      ? `{ type: "text/plain", "data-okc-service": "${ids.join(" ")}", "data-okc-src": "<address>" }`
      : `{ rel: "stylesheet", "data-okc-service": "${ids.join(" ")}", "data-okc-href": "<address>" }`
  } with a cast (as never), or render the tag as markup in a template, or move the entry to a JavaScript file.`;

/** A script another consent tool typed text/plain: OKConsent's markup by hand, or delete it. */
const heldBack = (ids: string[], entry: boolean) =>
  heldBackAction({
    element: "script",
    textPlain: true,
    service: ids,
    address: "src",
    realType: "unknown",
    entry,
  });

function convertDescriptors(
  source: string,
  masked: string,
  file: string,
  judge: (kind: Kind, url: string) => Judgement,
  out: {
    edits: Edit[];
    converted: TagConversion[];
    notConverted: TagLeftover[];
    track(item: { line: number }, offset: number): void;
  },
) {
  const typed = isTypedSource(file, source);
  const seen = new Set<number>();
  for (const found of masked.matchAll(URL_KEY)) {
    const object = enclosingObject(masked, found.index);
    if (!object || seen.has(object.start)) continue;
    seen.add(object.start);
    const text = source.slice(object.start, object.end);
    if (!FLAT_OBJECT.test(text)) continue;
    const props = properties(text);
    const get = (key: string) => props.find((prop) => prop.key === key);
    if (get("data-okc-service")) continue;

    // A stylesheet entry stands in a list (`link: [ … ]`, what `links()` returns).
    const before = masked.slice(Math.max(0, object.start - 2000), object.start);
    const stylesheet =
      get("rel")?.literal?.trim().toLowerCase() === "stylesheet" &&
      get("href")?.literal != null &&
      LIST_ENTRY.test(before);
    const script = !stylesheet && SCRIPT_LIST_ENTRY.test(before);
    const urlProperty = stylesheet
      ? get("href")
      : script
        ? get("src")
        : undefined;
    const url = urlProperty?.literal?.trim();
    if (!urlProperty || !url) continue;

    const verdict = judge(stylesheet ? "link" : "script", url);
    if (!verdict) continue;
    const left = (reason: LeftReason, detail: string) => {
      const item: TagLeftover = {
        file,
        line: 0,
        element: stylesheet ? "link" : "script",
        url,
        reason,
        services: verdict.ids,
        detail,
      };
      out.notConverted.push(item);
      out.track(item, object.start);
    };
    if ("reason" in verdict) {
      left(verdict.reason, verdict.detail);
      continue;
    }
    if (typed) {
      left("typed-source", TYPED_ENTRY_ADVICE(script, verdict.ids));
      continue;
    }

    const attach = [`"data-okc-service": "${verdict.ids.join(" ")}"`];
    const edits: Edit[] = [
      {
        at: object.start + urlProperty.at,
        remove: urlProperty.length,
        insert: stylesheet ? '"data-okc-href"' : '"data-okc-src"',
      },
    ];
    if (script) {
      const type = get("type");
      if (type) {
        const value = type.literal?.trim().toLowerCase();
        if (value === undefined || value === "text/plain") {
          left(
            "script-type",
            value === undefined
              ? 'The script\'s type is an expression. Convert it by hand: type: "text/plain", the original type under "data-okc-type", the address under "data-okc-src", "data-okc-service".'
              : heldBack(verdict.ids, true),
          );
          continue;
        }
        edits.push({
          at: object.start + type.at,
          remove: type.length,
          insert: '"data-okc-type"',
        });
      }
      attach.unshift('type: "text/plain"');
    }
    // After `{`: on lines of their own when the object has them, else in a row.
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const indent = /^\r?\n([ \t]*)/.exec(text.slice(1))?.[1];
    edits.push({
      at: object.start + 1,
      remove: 0,
      insert:
        indent !== undefined
          ? attach.map((prop) => `${eol}${indent}${prop},`).join("")
          : ` ${attach.join(", ")},${/\s/.test(text[1] ?? "") ? "" : " "}`,
    });
    out.edits.push(...edits);
    const item: TagConversion = {
      file,
      line: 0,
      element: stylesheet ? "stylesheet" : "script",
      url,
      services: verdict.ids,
    };
    out.converted.push(item);
    out.track(item, object.start);
  }
}

export interface ConvertOptions {
  /**
   * What to do with a `<Script>` component (next/script). `report` (default):
   * list the ones of services that need consent. `skip`: the Next.js gate
   * (`next-gate.ts`) already wraps or lists every one, so they are not listed
   * twice.
   */
  scriptComponents?: "report" | "skip";
}

/**
 * Converts the tags of services that need consent in one file's text.
 * `file` only names the file in the results; its extension decides whether
 * `<Script>` is a component and whether Astro needs `is:inline`.
 */
export function convertSource(
  source: string,
  file: string,
  services: readonly TagService[],
  options: ConvertOptions = {},
): SourceResult {
  const rules = buildRules(services);
  const needsConsent = new Set(
    services.filter((s) => s.requiresConsent).map((s) => s.id),
  );
  const consentRules = rules.filter((rule) => needsConsent.has(rule.serviceId));
  const extension = extname(file).toLowerCase();
  const components = !TEMPLATES.has(extension);
  const converted: TagConversion[] = [];
  const notConverted: TagLeftover[] = [];
  const edits: Edit[] = [];
  // Reported lines are those of the file as written, after the edits.
  const placed: Array<{ item: { line: number }; offset: number }> = [];
  const track = (item: { line: number }, offset: number) =>
    placed.push({ item, offset });

  // `masked` only says whether a tag starts inside a comment. Where a tag, a
  // script or an element ends is read from `source`: the HTML parser ends a
  // script at `</script>` whatever comment the JavaScript in it opened.
  const masked = maskAllComments(source, file);
  const noscripts = noscriptRanges(masked, source);
  const inNoscript = (at: number) =>
    noscripts.some(([from, to]) => at > from && at < to);
  const pictures = elementRanges(masked, source, "picture");
  const inPicture = (at: number) =>
    pictures.some(([from, to]) => at > from && at < to);
  const gates = gateRanges(masked, source);
  const inGate = (at: number) =>
    gates.some(([from, to]) => at >= from && at < to);
  const ownersNeedingConsent = (kind: Kind, url: string) => {
    const owners = findOwners(rules, kind, url);
    if (!owners) return null;
    const ids = owners.serviceIds.filter((id) => needsConsent.has(id));
    return ids.length === 0 ? null : { ...owners, ids };
  };
  /** Null: not a service that needs consent. `reason`: it is, but not unambiguously. */
  const judge = (
    kind: Kind,
    url: string,
  ):
    | { ids: string[] }
    | { ids: string[]; reason: LeftReason; detail: string }
    | null => {
    const owners = ownersNeedingConsent(kind, url);
    if (!owners) return null;
    const all = findOwners(rules, kind, url);
    if (all && owners.ids.length !== all.serviceIds.length) {
      return {
        ids: all.serviceIds,
        reason: "ambiguous",
        detail: `The address belongs to services of which not all need consent (${all.serviceIds.join(", ")}). Decide by hand which holds it back.`,
      };
    }
    if (owners.drop) {
      return {
        ids: owners.ids,
        reason: "dropped",
        detail:
          "The configuration drops this pixel for good, so there is nothing to hold until consent. Remove the tag.",
      };
    }
    return { ids: owners.ids };
  };

  /**
   * A synchronous `<script src>` that an inline script follows directly
   * (whitespace and comments between): converted, it would run after the
   * inline script that most likely uses it.
   */
  const dependentInline = (
    openEnd: number,
    selfClosing: boolean,
    get: (name: string) => Attribute | undefined,
  ): boolean => {
    if (get("async") || get("defer")) return false;
    if (get("type")?.literal?.trim().toLowerCase() === "module") return false;
    let end = openEnd;
    if (!selfClosing) {
      const close = /<\/script\s*>/i.exec(source.slice(openEnd));
      if (!close) return false;
      end = openEnd + close.index + close[0].length;
    }
    // Comments between the two read as whitespace in `masked`.
    const next = new RegExp(
      "^\\s*<script(?=[\\s/>])",
      components ? "" : "i",
    ).exec(masked.slice(end));
    if (!next) return false;
    const nextStart = end + next[0].length - "<script".length;
    const nextEnd = openingTagEnd(source, nextStart);
    if (nextEnd === -1) return false;
    const attributes = readAttributes(
      source.slice(nextStart, nextEnd),
      "<script".length,
    );
    if (attributes.some((attribute) => attribute.name === "src")) return false;
    const type = attributes.find((attribute) => attribute.name === "type");
    if (!type || type.literal === null) return true;
    const value = type.literal.trim().toLowerCase();
    return value === "" || /javascript|ecmascript/.test(value);
  };

  OPENING.lastIndex = 0;
  for (let match = OPENING.exec(masked); match; match = OPENING.exec(masked)) {
    const written = match[1] ?? "";
    // In components `<Script>` is `next/script`, not the element.
    const component = components && written !== written.toLowerCase();
    const name = written.toLowerCase() as Kind;
    const start = match.index;
    const openEnd = openingTagEnd(source, start);
    if (openEnd === -1) continue;
    const tag = source.slice(start, openEnd);
    const attributes = readAttributes(tag, 1 + written.length);
    const get = (attribute: string) =>
      attributes.find((candidate) => candidate.name === attribute);
    const selfClosing = source[openEnd - 2] === "/";
    const urlName = name === "link" ? "href" : "src";
    const urlAttribute = get(urlName);
    // Whatever stands inside an inline script is code, not markup. The script
    // ends at the first `</script>`, whatever JavaScript comment is open.
    if (name === "script" && !selfClosing && !urlAttribute) {
      const close = /<\/script\s*>/i.exec(source.slice(openEnd));
      if (close) OPENING.lastIndex = openEnd + close.index + close[0].length;
    }
    if (!urlAttribute || get("data-okc-service")) continue;

    const left = (
      reason: LeftReason,
      url: string,
      ids: string[],
      detail: string,
    ) => {
      const item: TagLeftover = {
        file,
        line: 0,
        element: component ? "Script" : name,
        url,
        reason,
        services: ids,
        detail,
      };
      notConverted.push(item);
      track(item, start);
    };

    // Outside HTML files a tag is often a string of code (`echo "<script src='…'>"`),
    // where only the quote the address is written with is safe to add attributes in.
    if (
      !component &&
      urlAttribute.kind === "bare" &&
      !/\.html?$/i.test(file) &&
      urlAttribute.literal !== null
    ) {
      const bare = urlAttribute.literal.replace(/^\\?["']|\\?["']$/g, "");
      const owners = ownersNeedingConsent(name, bare);
      if (owners) {
        left(
          "unquoted-url",
          bare,
          owners.ids,
          "The address is not in plain quotes (it is unquoted, or in quotes escaped inside a string of code), so adding attributes could break the file. Convert it by hand: " +
            (name === "link"
              ? "data-okc-service and data-okc-href instead of href"
              : name === "script"
                ? 'type="text/plain", data-okc-service and data-okc-src instead of src'
                : "data-okc-service and data-okc-src instead of src") +
            ".",
        );
      }
      continue;
    }
    const quote = urlAttribute.quote || '"';

    const address = addressOf(urlAttribute);
    if ("prefix" in address) {
      const gated =
        component &&
        (inGate(start) ||
          isPagesRouterFile(file) ||
          options.scriptComponents === "skip") &&
        written === "Script";
      if (!gated && couldMatch(consentRules, address.prefix)) {
        left(
          "dynamic-url",
          address.prefix,
          [],
          component && written === "Script"
            ? 'The address is built when the page is rendered, so it cannot be matched here. Render the <Script> through a <ConsentGate service="<service id>">: next/script writes a preload for it that the browser fetches before consent.'
            : "The address is built when the page is rendered, so it cannot be matched here. Convert it by hand (skill step for tags init cannot reach).",
        );
      }
      continue;
    }
    const url = address.url;

    if (component) {
      if (written !== "Script") continue;
      // Rendered through a ConsentGate, it is not rendered before consent, so
      // React writes no preload for it. The Pages Router writes none either.
      if (
        inGate(start) ||
        isPagesRouterFile(file) ||
        options.scriptComponents === "skip"
      ) {
        continue;
      }
      const owners = ownersNeedingConsent("script", url);
      if (owners) {
        left(
          "component",
          url,
          owners.ids,
          `next/script writes a preload for this file into <head>, which the browser fetches before consent, so markup cannot hold it back. Render it through a ConsentGate: <ConsentGate service="${owners.ids.join(" ")}">…</ConsentGate> (init generates the gate and wraps the tags it recognizes; this one it could not wrap, for example because of a key prop or a service that does not need consent alongside).`,
        );
      }
      continue;
    }

    if (name === "link") {
      const rel = (get("rel")?.literal ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("stylesheet")) {
        // handled below
      } else if (rel.some((token) => HINT_RELS.includes(token))) {
        let hinted: string[] = [];
        const origin = /^(?:https?:)?\/\/[^/?#]+/i.exec(url)?.[0];
        if (rel.includes("preconnect") || rel.includes("dns-prefetch")) {
          const prefix = `${(origin ?? "").replace(/^\/\//, "https://")}/`;
          hinted = consentRules
            .filter((rule) =>
              (rule.pattern.split("*")[0] ?? "").startsWith(prefix),
            )
            .map((rule) => rule.serviceId);
        } else {
          hinted = ownersNeedingConsent("link", url)?.ids ?? [];
        }
        if (hinted.length > 0) {
          left(
            "hint",
            url,
            [...new Set(hinted)],
            "This hint makes the browser contact the host before consent. Remove it (or add it only after consent).",
          );
        }
        continue;
      } else {
        continue;
      }
    }

    const owners = judge(name, url);
    if (!owners) continue;
    if ("reason" in owners) {
      left(owners.reason, url, owners.ids, owners.detail);
      continue;
    }
    const element: ConvertedElement = name === "link" ? "stylesheet" : name;
    if (inNoscript(start)) {
      left(
        "noscript",
        url,
        owners.ids,
        "Inside <noscript>: it only loads with JavaScript off, where no banner can be shown. Left as it is; remove it if visitors without JavaScript must not be tracked.",
      );
      continue;
    }
    if (name === "img" && get("srcset")) {
      left(
        "srcset",
        url,
        owners.ids,
        "The image has a srcset, so the browser may request another address. Remove the srcset or the tag.",
      );
      continue;
    }
    if (name === "img" && inPicture(start)) {
      left(
        "picture",
        url,
        owners.ids,
        "The image is in a <picture>, whose <source srcset> the browser may request instead. Remove the sources or the tag.",
      );
      continue;
    }
    if (name === "script" && dependentInline(openEnd, selfClosing, get)) {
      left(
        "dependent-inline",
        url,
        owners.ids,
        `A synchronous script directly followed by an inline script. Look at the inline script. If it uses what this script defines (a global or function it sets up), convert both by hand with the same data-okc-service="${owners.ids.join(" ")}": this one as usual (type="text/plain", data-okc-src), the inline one as type="text/plain" with data-okc-service; the runtime runs them in this order after consent. If it is unrelated first-party code, convert only this script by hand and leave the inline script as it is: holding it until consent would break the page for visitors who never consent.`,
      );
      continue;
    }

    const attach = [`data-okc-service=${quote}${owners.ids.join(" ")}${quote}`];
    const renamed: Edit[] = [
      {
        at: start + urlAttribute.nameStart,
        remove: urlName.length,
        insert: name === "link" ? "data-okc-href" : "data-okc-src",
      },
    ];
    if (name === "script") {
      const type = get("type");
      if (type) {
        const value = type.literal?.trim().toLowerCase();
        if (value === undefined || value === "text/plain") {
          left(
            "script-type",
            url,
            owners.ids,
            value === undefined
              ? 'The script\'s type is an expression. Convert it by hand: type="text/plain", the original type in data-okc-type, the address in data-okc-src, data-okc-service.'
              : heldBack(owners.ids, false),
          );
          continue;
        }
        renamed.push({
          at: start + type.nameStart,
          remove: "type".length,
          insert: "data-okc-type",
        });
      }
      attach.unshift(`type=${quote}text/plain${quote}`);
      // Astro bundles plain script tags; `is:inline` keeps this one as written.
      if (extension === ".astro" && !get("is:inline")) attach.push("is:inline");
    }
    // After the tag name: in a row, or on a line of its own when the attributes have theirs.
    const lines = /^(\r?\n)([ \t]*)/.exec(tag.slice(1 + written.length));
    edits.push(...renamed, {
      at: start + 1 + written.length,
      remove: 0,
      insert: lines
        ? `${lines[1]}${lines[2]}${attach.join(" ")}`
        : ` ${attach.join(" ")}`,
    });
    const item: TagConversion = {
      file,
      line: 0,
      element,
      url,
      services: owners.ids,
    };
    converted.push(item);
    track(item, start);
  }

  convertDescriptors(source, masked, file, judge, {
    edits,
    converted,
    notConverted,
    track,
  });

  const planned = [...edits];
  let content = source;
  for (const edit of edits.sort((a, b) => b.at - a.at)) {
    content =
      content.slice(0, edit.at) +
      edit.insert +
      content.slice(edit.at + edit.remove);
  }
  // Lines of the file as it is now: an offset moves by what the edits before it added.
  for (const { item, offset } of placed) {
    const shifted = planned
      .filter((edit) => edit.at <= offset)
      .reduce((sum, edit) => sum + edit.insert.length - edit.remove, 0);
    item.line = lineOf(content, offset + shifted);
  }
  return { content, converted, notConverted };
}

// --- the project -------------------------------------------------------------

export interface FileConversion {
  /** Path relative to the project root, with `/`. */
  path: string;
  /** The new text; equal to the old one when nothing was converted. */
  content: string;
  converted: TagConversion[];
  notConverted: TagLeftover[];
}

const isCandidate = (name: string) => {
  const extension = extname(name).toLowerCase();
  return (
    (TEMPLATES.has(extension) ||
      COMPONENTS.has(extension) ||
      SCRIPTS.has(extension)) &&
    !name.endsWith(".d.ts")
  );
};

/**
 * Files `init` does not read: `third-party` (WordPress plugins; `vendor/` and
 * `node_modules/` are not walked at all, so not counted), `minified` bundles
 * and `test` files and directories.
 */
export type SkipReason = "third-party" | "minified" | "test";
export type SkippedFiles = Record<SkipReason, number>;

/**
 * Test files are told by their name (`*.test.*`, `*.spec.*`, `*.stories.*`,
 * `*.cy.*`) and by `__tests__` and `__mocks__` directories anywhere. A
 * directory named `test`, `tests`, `e2e` or `cypress` is skipped only at the root of a project that has a
 * `package.json` there, because a route or section of a site can be named
 * `fixtures`, `spec` or `test` just as well.
 */
const TEST_DIRECTORIES = new Set(["__tests__", "__mocks__"]);
const ROOT_TEST_DIRECTORIES = new Set(["test", "tests", "e2e", "cypress"]);

/**
 * Why the file (a path relative to the project, with `/`) is not read; null if
 * it is. `nodeProject`: the project root holds a `package.json` (the default,
 * for the Next.js gate, which only runs in such a project).
 */
export function skipReason(
  path: string,
  nodeProject = true,
): SkipReason | null {
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  if (/(?:^|\/)wp-content\/(?:mu-)?plugins\//.test(path)) return "third-party";
  if (/\.min\.[^.]+$/i.test(name)) return "minified";
  if (
    parts.some((part) => TEST_DIRECTORIES.has(part)) ||
    (nodeProject && ROOT_TEST_DIRECTORIES.has(parts[0] ?? "")) ||
    /\.(?:test|spec|stories|cy)\.[^.]+$/i.test(name)
  ) {
    return "test";
  }
  return null;
}

export interface ProjectConversion {
  files: FileConversion[];
  skipped: SkippedFiles;
}

/**
 * Works out the conversions for every page, template and component of the
 * project; nothing is written. Files that need nothing are left out, those of
 * third-party code, tests and minified bundles are counted, not read.
 */
export async function planProject(
  root: string,
  services: readonly TagService[],
  options: ConvertOptions = {},
): Promise<ProjectConversion> {
  const skipped: SkippedFiles = { "third-party": 0, minified: 0, test: 0 };
  if (!services.some((service) => service.requiresConsent)) {
    return { files: [], skipped };
  }
  const results: FileConversion[] = [];
  const nodeProject = !!(await stat(join(root, "package.json")).catch(
    () => null,
  ));
  for (const path of await walk(root, "", isCandidate)) {
    const reason = skipReason(path, nodeProject);
    if (reason) {
      skipped[reason]++;
      continue;
    }
    const full = join(root, path);
    let source: string;
    try {
      if ((await stat(full)).size > MAX_FILE_BYTES) continue;
      source = await readFile(full, "utf8");
    } catch {
      continue;
    }
    // A cheap look first: most files hold none of the four elements.
    if (!/<(?:script|iframe|img|link)[\s/>]/i.test(source)) continue;
    const result = convertSource(source, path, services, options);
    if (result.converted.length === 0 && result.notConverted.length === 0) {
      continue;
    }
    results.push({ path, ...result });
  }
  return { files: results, skipped };
}

/** `planProject` without the count of skipped files. */
export async function planConversions(
  root: string,
  services: readonly TagService[],
  options: ConvertOptions = {},
): Promise<FileConversion[]> {
  return (await planProject(root, services, options)).files;
}

/** Writes the files that changed. */
export async function writeConversions(
  root: string,
  results: readonly FileConversion[],
): Promise<void> {
  for (const result of results) {
    if (result.converted.length === 0) continue;
    await writeFile(join(root, result.path), result.content, "utf8");
  }
}
