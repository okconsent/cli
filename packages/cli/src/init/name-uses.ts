/**
 * Where the site's code uses a name: a cookie banner's global, a TCF API or a
 * name the banner's code declares. Code is read with the tokens of
 * `inline-code.ts`; a component's markup and a page's other attribute values
 * are searched by whole names. Pure: it gets the text and returns offsets.
 */
import {
  CONSENT_TOOLS,
  type ConsentToolSignature,
  TCF_APIS,
  type TcfApi,
} from "@okconsent/schema/consent-tools";
import {
  GLOBAL_OBJECTS,
  isName,
  isPunct,
  rootsOf,
  statementsOf,
  subscriptOf,
  type Token,
  tokenize,
  Unreadable,
} from "./js-tokens";

/** Of ascending offsets in `text`, the first on each line. */
export function firstPerLine(text: string, offsets: number[]): number[] {
  let lineEnd = -1;
  return offsets.filter((offset) => {
    if (offset <= lineEnd) return false;
    lineEnd = text.indexOf("\n", offset);
    if (lineEnd === -1) lineEnd = text.length;
    return true;
  });
}

/** TypeScript declarations after `declare` that end with a body in braces. */
const DECLARED_BODIES = new Set([
  "global",
  "namespace",
  "module",
  "class",
  "enum",
]);
const DECLARE_KINDS = new Set([
  ...DECLARED_BODIES,
  "const",
  "let",
  "var",
  "function",
  "type",
  "interface",
]);
const CLOSING: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/**
 * The tokens of TypeScript's declarations, which declare types and no
 * variable: `declare const|let|var|function|class|global|namespace|module|enum|type|interface …`
 * and `interface X { … }`, each from its first token to its `;`, the end of
 * its line or the `}` of its body.
 */
function typeOnlyTokens(tokens: Token[]): Set<number> {
  const skipped = new Set<number>();
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    const atStart =
      previous === undefined ||
      token?.newline === true ||
      isPunct(previous, ";") ||
      isPunct(previous, "{") ||
      isPunct(previous, "}");
    if (!atStart) continue;
    const declare =
      isName(token, "declare") &&
      isName(next) &&
      DECLARE_KINDS.has(next?.value ?? "");
    const iface =
      isName(token, "interface") &&
      isName(next) &&
      !next?.newline &&
      (isPunct(tokens[index + 2], "{") || isName(tokens[index + 2], "extends"));
    if (!declare && !iface) continue;
    const body =
      iface ||
      DECLARED_BODIES.has(next?.value ?? "") ||
      isName(next, "interface");
    const closing: string[] = [];
    let end = index + 1;
    for (; end < tokens.length; end++) {
      const current = tokens[end];
      if (
        closing.length === 0 &&
        end > index + 1 &&
        current?.newline &&
        !body
      ) {
        end--;
        break;
      }
      if (current?.type !== "punct") continue;
      const close = CLOSING[current.value];
      if (close) {
        closing.push(close);
      } else if (current.value === closing.at(-1)) {
        closing.pop();
        if (closing.length === 0 && body && current.value === "}") break;
      } else if (closing.length === 0 && current.value === ";") {
        break;
      }
    }
    for (let at = index; at <= Math.min(end, tokens.length - 1); at++) {
      skipped.add(at);
    }
    index = end;
  }
  return skipped;
}

/**
 * Where markup uses `name`: as a whole name followed by `.`, `?.`, `(` or `[`
 * (on `window`, `self` or `globalThis` too), the first on each line; not
 * right after `/` or `-`, where it is part of a path or a file's name
 * (`/vendor/klaro.css`). Markup is not read as code, so a mention in text
 * such as `Cookiebot.` counts as well.
 */
function markupUsesOf(markup: string, name: string, words = false): number[] {
  const escaped = name.replace(/[$]/g, "\\$");
  const after = words ? "(?![\\w$])" : "(?=\\s*(?:\\?\\.|[.(\\[]))";
  const pattern = new RegExp(
    `(?<![\\w$./-])(?:(?:window|self|globalThis)\\s*\\.\\s*)?${escaped}${after}`,
    "g",
  );
  return firstPerLine(
    markup,
    [...markup.matchAll(pattern)].map(
      (match) => match.index + match[0].length - name.length,
    ),
  );
}

/**
 * How a text is searched: `code`, read as code (an inline script, an
 * attribute's handler, a plain JavaScript file); `loose`, read as code where
 * any object's property of that name counts too (TypeScript, JSX and
 * components, where the global object hides behind casts and aliases such as
 * `const w = window as …`); `markup`, by whole names followed by `.`, `?.`,
 * `(` or `[` (`markupUsesOf`), for a banner's globals; `words`, markup by
 * whole names with nothing needed after them, for a name the banner's code
 * declares (`x-on:click="openCookieSettings"`, `on:click={openCookieSettings}`).
 */
