const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** A header cell's text as it stands in the HTML (its entities kept), without its tags. */
const textOf = (cell: string) => cell.replace(/<[^>]*>/g, "").trim();

/**
 * The width (rem) below which a table of this many text columns stacks: its
 * cells hold sentences, so about 8rem a column from 30rem for two. Exported
 * for an element that switches with a table's stacking (a comparison's phone
 * order, `data-compare-switch`), so both switch at one width.
 */
export const stackBelowFor = (columns: number) =>
  columns <= 2 ? 30 : columns === 3 ? 38 : columns === 4 ? 46 : 54;

/**
 * Every width (rem) below which a table's rows may stack, in steps of 4rem as
 * Table's: 30 to 54 for the number of its columns (`stackBelowFor`), up to 78
 * for whole values that need more (`wholeValues`). Prose keeps a stacking
 * rule for each.
 */
export const STACK_STEPS = [
  30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74, 78,
] as const;

/** The first of `STACK_STEPS` that gives `rem`, the widest where none does. */
const stackStep = (rem: number): number =>
  STACK_STEPS.find((step) => step >= rem) ?? Math.max(...STACK_STEPS);

/** The most characters of a cell in a short column: a method, a word or two, a short code. */
const SHORT_CELL = 12;

/** A cell of a table's body, in the column it stands in. */
interface BodyCell {
  column: number;
  /** Its text, its entities kept, its spaces collapsed. */
  text: string;
  /** Its HTML inside the cell. */
  content: string;
}

/**
 * Walks the cells of a table's body, each in its column, and puts in place of
 * each cell's opening tag what `visit` returns for it. A cell across columns
 * (a row's Details) is no column's, nor are the cells after it in its row; a
 * cell across rows holds its column in the rows under it.
 */
function eachBodyCell(
  table: string,
  visit: (cell: BodyCell, open: string) => string,
): string {
  return table.replace(
    /(<tbody\b[^>]*>)([\s\S]*?)(<\/tbody>)/,
    (_, open: string, rows: string, close: string) => {
      /** For each column, how many more rows a cell above still holds it. */
      const held: number[] = [];
      return `${open}${rows.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => {
        let column = 0;
        let across = false;
        const skipHeld = () => {
          while ((held[column] ?? 0) > 0) {
            held[column] = (held[column] ?? 1) - 1;
            column += 1;
          }
        };
        const html = row.replace(
          /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/g,
          (cell, tag: string, attributes: string, content: string) => {
            if (across) return cell;
            skipHeld();
            if (/\bcolspan=/.test(attributes)) {
              across = true;
              return cell;
            }
            const rowspan = Number(
              attributes.match(/\browspan="?(\d+)/)?.[1] ?? 1,
            );
            if (rowspan > 1) held[column] = rowspan - 1;
            const text = textOf(content).replace(/\s+/g, " ");
            const opened = visit(
              { column, text, content },
              `<${tag}${attributes}>`,
            );
            column += 1;
            return `${opened}${content}</${tag}>`;
          },
        );
        skipHeld();
        return html;
      })}${close}`;
    },
  );
}

/**
 * How many of a table's columns hold text: a column whose every cell in the
 * body has at most `SHORT_CELL` characters (`GET`, „key, session“) needs no
 * 8rem of its own, so it does not count. The API's tables
 * (method, path, credential, purpose) stacked in a docs column of 40rem,
 * which holds them.
 */
function textColumns(table: string, columns: number): number {
  const longest: number[] = Array.from({ length: columns }, () => 0);
  eachBodyCell(table, ({ column, text }, open) => {
    longest[column] = Math.max(longest[column] ?? 0, text.length);
    return open;
  });
  return longest.filter((length) => length > SHORT_CELL).length;
}

/**
 * The most characters a cell's text has as a whole value: a name, a place, a
 * date, an amount, a label of a few words („__Secure-better-auth.session_token“,
 * „Deutschland (Rechenzentrum Nürnberg)“, „Auftragsverarbeitungsvertrag mit
 * Hetzner“). A longer text is a sentence.
 */
