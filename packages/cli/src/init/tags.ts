/**
 * Finds `<script>` and `<link>` elements in page and component source, with
 * their position, so they can be reported and cut out. Nothing is parsed
 * beyond the opening tag: quotes and `{…}` expressions are skipped, a
 * `<script>` ends at the next `</script>`, and comments are ignored.
 */

import { maskComments } from "./head";

export interface SourceElement {
  name: "script" | "link";
  /** Character range of the whole element in the source. */
  start: number;
  end: number;
  /** `src` of a script or `href` of a link, as written. */
  url?: string;
  /** Text of a script that has no `src`. */
  content?: string;
  /** Where `content` starts in the source. */
  contentStart?: number;
}

const OPENING = /<(script|link)(?=[\s/>])/gi;
const MAX_TAG_LENGTH = 4000;

/** End (exclusive) of the opening tag that starts at `from`, or -1. */
export function openingTagEnd(source: string, from: number): number {
  let quote: string | null = null;
  let braces = 0;
  const limit = Math.min(source.length, from + MAX_TAG_LENGTH);
  for (let index = from + 1; index < limit; index++) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "{") {
      braces++;
    } else if (char === "}") {
      braces = Math.max(0, braces - 1);
    } else if (char === ">" && braces === 0) {
      return index + 1;
    }
  }
  return -1;
}

function attribute(tag: string, name: string): string | undefined {
  const pattern = new RegExp(
    `\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`]*)\`)\\s*\\}|([^\\s"'>]+))`,
    "i",
  );
  const match = pattern.exec(tag);
  return match?.slice(1).find((value) => value !== undefined);
}

/** An attribute whose value is code: `onclick="…"`, `href="javascript:…"`. */
export interface HandlerAttribute {
  /** The attribute's name as written (`onclick`, `onClick`, `href`). */
  name: string;
  /** Character range of the whole attribute in the source. */
  start: number;
  end: number;
  /** The code, with its HTML entities decoded. */
  code: string;
  /** Where the code starts in the source. */
  codeStart: number;
}

const HANDLER = /\s(on[a-z]+|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const ENTITIES: Record<string, string> = {
  "&quot;": '"',
  "&#34;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

/** The ranges of the inline scripts' text in `source`. */
const scriptRanges = (source: string) =>
  findElements(source).flatMap((element) =>
    element.content !== undefined && element.contentStart !== undefined
      ? [
          {
            start: element.contentStart,
            end: element.contentStart + element.content.length,
          },
        ]
      : [],
  );

const decode = (value: string) =>
  value.replace(/&(?:quot|#34|#39|apos|lt|gt|amp);/g, (entity) =>
    String(ENTITIES[entity]),
  );

/** Any attribute with a value: its name as written, and a quoted or a bare value. */
const ATTRIBUTE =
  /\s([^\s"'=<>/`]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/** Attributes that hold an address, not code (`:src`, `v-bind:href` are code). */
const ADDRESSES = new Set([
  "src",
  "href",
  "srcset",
  "action",
  "formaction",
  "poster",
  "data",
]);

/**
 * Every attribute with a value that `findHandlerAttributes` does not read
 * (`@click`, `x-on:click`, `x-init`, `hx-on::after-request`, `:onclick`,
 * `class`), outside comments and scripts, except those that hold an address:
 * a framework's attribute may hold code, so its value is searched as markup.
 */
export function findOtherAttributes(source: string): HandlerAttribute[] {
  const masked = maskComments(source);
  const scripts = scriptRanges(source);
  const handlers = new Set(
    findHandlerAttributes(source).map((attribute) => attribute.start),
  );
  const found: HandlerAttribute[] = [];
  for (const match of masked.matchAll(ATTRIBUTE)) {
    const start = match.index + 1;
    if (
      handlers.has(start) ||
      ADDRESSES.has((match[1] ?? "").toLowerCase()) ||
      scripts.some((range) => start >= range.start && start < range.end)
    ) {
      continue;
    }
    const end = match.index + match[0].length;
    const quoted = match[2] ?? match[3];
    const value = quoted ?? match[4] ?? "";
    const codeStart = end - value.length - (quoted === undefined ? 0 : 1);
    found.push({
      name: match[1] ?? "",
      start,
      end,
      code: decode(source.slice(codeStart, codeStart + value.length)),
      codeStart,
    });
  }
  return found;
}

/** Event-handler attributes and `javascript:` links, outside comments and scripts. */
export function findHandlerAttributes(source: string): HandlerAttribute[] {
  const masked = maskComments(source);
  const scripts = scriptRanges(source);
  const found: HandlerAttribute[] = [];
  for (const match of masked.matchAll(HANDLER)) {
    const start = match.index + 1;
    if (scripts.some((range) => start >= range.start && start < range.end)) {
      continue;
    }
    const name = match[1] ?? "";
    const quoted = match[2] ?? match[3] ?? "";
    const valueStart = match.index + match[0].length - quoted.length - 1;
    let value = source.slice(valueStart, valueStart + quoted.length);
    let codeStart = valueStart;
    if (name.toLowerCase() === "href") {
      const link = /^\s*javascript:/i.exec(value);
      if (!link) continue;
      value = value.slice(link[0].length);
      codeStart += link[0].length;
    }
    found.push({
      name,
      start,
      end: match.index + match[0].length,
      code: decode(value),
      codeStart,
    });
  }
  return found;
}

export function findElements(source: string): SourceElement[] {
  const masked = maskComments(source);
  const found: SourceElement[] = [];
  OPENING.lastIndex = 0;
  for (let match = OPENING.exec(masked); match; match = OPENING.exec(masked)) {
    const name = (match[1] ?? "").toLowerCase() as SourceElement["name"];
    const openEnd = openingTagEnd(masked, match.index);
    if (openEnd === -1) continue;
    const tag = source.slice(match.index, openEnd);
    const selfClosing = masked[openEnd - 2] === "/";
    const url = attribute(tag, name === "script" ? "src" : "href");

    if (name === "link" || selfClosing) {
      found.push({
        name,
        start: match.index,
        end: openEnd,
        ...(url !== undefined ? { url } : {}),
      });
      continue;
    }
    const close = /<\/script\s*>/i.exec(masked.slice(openEnd));
    if (!close) continue;
    const end = openEnd + close.index + close[0].length;
    found.push({
      name,
      start: match.index,
      end,
      ...(url !== undefined
        ? { url }
        : {
            content: source.slice(openEnd, openEnd + close.index),
            contentStart: openEnd,
          }),
    });
    // Whatever is inside a script is not markup.
    OPENING.lastIndex = end;
  }
  return found;
}
