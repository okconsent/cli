/**
 * Text edits that put the site script first in `<head>`. They work on the
 * source text and keep its line endings and indentation; nothing is parsed
 * beyond finding the opening tag.
 */

export type SnippetStyle = "html" | "astro" | "jsx";

export function scriptTag(url: string, style: SnippetStyle): string {
  if (style === "jsx") return `<script src="${url}" />`;
  // Astro bundles plain script tags as deferred modules; `is:inline` keeps ours as written.
  if (style === "astro") return `<script is:inline src="${url}"></script>`;
  return `<script src="${url}"></script>`;
}

/** Blanks out HTML comments (same length) so a commented-out `<head>` is not found. */
export function maskComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
}

const lineEnding = (source: string) =>
  source.includes("\r\n") ? "\r\n" : "\n";

function leadingWhitespace(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}

/** Indentation of the line holding `index`, and what a child of it should use. */
function indentation(source: string, tagStart: number, tagEnd: number) {
  const lineStart = source.lastIndexOf("\n", tagStart - 1) + 1;
  const base = leadingWhitespace(source.slice(lineStart, tagStart));
  const unit = base.includes("\t") ? "\t" : "  ";
  const following = source.slice(tagEnd).split(/\r?\n/).slice(1);
  const next = following.find((line) => line.trim() !== "");
  const nextIndent = next ? leadingWhitespace(next) : "";
  const child = nextIndent.length > base.length ? nextIndent : base + unit;
  return { base, child, unit };
}

/** True when the tag is followed by more text on its line (for example `<head><meta>`). */
function sharesLine(source: string, tagEnd: number): boolean {
  const rest = source.slice(tagEnd);
  const newline = rest.search(/\r?\n/);
  return (newline === -1 ? rest : rest.slice(0, newline)).trim() !== "";
}

export function insertAfterTag(
  source: string,
  tagStart: number,
  tagEnd: number,
  lines: (indent: ReturnType<typeof indentation>) => string[],
): string {
  const indent = indentation(source, tagStart, tagEnd);
  const eol = lineEnding(source);
  const text = lines(indent);
  const insertion = sharesLine(source, tagEnd)
    ? text.map((line) => line.trim()).join("")
    : text.map((line) => `${eol}${indent.child}${line}`).join("");
  return source.slice(0, tagEnd) + insertion + source.slice(tagEnd);
}

/** Inserts the snippet right after the opening `<head>` tag; null when there is none. */
export function insertInHead(source: string, snippet: string): string | null {
  const match = /<head(?=[\s>])[^>]*>/i.exec(maskComments(source));
  if (!match) return null;
  const end = match.index + match[0].length;
  return insertAfterTag(source, match.index, end, () => [snippet]);
}

/**
 * Same for JSX: after `<head>` or `<Head>`; without one, a new `<head>` right
 * after `<html>`. Null when neither tag is there or the head is self-closing.
 */
export function insertInJsxHead(
  source: string,
  snippet: string,
): string | null {
  const head = /<[Hh]ead(?=[\s>])[^>]*>/.exec(source);
  if (head) {
    if (head[0].endsWith("/>")) return null;
    return insertAfterTag(
      source,
      head.index,
      head.index + head[0].length,
      () => [snippet],
    );
  }
  const html = /<[Hh]tml(?=[\s>])[^>]*>/.exec(source);
  if (!html || html[0].endsWith("/>")) return null;
  return insertAfterTag(
    source,
    html.index,
    html.index + html[0].length,
    ({ unit }) => ["<head>", `${unit}${snippet}`, "</head>"],
  );
}
