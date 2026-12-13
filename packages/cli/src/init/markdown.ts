/**
 * Markdown pages as the CLI reads them: for a person's report, never edited.
 * Pure: it gets a page's text and returns what to read.
 */
import { type InlineCode, inlineCodeOf } from "./inline-scripts";
import { braceEnd } from "./source-text";

/**
 * The code of a Markdown page whose calls are named, never cut: its
 * handler attributes, and in MDX its expressions and `import`/`export`
 * blocks, read as a JSX file's code is.
 */
export function markdownCodeOf(file: string, source: string): InlineCode[] {
  const mdx = file.toLowerCase().endsWith(".mdx");
  const page = markdownWithoutCode(source, { mdx });
  const handlers = inlineCodeOf(file, page).filter((unit) => unit.attribute);
  if (!mdx) return handlers;
  return [
    ...handlers,
    ...mdxCode(page).map(({ start, end, attribute }) => ({
      file,
      source: page,
      start,
      text: page.slice(start, end),
      ...(attribute ? { attribute } : { own: { planned: false } }),
    })),
  ];
}

/** `text` with the characters of `match` blanked, its line breaks kept. */
const blank = (match: string) => match.replace(/[^\n]/g, " ");

/**
 * A Markdown page with its code blanked (fenced blocks, code spans and, but
 * in MDX, which has none, indented code blocks after a blank line), its line
 * breaks and offsets kept: markup shown as an example is not the page's.
 */
export function markdownWithoutCode(
  text: string,
  { mdx = false }: { mdx?: boolean } = {},
): string {
  const fenced = text.replace(
    // A fence to its closing fence (or the end), or a code span within a paragraph.
    /^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|(?![\s\S]))|(`+)(?!`)(?:[^\n]|\n(?![ \t]*\n))*?\3(?!`)/gm,
    blank,
  );
  if (mdx) return fenced;
  // An indented code block starts after a blank line (or the page's start).
  return fenced.replace(
    /(^|\n[ \t]*\n)((?:(?: {4}|\t)[^\n]*(?:\n|$)|[ \t]*\n)*(?: {4}|\t)[^\n]*)/g,
    (_, before: string, code: string) => before + blank(code),
  );
}

/** A link's destination in a Markdown page, without its `<…>`. */
export interface MarkdownLink {
  destination: string;
  start: number;
  end: number;
}

/**
 * The destinations of a page's links (`page` with its code blanked): inline
 * links and images (`[text](destination "title")`, a pair of parentheses
 * inside allowed) and reference definitions (`[label]: destination`).
 */
export function markdownLinks(page: string): MarkdownLink[] {
  const found: MarkdownLink[] = [];
  const add = (match: RegExpExecArray, group: number) => {
    const written = match[group] ?? "";
    const start = match.index + match[0].length - written.length;
    const angled = written.startsWith("<") && written.endsWith(">");
    found.push({
      destination: angled ? written.slice(1, -1) : written,
      start: angled ? start + 1 : start,
      end: angled ? start + written.length - 1 : start + written.length,
    });
  };
  const inline =
    /\]\(\s*(<[^>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))+)/g;
  for (let match = inline.exec(page); match; match = inline.exec(page)) {
    add(match, 1);
  }
  const reference = /^ {0,3}\[[^\]\n]+\]:[ \t]*\n?[ \t]*(<[^>\n]*>|\S+)/gm;
  for (let match = reference.exec(page); match; match = reference.exec(page)) {
    add(match, 1);
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Code in an MDX page, by its range; an attribute's expression with the attribute's name and range. */
export interface MdxCode {
  start: number;
  end: number;
  attribute?: { name: string; start: number; end: number };
}

/**
 * The code of an MDX page (`page` with its code blocks blanked): its
 * `import` and `export` blocks, which run to a blank line, and its `{ … }`
 * expressions, in its text and in its tags' attributes.
 */
export function mdxCode(page: string): MdxCode[] {
  const found: MdxCode[] = [];
  const esm = /^(?:import|export)\b[\s\S]*?(?=\n[ \t]*\n|(?![\s\S]))/gm;
  const blocks: { start: number; end: number }[] = [];
  for (let match = esm.exec(page); match; match = esm.exec(page)) {
    blocks.push({ start: match.index, end: match.index + match[0].length });
  }
  found.push(...blocks);
  for (let index = page.indexOf("{"); index !== -1; ) {
    const block = blocks.find(
      (range) => index >= range.start && index < range.end,
    );
    if (block) {
      index = page.indexOf("{", block.end);
      continue;
    }
    const end = braceEnd(page, index);
    const name = /([\w:@.-]+)\s*=\s*$/.exec(page.slice(0, index));
    found.push({
      start: index + 1,
      end: end - 1,
      ...(name
        ? {
            attribute: {
              name: name[1] ?? "",
              start: name.index,
              end,
            },
          }
        : {}),
    });
    index = page.indexOf("{", end);
  }
  return found;
}