const WHOLE_VALUE = 40;

/**
 * Whether a table cell's text is a whole value, which stays on one line while
 * its table is a table, rather than a sentence, which wraps and
 * does not widen its table: at most `WHOLE_VALUE` characters, an entity
 * counted as one. The one place that decides it, for Prose and its checks.
 */
export const isWholeValue = (text: string): boolean => {
  const characters = length(text.replace(/\s+/g, " ").trim());
  return characters > 0 && characters <= WHOLE_VALUE;
};

/**
 * About how wide a line of a table's text is (14 px) for each character, in
 * rem: Inter's median on the legal documents' whole values is 0.44, code in
 * the monospaced face with its padding 0.52 to 0.59 (measured).
 */
const REM_PER_CHARACTER = { text: 0.45, code: 0.6 } as const;

/** About how wide a cell's text is on one line (rem): its code at the code's width, the rest at the text's. */
function lineWidth(content: string): number {
  const code = [...content.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/g)]
    .map((match) => length(textOf(match[1] ?? "")))
    .reduce((sum, characters) => sum + characters, 0);
  const all = length(textOf(content).replace(/\s+/g, " "));
  return (all - code) * REM_PER_CHARACTER.text + code * REM_PER_CHARACTER.code;
}

/**
 * The least a column of sentences keeps beside whole values (rem): about 24
 * characters a line, as `stackBelowFor` gives a column of sentences 10 to
 * 13.5 rem; at 8 a cookie's lifetime took five lines of 130 px.
 */
const SENTENCE_COLUMN = 11;

/** A cell's padding at its two ends, 12 px each (rem). */
const CELL_PADDING = 1.5;

/**
 * Marks each whole value of a table's body (`isWholeValue`) `data-whole`,
 * which Prose keeps on one line while the table is a table, and each empty
 * cell `data-empty`, whose column's name Prose leaves out once the rows
 * stack; and gives the
 * width (rem) its columns need side by side: each its longest whole value on
 * one line, a column with a sentence at least `SENTENCE_COLUMN`, and each its
 * padding.
 */
function wholeValues(table: string): { html: string; needs: number } {
  /**
   * For each column, its widest whole value's line and, where it holds
   * sentences, their longest word, which cannot break (an address), in rem.
   */
  const columns: { whole: number; word: number; sentence: boolean }[] = [];
  const html = eachBodyCell(table, ({ column, text, content }, open) => {
    const stats = columns[column] ?? { whole: 0, word: 0, sentence: false };
    columns[column] = stats;
    if (!isWholeValue(text)) {
      // An empty cell (a provider without a note): stacked, it shows no column's name over nothing.
      if (!text.trim()) return open.replace(/>$/, " data-empty>");
      stats.sentence = true;
      // A line breaks at a space and after a hyphen.
      for (const word of text.split(/\s+|(?<=-)/))
        stats.word = Math.max(
          stats.word,
          length(word) * REM_PER_CHARACTER.text,
        );
      return open;
    }
    stats.whole = Math.max(stats.whole, lineWidth(content));
    return open.replace(/>$/, " data-whole>");
  });
  const needs = columns.reduce(
    (sum, { whole, word, sentence }) =>
      sum +
      (sentence ? Math.max(SENTENCE_COLUMN, word, whole) : whole) +
      CELL_PADDING,
    0,
  );
  return { html, needs };
}

/**
 * A table whose rows can stack: its parts carry their roles (some engines drop
 * a table's roles once its parts are not displayed as table parts), and each
 * cell of the body starts with its column's name, hidden from assistive
 * technology (the header names the cell already) and shown by `Prose document`
 * only once the rows stack. A cell across columns (`colspan`, a row's Details)
 * has no one column, so it gets no name. A cell across rows (`rowspan`) holds
 * its column in the rows under it, whose cells take the next columns' names.
 * Without a header row it stays as it is.
 */
