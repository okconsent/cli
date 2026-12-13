/**
 * Finds the module specifiers a source file refers to, without a parser
 * dependency: comments are blanked by a small lexer (strings, template
 * literals and regular expressions are skipped correctly), then the import
 * forms are matched. Type-only imports count: a type from code outside the
 * open-source set is still a dependency on it.
 */

export type ReferenceKind =
  | "import"
  | "dynamic"
  | "require"
  | "url"
  | "mock"
  | "glob";

interface Reference {
  specifier: string;
  kind: ReferenceKind;
  line: number;
}

export interface Scan {
  references: Reference[];
  /** Module loads whose target is not a string literal, so it cannot be checked. */
  unresolvable: { line: number; text: string }[];
}

/** What may precede a string that names a module: `from "x"`, `import("x")`, `new URL("x"`, `vi.mock("x"`. */
const SPECIFIER_POSITION =
  /(?:\b(?:from|import)\s*|\b(?:import|require(?:\.resolve)?)\s*\(\s*|\bURL\(\s*|\b(?:vi|jest)\.\w+\(\s*)$/;

/** Inside the (possibly array) first argument of `import.meta.glob(`. */
const GLOB_ARGUMENTS =
  /\bimport\.meta\.glob(?:Eager)?\s*(?:<[^>(]*>)?\s*\(\s*(?:\[[^\]()]*)?$/;

const REGEX_PRECEDING = "(,=:[!&|?{};+-*%<>~^";
const REGEX_KEYWORDS =
  /(?:^|[^\w$])(?:return|typeof|case|void|delete|throw|in|of|yield|await)$/;

/** The source with comments replaced by blanks (newlines are kept). */
export function stripComments(source: string): string {
  const n = source.length;
  let out = "";
  let i = 0;
  let previous = "";

  // Only a string in the position of a module specifier keeps its content; any
  // other string (a message, generated code) is emptied, so code quoted in it
  // is not mistaken for an import.
  const copyString = (quote: string) => {
    const keep =
      SPECIFIER_POSITION.test(out.slice(-40)) ||
      GLOB_ARGUMENTS.test(out.slice(-400));
    out += quote;
    i++;
    while (i < n) {
      const c = source[i] as string;
      if (c === "\\") {
        if (keep) out += c + (source[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (c === "\n") return; // unterminated (e.g. an apostrophe in markup text)
      i++;
      if (c === quote) {
        out += quote;
        return;
      }
      if (keep) out += c;
    }
  };

  const copyRegex = (): boolean => {
    let j = i + 1;
    let inClass = false;
    while (j < n) {
      const c = source[j] as string;
      if (c === "\n") return false;
      if (c === "\\") j += 2;
      else {
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          j++;
          while (j < n && /[a-z]/i.test(source[j] as string)) j++;
          out += "/x/"; // a pattern is not code; keep its place only
          i = j;
          return true;
        }
        j++;
      }
    }
    return false;
  };

  // Template literals are mostly text (messages, generated code). Only the
  // argument of `import(...)` keeps its content, so a computed dynamic import
  // is still seen.
  const copyTemplate = () => {
    const keep = /\bimport\s*\(\s*$/.test(out);
    const start = out.length;
    out += "`";
    i++;
    while (i < n) {
      const c = source[i] as string;
      if (c === "\\") {
        out += c + (source[i + 1] ?? "");
        i += 2;
      } else if (c === "`") {
        out += c;
        i++;
        break;
      } else if (c === "$" && source[i + 1] === "{") {
        out += "${";
        i += 2;
        copyCode(true);
        out += "}";
        i++;
      } else {
        out += c;
        i++;
      }
    }
    if (!keep) {
      const newlines = out.slice(start).replace(/[^\n]/g, "");
      out = `${out.slice(0, start)}\`\`${newlines}`;
    }
  };

  // Copies code until the end of the input or, inside a template substitution,
  // until its closing brace (left unconsumed).
  function copyCode(inSubstitution: boolean): void {
    let depth = 0;
    while (i < n) {
      const c = source[i] as string;
      const next = source[i + 1];
      if (c === "/" && next === "/") {
        while (i < n && source[i] !== "\n") i++;
      } else if (c === "/" && next === "*") {
        const end = source.indexOf("*/", i + 2);
        const stop = end < 0 ? n : end + 2;
        out += " ";
        for (let k = i; k < stop; k++) if (source[k] === "\n") out += "\n";
        i = stop;
      } else if (c === '"' || c === "'") {
        copyString(c);
        previous = '"';
      } else if (c === "`") {
        copyTemplate();
        previous = "`";
      } else if (
        c === "/" &&
        (previous === "" ||
          REGEX_PRECEDING.includes(previous) ||
          REGEX_KEYWORDS.test(out.slice(-12))) &&
        copyRegex()
      ) {
        previous = "/";
      } else {
        if (c === "{") depth++;
        else if (c === "}") {
          if (depth === 0 && inSubstitution) return;
          depth--;
        }
        out += c;
        i++;
        if (!/\s/.test(c)) previous = c;
      }
    }
  }

  copyCode(false);
  return out;
}

/** JSON with comments and trailing commas (tsconfig) as plain JSON. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const STATIC_IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^"'`;]*?\s+from\s+)?(["'])([^"'\n]+)\1/g;
/** Every `import(`, `require(` and `require.resolve(`; each is checked only if its argument is exactly one string literal. */
const LOAD_CALL = /(?<![.\w$])(import|require(?:\s*\.\s*resolve)?)\s*\(/g;
const LITERAL_ARGUMENT = /\s*(["'])([^"'\n\\]*)\1\s*[,)]/y;
const GLOB_CALL = /\bimport\.meta\.glob(?:Eager)?\s*(?:<[^>(]*>)?\s*\(/g;
const GLOB_ARGUMENT = /\s*(\[[^\][()]*\]|(["'])[^"'\n]*\2)\s*[,)]/y;
const URL_REFERENCE =
  /\bnew\s+URL\(\s*(["'])([^"'\n]+)\1\s*,\s*import\.meta\.url/g;
const MOCK =
  /\b(?:vi|jest)\.(?:mock|doMock|unmock|importActual|importMock)\(\s*(["'])([^"'\n]+)\1/g;

/** Written in a comment, with a reason, to vouch for a computed module load. */
const COMPUTED_LOAD_MARKER = "boundary: computed-load";

const lineOf = (text: string, index: number): number => {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
};

const SCRIPT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);
const MARKUP_EXTENSIONS = new Set([
  ".svelte",
  ".astro",
  ".vue",
  ".html",
  ".htm",
]);

/** Whether `extension` (with the dot) is a file kind the check reads. */
export const isScannable = (extension: string): boolean =>
  SCRIPT_EXTENSIONS.has(extension) || MARKUP_EXTENSIONS.has(extension);

/**
 * The code of a markup file with comments removed: HTML comments everywhere,
 * and JavaScript comments inside `<script>` blocks and the `---` frontmatter of
 * an Astro file. Other text is left alone.
 */
function stripMarkupComments(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return source
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(
      /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g,
      (_match, open: string, code: string, close: string) =>
        open + stripComments(code) + close,
    )
    .replace(
      /^(---\r?\n)([\s\S]*?)(\r?\n---)/,
      (_match, open: string, code: string, close: string) =>
        open + stripComments(code) + close,
    );
}

export function scanSource(source: string, extension: string): Scan {
  const text = SCRIPT_EXTENSIONS.has(extension)
    ? stripComments(source)
    : stripMarkupComments(source);
  const references: Reference[] = [];
  const unresolvable: Scan["unresolvable"] = [];
  const unchecked = (index: number, length: number) =>
    unresolvable.push({
      line: lineOf(text, index),
      text:
        text.slice(index, index + Math.min(length + 40, 80)).split("\n")[0] ??
        "",
    });
  const collect = (pattern: RegExp, kind: ReferenceKind) => {
    for (const match of text.matchAll(pattern)) {
      const specifier = match[2] as string;
      const line = lineOf(text, match.index ?? 0);
      if (specifier.includes("${")) {
        unresolvable.push({ line, text: match[0].slice(0, 80) });
      } else references.push({ specifier, kind, line });
    }
  };
  collect(STATIC_IMPORT, "import");
  collect(URL_REFERENCE, "url");
  collect(MOCK, "mock");
  for (const match of text.matchAll(LOAD_CALL)) {
    const start = (match.index ?? 0) + match[0].length;
    LITERAL_ARGUMENT.lastIndex = start;
    const argument = LITERAL_ARGUMENT.exec(text);
    const specifier = argument?.[2];
    if (specifier === undefined || specifier.includes("${")) {
      unchecked(match.index ?? 0, match[0].length);
    } else {
      references.push({
        specifier,
        kind: match[1] === "import" ? "dynamic" : "require",
        line: lineOf(text, match.index ?? 0),
      });
    }
  }
  for (const match of text.matchAll(GLOB_CALL)) {
    const index = match.index ?? 0;
    GLOB_ARGUMENT.lastIndex = index + match[0].length;
    const argument = GLOB_ARGUMENT.exec(text)?.[1];
    const patterns = argument
      ? [...argument.matchAll(/(["'])([^"'\n]*)\1/g)].map((m) => m[2] as string)
      : [];
    const rest = argument
      ?.replace(/(["'])[^"'\n]*\1/g, "")
      .replace(/[[\],\s]/g, "");
    if (!argument || rest || patterns.length === 0)
      unchecked(index, match[0].length);
    else {
      for (const pattern of patterns) {
        references.push({
          specifier: pattern,
          kind: "glob",
          line: lineOf(text, index),
        });
      }
    }
  }
  // A computed load can be vouched for in a comment on its line or the line
  // above, with the reason. It never excuses a reference that can be resolved.
  const lines = source.split("\n");
  const vouched = (line: number) =>
    [lines[line - 1], lines[line - 2]].some((text) =>
      text?.includes(COMPUTED_LOAD_MARKER),
    );
  return {
    references,
    unresolvable: unresolvable.filter((item) => !vouched(item.line)),
  };
}
