/** Positions and excerpts of a file's text, for the edits the CLI reports. */

/** Lines of a file, 1-based, both included. */
export interface Lines {
  start: number;
  end: number;
}

const EXCERPT_LENGTH = 120;

/** The text, on one line and shortened. */
export const excerpt = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_LENGTH
    ? `${flat.slice(0, EXCERPT_LENGTH)}…`
    : flat;
};

/** The line (1-based) of the character at `offset`. */
export const lineOf = (source: string, offset: number) =>
  source.slice(0, offset).split("\n").length;

export const linesOf = (source: string, start: number, end: number): Lines => ({
  start: lineOf(source, start),
  end: lineOf(source, end),
});

/** After the `{ … }` that opens at `from`, strings inside skipped. */
export function braceEnd(text: string, from: number): number {
  let depth = 0;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (char === '"' || char === "'" || char === "`") {
      const close = text.indexOf(char, index + 1);
      if (close === -1) return text.length;
      index = close;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return index + 1;
    }
  }
  return text.length;
}