export type UseMode = "code" | "loose" | "markup" | "words";

/**
 * Where `text` uses `name` as a variable: the offset of the first use on each
 * line, so a whole script file names every line that would break.
 */
export function usesOf(
  text: string,
  name: string,
  mode: UseMode = "code",
): number[] {
  if (mode === "markup" || mode === "words") {
    return markupUsesOf(text, name, mode === "words");
  }
  let tokens: Token[];
  try {
    tokens = tokenize(text).tokens;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    const escaped = name.replace(/[$]/g, "\\$");
    // Not another object's property, except the global object's or a
    // parenthesised one's (`(window as any).Name`); any object's when loose.
    const before =
      mode === "loose"
        ? "(?<![\\w$])"
        : "(?:(?<![\\w$.])|(?<=(?:\\b(?:window|self|globalThis)|\\))\\s*\\??\\.\\s*))";
    return firstPerLine(
      text,
      [...text.matchAll(new RegExp(`${before}${escaped}(?![\\w$])`, "g"))].map(
        (match) => match.index,
      ),
    );
  }
  // A TypeScript declaration declares no variable: it neither uses nor hides the name.
  const typeOnly = typeOnlyTokens(tokens);
  /** A property (`x.Name`, `x?.Name`) at `index`. */
  const property = (index: number) =>
    isPunct(tokens[index - 1], ".") || isPunct(tokens[index - 1], "?.");
  /**
   * The global itself at `index`: `window["Name"]` starting there, or the
   * name as `window.Name` (`self`, `globalThis`), as a property after a
   * closing parenthesis (`(window as any).Name`), and, when loose, as any
   * object's property (`w.Name`).
   */
  const globalUse = (index: number) =>
    subscriptOf(text, tokens, index) === name ||
    (isName(tokens[index], name) &&
      property(index) &&
      ((isName(tokens[index - 2]) &&
        GLOBAL_OBJECTS.has(tokens[index - 2]?.value ?? "")) ||
        isPunct(tokens[index - 2], ")") ||
        mode === "loose"));
  let own = false;
  try {
    // Code that declares the name at its top level has a variable of its own,
    // unless it copies the global into it (`var Name = window.Name`, behind a
    // cast or by a subscript too).
    own = statementsOf(tokens).some(
      (s) =>
        !typeOnly.has(s.from) &&
        s.declared.includes(name) &&
        !tokens.slice(s.from, s.to).some((_, at) => globalUse(s.from + at)),
    );
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
  }
  return firstPerLine(
    text,
    tokens
      .filter((token, index) => {
        if (typeOnly.has(index)) return false;
        if (globalUse(index)) return true;
        if (!isName(token, name) || own || property(index)) return false;
        const previous = tokens[index - 1];
        return !(
          (isPunct(previous, "{") || isPunct(previous, ",")) &&
          isPunct(tokens[index + 1], ":")
        );
      })
      .map((token) => token.start),
  );
}

/** A call from the site's markup (an `onclick` and the like) into a cookie banner. */
export interface ToolCall {
  tool: string;
  /** The banner's global the code uses. */
  name: string;
  /** Where in the code. */
  offset: number;
}

/**
 * The cookie banners whose globals `code` uses, such as `UC_UI` in
 * `onclick="UC_UI.showSecondLayer()"`: once the banner is gone, it throws.
 * One call per banner and line, the first on it. `mode`: how `code` is
 * searched (`UseMode`). `withCalls`: the banners (by id) whose other call
 * names (`calls`, `showPreferences`) count too, those being removed.
 */
export function toolCallsIn(
  code: string,
  tools: readonly ConsentToolSignature[] = CONSENT_TOOLS,
  mode: UseMode = "code",
  withCalls: readonly string[] = [],
): ToolCall[] {
  return tools.flatMap((tool) => {
    const uses = [
      ...rootsOf(tool),
      ...(withCalls.includes(tool.id) ? (tool.calls ?? []) : []),
    ]
      .flatMap((name) =>
        usesOf(code, name, mode).map((offset) => ({
          tool: tool.id,
          name,
          offset,
        })),
      )
      .sort((a, b) => a.offset - b.offset);
    const first = new Set(
      firstPerLine(
        code,
        uses.map((use) => use.offset),
      ),
    );
    return uses.filter((use) => first.has(use.offset));
  });
}

/**
 * The TCF and US Privacy API calls in `code` (`TCF_APIS`), in order: the
 * first of each API on each line. `mode`: as for `toolCallsIn`.
 */
export function tcfCallsIn(
  code: string,
  mode: UseMode = "code",
): { name: TcfApi; offset: number }[] {
  return TCF_APIS.flatMap((name) =>
    usesOf(code, name, mode).map((offset) => ({ name, offset })),
  ).sort((a, b) => a.offset - b.offset);
}