function stackable(table: string): {
  html: string;
  columns: number;
  /** How many of the columns hold text (`textColumns`). */
  text: number;
} {
  const header = table.match(
    /<thead\b[^>]*>[\s\S]*?<tr\b[^>]*>([\s\S]*?)<\/tr>/,
  )?.[1];
  const labels = [
    ...(header ?? "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g),
  ].map((cell) => textOf(cell[1] ?? ""));
  if (labels.length === 0) return { html: table, columns: 0, text: 0 };
  const html = table
    .replace(/<table\b/, '<table role="table"')
    .replace(/<(thead|tbody)\b/g, '<$1 role="rowgroup"')
    .replace(/<tr\b/g, '<tr role="row"')
    .replace(
      /(<thead\b[^>]*>)([\s\S]*?)(<\/thead>)/,
      (_, open: string, rows: string, close: string) =>
        `${open}${rows.replace(/<th\b/g, '<th role="columnheader"')}${close}`,
    )
    .replace(
      /(<tbody\b[^>]*>)([\s\S]*?)(<\/tbody>)/,
      (_, open: string, rows: string, close: string) => {
        /** For each column, how many more rows a cell above still holds it. */
        const held: number[] = [];
        return `${open}${rows.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => {
          let column = 0;
          const skipHeld = () => {
            while ((held[column] ?? 0) > 0) {
              held[column] = (held[column] ?? 1) - 1;
              column += 1;
            }
          };
          const html = row.replace(
            /<(td|th)\b([^>]*)>/g,
            (_cell, tag: string, attributes: string) => {
              skipHeld();
              const label = labels[column] ?? "";
              const rowspan = Number(
                attributes.match(/\browspan="?(\d+)/)?.[1] ?? 1,
              );
              if (rowspan > 1) held[column] = rowspan - 1;
              column += 1;
              const role = tag === "th" ? "rowheader" : "cell";
              if (/\bcolspan=/.test(attributes))
                return `<${tag} role="${role}"${attributes}>`;
              return `<${tag} role="${role}"${attributes}><span class="cell-label" aria-hidden="true">${label}</span>`;
            },
          );
          skipHeld();
          return html;
        })}${close}`;
      },
    );
  return {
    html,
    columns: labels.length,
    text: textColumns(table, labels.length),
  };
}

/** Its length in characters, an entity (`&lt;`) counted as one. */
const length = (html: string) => html.replace(/&[#\w]+;/g, "_").length;

/**
 * The most characters code has to be short, and so kept on one line, never
 * split after a `-` („data-“ | „okc-open“) or at a space (`code-word`):
 * - in a table's cell, 24 (a name, an option, a reason, a file, `init
 *   [path]`): its column makes room for it; longer code is a path, an
 *   address or a command, which breaks where it must;
 * - within a sentence, 20: a line cannot widen for it, so it has to fit the
 *   narrowest line a sentence has on the narrowest phone, 320 px (20 em),
 *   where code of 20 characters takes at most 85 % of its line, in a list's
 *   point and a heading too, and code of 21 the whole of a heading's line
 *   (measured on the docs and guides). In a narrower text, as on a
 *   phone with the text at 200 %, Prose lets short code break too. Longer
 *   code breaks as words do, at its spaces and `-`.
 */
const SHORT_CODE = { cell: 24, sentence: 20 } as const;

/**
 * Whether code is short where it stands (`sentence` or a table's `cell`):
 * its text, or its HTML with an entity counted as one, at most `SHORT_CODE`
 * characters. The one place that decides it, for every text Prose shows.
 */
export const isShortCode = (
  text: string,
  where: keyof typeof SHORT_CODE,
): boolean => length(text) <= SHORT_CODE[where];

/**
 * A long word of code that may break after a `/` or `_` and before a `.`
 * (`<wbr>`; after a `-` it may already), so it breaks there before it breaks
 * between letters.
 */
const breakable = (word: string) =>
  word
    .split(/(&[#\w]+;)/)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(/[/_]/g, "$&<wbr>").replace(/\./g, "<wbr>."),
    )
    .join("")
    .replace(/^<wbr>/, "");

/**
 * Inline code in a table: short code (`isShortCode` in a cell) is marked
 * `code-word`, which `Prose` keeps whole; longer code breaks at its spaces,
 * each of its short words kept whole the same way, and a long word at its
 * `-`, `/`, `_` and `.` (`breakable`).
 */
function codeWords(table: string): string {
  return table.replace(/<code>([^<]*)<\/code>/g, (_, text: string) => {
    if (isShortCode(text, "cell"))
      return `<code class="code-word">${text}</code>`;
    const words = text
      .split(/(\s+)/)
      .map((word, index) =>
        index % 2 || word === ""
          ? word
          : isShortCode(word, "cell")
            ? `<span class="code-word">${word}</span>`
            : breakable(word),
      );
    return `<code>${words.join("")}</code>`;
  });
}

/**
 * Marks the short code within the sentences of a text in HTML `code-word`
 * (`isShortCode`), which Prose keeps on one line. The code stays inline, so a
 * bracket, a comma or a full stop stays with it as with any word. Code in a
 * table (`codeWords` marks it) and in a `<pre>` (a sample) is left as it is,
 * and so is code with attributes or markup inside.
 */
export function shortCodeMarked(html: string): string {
  return html
    .split(/(<table\b[\s\S]*?<\/table>|<pre\b[\s\S]*?<\/pre>)/)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(/<code>([^<]*)<\/code>/g, (whole, text: string) =>
            isShortCode(text, "sentence")
              ? `<code class="code-word">${text}</code>`
              : whole,
          ),
    )
    .join("");
}

/**
 * Puts each table of a text in HTML (a legal document rendered by the API) in
 * a region of its own, for a `Prose document`, and makes its rows stackable:
 * where the table's columns do not fit (`data-stack-below`, from their
 * number, or the width the `<table>` carries, kept), its rows stack, so
 * nothing scrolls sideways. A table that is still
 * wider than its region (no header row, or a browser that cannot stack it)
 * scrolls inside the region instead of widening the page. The region takes
 * focus, so the keyboard scrolls it too, and is named by the heading above the
 * table (its `id`), or by `label` where none has one (the document's title).
 * Its inline code is marked by length: in a table by `codeWords`, within a
 * sentence by `shortCodeMarked`. A table that is not as wide as its container
 * by design (`data-wide`, `data-compare`) has its whole values marked
 * (`wholeValues`), and stacks below the width they need where that is more
 * than its columns' number asks for, so they stay whole while it is a table.
 * Expects HTML from a trusted renderer: tables are not nested.
 */
export function tablesInRegions(html: string, label: string): string {
  let heading: string | undefined;
  return shortCodeMarked(html).replace(
    /<h[1-6]\b[^>]*\bid="([^"]+)"[^>]*>|<table\b[\s\S]*?<\/table>/g,
    (match, id: string | undefined) => {
      if (id !== undefined) {
        heading = id;
        return match;
      }
      const name =
        heading === undefined
          ? `aria-label="${escapeAttribute(label)}"`
          : `aria-labelledby="${heading}"`;
      // A width the table already carries (a comparison's group of rows, which
      // stacks with the whole comparison) is kept, on the region.
      const open = /^<table\b[^>]*>/.exec(match)?.[0] ?? "";
      const given = /\sdata-stack-below="(\d+)"/.exec(open);
      const source = given
        ? `${open.replace(given[0], "")}${match.slice(open.length)}`
        : match;
      // Only a table that can stack (a header row names its columns) keeps its whole values on one line.
      const coded = codeWords(source);
      const fitted =
        /<thead\b/.test(coded) &&
        !/\sdata-(?:wide|compare)(?=[\s=>])/.test(open)
          ? wholeValues(coded)
          : { html: coded, needs: 0 };
      const table = stackable(fitted.html);
      const stack = given
        ? ` data-stack-below="${given[1]}"`
        : table.columns
          ? ` data-stack-below="${Math.max(stackBelowFor(table.text), stackStep(fitted.needs))}"`
          : "";
      return `<div role="region" tabindex="0" ${name}${stack}>${table.html}</div>`;
    },
  );
}
