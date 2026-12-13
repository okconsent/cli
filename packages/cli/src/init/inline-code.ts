/**
 * Decides what of an inline `<script>` is another cookie banner's own code, so
 * `remove-tools` can cut that out and keep the site's own code next to it.
 * Pure: it gets the script's text and the signatures of the banners found in
 * it, and returns what to cut or what to leave to a person.
 *
 * It reads the script as JavaScript does, without a parser: tokens (strings,
 * template literals, comments, regular expressions, a template's output tags)
 * and the statements at the script's top level (semicolons, automatic
 * semicolon insertion, blocks). A statement is the banner's only when it is
 * self-contained and holds nothing of the site's:
 *
 * - a declaration or expression without any function, led by one of the
 *   banner's globals or by a name the banner's code declared
 *   (`CookieConsent.run({...})`, `var complianz = {...}`, `cc.run({...})`);
 * - an empty `function OptanonWrapper() {}` (a non-empty body is the site's
 *   code, which OneTrust calls);
 * - the import of the banner's npm package;
 * - a `<script>` element the code creates (`document.createElement("script")`)
 *   and gives the banner's address, with every statement that uses it: it is
 *   the banner's as a `<script src>` is;
 * - any statement, functions in it included, that uses the banner and
 *   otherwise only the browser's names, the consent frameworks' APIs and
 *   settings only the banner's code reads, where the browser serves only the
 *   banner: in a function body only to build its loader, to log or to register
 *   a listener, except in the vendor's own functions (consentmanager's
 *   `cmp_*`). A function run at once that loads it and a listener that only
 *   logs are the banner's; one that changes the page, loads another address,
 *   starts a timer or calls `gtag` is the site's.
 *
 * A name the banner's code declares that `elsewhere` (the site's other inline
 * code) uses also leaves the script to a person.
 *
 * Everything else that names the banner, the site's code that uses what would
 * be cut, and any script it cannot read safely, it leaves unchanged and names
 * the lines a person changes by hand.
 */
import {
  type ConsentToolSignature,
  consentToolSignals,
  TCF_APIS,
} from "@okconsent/schema/consent-tools";
import {
  BEFORE_EXPRESSION,
  GLOBAL_OBJECTS,
  isName,
  isPunct,
  rootsOf,
  type Statement,
  statementsOf,
  subscriptOf,
  type Token,
  tokenize,
  Unreadable,
} from "./js-tokens";
import { type UseMode, usesOf } from "./name-uses";

/** Why a part is left to a person. */
export type ManualReason =
  /** A function named as the banner's callback whose body is the site's code. */
  | "callback"
  /** The banner's code inside the site's own statement. */
  | "mixed"
  /** The site's code that works with a name the mixed statement uses. */
  | "related"
  /** The site's code that uses the banner or what its code declares. */
  | "uses-tool"
  /** The banner's own code, in a script that stays unchanged for other lines. */
  | "tool-code"
  /** The banner's own code, whose cut would join the statements around it. */
  | "unsafe-cut"
  /** A line that names the banner, in a script that cannot be read safely. */
  | "unreadable"
  /** The banner's own code declares a name that other code of the site uses. */
  | "used-elsewhere";

/** A statement (or line) of the script, as offsets into its text. */
export interface CodePart {
  /** The banner's signature id. */
  tool: string;
  /** What identified it: a snippet, a package, or one of the banner's names. */
  matched: string;
  start: number;
  end: number;
}

export interface CutPart extends CodePart {
  /** What to cut: the statement, with its line where it is alone on it. */
  cut: { start: number; end: number };
}

export interface ManualPart extends CodePart {
  reason: ManualReason;
  /** `used-elsewhere`: the other code that uses `matched`, by its index in `elsewhere`, and where in it. */
  usedIn?: { index: number; offset: number }[];
}

export type ScriptPlan =
  /** The banner is only named in comments: nothing to remove. */
  | { kind: "none" }
  /** Everything in the script is the banners' code: remove the element. */
  | { kind: "whole" }
  /** Cut these statements out; the rest is the site's code and stays. */
  | { kind: "parts"; parts: CutPart[] }
  /** Leave the script unchanged; a person changes these lines. */
  | { kind: "manual"; parts: ManualPart[] };

/** `=` and the compound assignments. */
const ASSIGNMENTS = /^(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=$/;

/** The literals that are names: a loader's attribute may be set to them. */
const LITERALS = new Set(["true", "false", "null"]);

/** Where a loader puts its `<script>`, as written before `(element)`. */
const LOADER_PLACES = [
  "document.head.appendChild",
  "document.body.appendChild",
  "document.documentElement.appendChild",
  "document.currentScript.parentElement.appendChild",
  "document.currentScript.parentNode.appendChild",
  'document.getElementsByTagName("head")[0].appendChild',
  'document.getElementsByTagName("body")[0].appendChild',
];

/** Words of the language: never a variable. */
const KEYWORDS = new Set(
  [
    "break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof",
    "let new return super switch this throw try typeof var void while with yield async await of null true false undefined arguments get set static",
  ]
    .join(" ")
    .split(" "),
);

/**
 * Names that are nobody's code on the page: the browser's and the language's
 * own, and the consent frameworks' APIs every TCF tool provides (`TCF_APIS`).
 */
const NEUTRAL = new Set([
  ...[
    "window self globalThis document navigator location history screen console JSON Math Date Object Array String Number Boolean RegExp Error TypeError Promise Symbol Map Set WeakMap WeakSet Intl Reflect",
    "encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape parseInt parseFloat isNaN isFinite setTimeout clearTimeout setInterval clearInterval requestAnimationFrame",
    "addEventListener removeEventListener attachEvent detachEvent dispatchEvent postMessage frames parent top localStorage sessionStorage performance fetch XMLHttpRequest Image Event CustomEvent URL URLSearchParams MutationObserver matchMedia getComputedStyle btoa atob NaN Infinity",
  ]
    .join(" ")
    .split(" "),
  ...TCF_APIS,
]);

/** `from "x"`, `import "x"`, `require("x")`, and a stylesheet's `@import url("x")`. */
const IMPORT =
  /(?:\bfrom|\bimport|\brequire)\s*(?:url)?\(?\s*["']([^"']+)["']/g;

/** `@scope/name/deep` and `name/deep` are the packages `@scope/name` and `name`. */
function packageOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : (parts[0] ?? specifier);
}

/** The packages `text` imports or requires. */
export function importedPackages(text: string): string[] {
  return [...text.matchAll(IMPORT)].map((match) => packageOf(match[1] ?? ""));
}

/** Where `text` imports or requires the package `name` or one of its subpaths. */
export function importOffsets(text: string, name: string): number[] {
  return [...text.matchAll(IMPORT)].flatMap((match) =>
    packageOf(match[1] ?? "") === name ? [match.index] : [],
  );
}

function read(script: string) {
  const { tokens, comments } = tokenize(script);
  const statements = statementsOf(tokens);
  /** The statement's code, its comments blanked. */
  const code = (statement: Statement) => {
    let text = script.slice(statement.start, statement.end);
    for (const comment of comments) {
      if (comment.start < statement.start || comment.end > statement.end) {
        continue;
      }
      const from = comment.start - statement.start;
      const to = comment.end - statement.start;
      text = text.slice(0, from) + " ".repeat(to - from) + text.slice(to);
    }
    return text;
  };
  /** The statement's code without its comments, strings, template texts and regular expressions. */
  const bareCode = (statement: Statement) => {
    let text = code(statement);
    for (const token of tokens.slice(statement.from, statement.to)) {
      if (
        token.type !== "string" &&
        token.type !== "regex" &&
        token.type !== "template"
      ) {
        continue;
      }
      const from = token.start - statement.start;
      const to = token.end - statement.start;
      text = text.slice(0, from) + " ".repeat(to - from) + text.slice(to);
    }
    return text;
  };
  const plain = (statement: Statement) =>
    tokens.slice(statement.from, statement.to).every((token, offset) => {
      if (isName(token, "function") || isName(token, "class")) return false;
      if (isPunct(token, "=>")) return false;
      // A block after `)`: a method's body.
      const previous = tokens[statement.from + offset - 1];
      return !(isPunct(token, "{") && isPunct(previous, ")"));
    });
  /** The names a statement uses: not a property, except of `window` and the like. */
  const references = (statement: Statement) => {
    const names = new Set<string>();
    for (let index = statement.from; index < statement.to; index++) {
      const token = tokens[index] as Token;
      const subscript = subscriptOf(script, tokens, index);
      if (subscript !== undefined) names.add(subscript);
      if (token.type !== "name") continue;
      const previous = tokens[index - 1];
      const property = isPunct(previous, ".") || isPunct(previous, "?.");
      if (!property || GLOBAL_OBJECTS.has(tokens[index - 2]?.value ?? "")) {
        names.add(token.value);
      }
    }
    return names;
  };
  /** `var s = document.createElement("script")`: the name of the element it creates. */
  const createsScript = (statement: Statement): string | undefined => {
    const [name] = statement.declared;
    const value = tokens
      .slice(statement.from + 3, statement.to)
      .filter((token) => !isPunct(token, ";"));
    const [object, dot, method, open, tag, close] = value;
    return statement.kind === "var" &&
      statement.declared.length === 1 &&
      isPunct(tokens[statement.from + 2], "=") &&
      value.length === 6 &&
      isName(object, "document") &&
      isPunct(dot, ".") &&
      isName(method, "createElement") &&
      isPunct(open, "(") &&
      tag?.type === "string" &&
      script.slice(tag.start + 1, tag.end - 1).toLowerCase() === "script" &&
      isPunct(close, ")")
      ? name
      : undefined;
  };
  /**
   * A template tag where no value stands: at the statement's start, after a
   * value (`)`, `]`, `}`, a name, a literal), or right before a name, a
   * literal or another tag (`{{ if .X }}UC_UI.show();`, `<%= raw @js %>x`).
   * Such a tag writes code of its own around the statement's.
   */
  const tagOutsideValue = (statement: Statement) =>
    tokens.slice(statement.from, statement.to).some((token, offset) => {
      if (token.type !== "tag") return false;
      const previous =
        offset === 0 ? undefined : tokens[statement.from + offset - 1];
      const next = tokens[statement.from + offset + 1];
      const afterValue =
        previous === undefined ||
        (previous.type === "punct" &&
          [")", "]", "}"].includes(previous.value)) ||
        (previous.type === "name" && !BEFORE_EXPRESSION.has(previous.value)) ||
        ["string", "number", "regex", "tag"].includes(previous.type) ||
        (previous.type === "template" &&
          (previous.value === "full" || previous.value === "tail"));
      const beforeValue =
        next !== undefined &&
        (["name", "string", "number", "tag"].includes(next.type) ||
          (next.type === "template" &&
            (next.value === "full" || next.value === "head")));
      return afterValue || beforeValue;
    });
  /**
   * `el.src = "…"` or `el.setAttribute("src", "…")`: whether the statement
   * sets the address of `element`, and the address when it is one plain
   * string (no condition, no concatenation).
   */
  const setsSource = (
    statement: Statement,
    element: string,
  ): { sets: boolean; address?: string } => {
    const [object, dot, member, after, ...rest] = tokens.slice(
      statement.from,
      statement.to,
    );
    if (!isName(object, element) || !isPunct(dot, ".")) return { sets: false };
    const literal = (value: Token[]) =>
      value.length === 1 && value[0]?.type === "string"
        ? script.slice(value[0].start + 1, value[0].end - 1)
        : undefined;
    const withoutSemicolon = rest.filter((token) => !isPunct(token, ";"));
    if (isName(member, "src") && isPunct(after, "=")) {
      const address = literal(withoutSemicolon);
      return { sets: true, ...(address !== undefined ? { address } : {}) };
    }
    const [name, comma, ...value] = withoutSemicolon;
    if (
      isName(member, "setAttribute") &&
      isPunct(after, "(") &&
      name?.type === "string" &&
      script.slice(name.start + 1, name.end - 1).toLowerCase() === "src" &&
      isPunct(comma, ",") &&
      isPunct(value.at(-1), ")")
    ) {
      const address = literal(value.slice(0, -1));
      return { sets: true, ...(address !== undefined ? { address } : {}) };
    }
    return { sets: false };
  };
  /**
   * A setting only sets: its leading `=` is its one assignment, and nothing in
   * it is called (`window.siteLang = (localStorage.setItem(…), "de")` is not).
   */
  const setsOnly = (statement: Statement) => {
    const code = tokens.slice(statement.from, statement.to);
    const first = code.findIndex((token) => isPunct(token, "="));
    return code.every((token, offset) => {
      if (offset === first) return true;
      if (changes(token)) return false;
      const previous = code[offset - 1];
      if (taggedCall(token, previous)) return false;
      return !(
        isPunct(token, "(") &&
        ((isName(previous) && !KEYWORDS.has(previous?.value ?? "")) ||
          isName(previous, "import") ||
          isPunct(previous, "?.") ||
          isPunct(previous, ")") ||
          isPunct(previous, "]"))
      );
    });
  };
  /**
   * A statement in one of a loader's other shapes and nothing else: it gives
   * `element` a property, a `data-` value or an attribute other than `src`
   * as a literal, or appends it to the head or the body.
   */
  const loaderStep = (statement: Statement, element: string): boolean => {
    const all = tokens.slice(statement.from, statement.to);
    const code = isPunct(all.at(-1), ";") ? all.slice(0, -1) : all;
    const content = (token: Token) =>
      script.slice(token.start + 1, token.end - 1);
    const literal = (value: Token[]) =>
      value.length === 1 &&
      (value[0]?.type === "string" ||
        value[0]?.type === "number" ||
        LITERALS.has(value[0]?.value ?? ""));
    const [object, dot, name, after, ...value] = code;
    if (isName(object, element) && isPunct(dot, ".") && isName(name)) {
      if (isPunct(after, "=")) {
        return (name?.value ?? "").toLowerCase() !== "src" && literal(value);
      }
      const [key, assign, ...given] = value;
      if (isName(name, "dataset") && isPunct(after, ".")) {
        return isName(key) && isPunct(assign, "=") && literal(given);
      }
      if (isName(name, "setAttribute") && isPunct(after, "(")) {
        return (
          key?.type === "string" &&
          content(key).toLowerCase() !== "src" &&
          isPunct(assign, ",") &&
          isPunct(given.at(-1), ")") &&
          literal(given.slice(0, -1))
        );
      }
      return false;
    }
    const plainTokens = code.every((token) =>
      ["name", "punct", "string", "number"].includes(token.type),
    );
    const written = code
      .map((token) =>
        token.type === "string"
          ? `"${content(token).toLowerCase()}"`
          : token.type === "number"
            ? script.slice(token.start, token.end)
            : token.value,
      )
      .join("");
    return (
      plainTokens &&
      LOADER_PLACES.some((place) => written === `${place}(${element})`)
    );
  };
  return {
    statements,
    code,
    bareCode,
    tagOutsideValue,
    setsSource,
    loaderStep,
    setsOnly,
    plain,
    references,
    createsScript,
    scope: (statement: Statement) =>
      scopeOf(tokens, statement.from, statement.to),
    serves: (
      statement: Statement,
      tool: ConsentToolSignature,
      own: Set<string>,
      intoBanner: boolean,
    ) => browserServesTool(script, tokens, statement, tool, own, intoBanner),
  };
}

/**
 * The names code in `tokens[from, to)` uses without declaring them itself
 * (its free names). Names it declares anywhere in it (`var`, `let`, `const`,
 * functions, parameters, `catch`, plain assignments) count as its own: scopes
 * are not told apart.
 */
function scopeOf(tokens: Token[], from: number, to: number) {
  const declared = new Set<string>();
  /** Names a `var`, `let`, `const`, function, class or parameter binds. */
  const bound = new Set<string>();
  /** Plain assignments inside a group (a body, an argument): `x = …`. */
  const assignments: { name: string; index: number }[] = [];
  /** Reads of `window.x`: the global, whatever local of that name exists. */
  const globals = new Set<string>();
  const used: string[] = [];
  let depth = 0;
  let list: number | undefined; // the depth of an open `var` list
  let expectName = false;
  /** Names in the group that opens at `open`: parameters. */
  const parameters = (open: number, close: number) => {
    for (let index = open + 1; index < close; index++) {
      const token = tokens[index];
      const previous = tokens[index - 1];
      if (
        isName(token) &&
        ["(", ",", "{", "[", "..."].some((value) => isPunct(previous, value))
      ) {
        declared.add(token?.value ?? "");
        bound.add(token?.value ?? "");
      }
    }
  };
  const matching = (open: number) => {
    let level = 0;
    for (let index = open; index < to; index++) {
      if (isPunct(tokens[index], "(")) level++;
      if (isPunct(tokens[index], ")") && --level === 0) return index;
    }
    return to;
  };
  for (let index = from; index < to; index++) {
    const token = tokens[index] as Token;
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    if (
      (token.type === "punct" && ["(", "[", "{"].includes(token.value)) ||
      (token.type === "template" && token.value === "head")
    ) {
      depth++;
      if (
        isPunct(token, "(") &&
        (isName(previous, "function") ||
          isName(previous, "catch") ||
          isName(tokens[index - 2], "function"))
      ) {
        parameters(index, matching(index));
      }
      continue;
    }
    if (
      (token.type === "punct" && [")", "]", "}"].includes(token.value)) ||
      (token.type === "template" && token.value === "tail")
    ) {
      depth--;
      if (list !== undefined && depth < list) list = undefined;
      continue;
    }
    if (isPunct(token, "=>") && isPunct(previous, ")")) {
      let level = 0;
      for (let back = index - 1; back >= from; back--) {
        if (isPunct(tokens[back], ")")) level++;
        if (isPunct(tokens[back], "(") && --level === 0) {
          parameters(back, index - 1);
          break;
        }
      }
      continue;
    }
    if (list === depth && isPunct(token, ",")) expectName = true;
    if (list === depth && isPunct(token, ";")) list = undefined;
    if (token.type !== "name") continue;
    const value = token.value;
    if (value === "var" || value === "let" || value === "const") {
      list = depth;
      expectName = true;
      continue;
    }
    if ((value === "function" || value === "class") && isName(next)) {
      declared.add(next?.value ?? "");
      bound.add(next?.value ?? "");
      index++;
      continue;
    }
    if (KEYWORDS.has(value)) continue;
    const property = isPunct(previous, ".") || isPunct(previous, "?.");
    const global =
      property && GLOBAL_OBJECTS.has(tokens[index - 2]?.value ?? "");
    if (property && !global) continue;
    const key = isPunct(previous, "{") || isPunct(previous, ",");
    if (key && isPunct(next, ":")) continue;
    // A method's name (`{ onConsent() { … } }`) is a key, not a variable.
    // Its body starts on the line of its `)`: `f()` and a `{` on the next
    // line are a call and a block.
    if (
      key &&
      isPunct(next, "(") &&
      isPunct(tokens[matching(index + 1) + 1], "{") &&
      !tokens[matching(index + 1) + 1]?.newline
    ) {
      continue;
    }
    if (expectName && list === depth) {
      declared.add(value);
      bound.add(value);
      expectName = false;
      continue;
    }
    if (isPunct(next, "=>")) {
      declared.add(value);
      bound.add(value);
      continue;
    }
    if (isPunct(next, "=")) {
      declared.add(value);
      if (depth > 0) assignments.push({ name: value, index });
      continue;
    }
    if (global) globals.add(value);
    used.push(value);
  }
  return {
    free: [
      ...new Set([...used.filter((name) => !declared.has(name)), ...globals]),
    ],
    /** Assignments in a group to names nothing in the statement binds. */
    assigns: assignments.filter(({ name }) => !bound.has(name)),
  };
}

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
const opens = (token: Token | undefined) =>
  (token?.type === "punct" && OPENERS.has(token.value)) ||
  (token?.type === "template" && token.value === "head");
const closes = (token: Token | undefined) =>
  (token?.type === "punct" && CLOSERS.has(token.value)) ||
  (token?.type === "template" && token.value === "tail");

/** The index of the token that closes the group opening at `open`. */
function closing(tokens: Token[], open: number, to: number): number {
  let depth = 0;
  for (let index = open; index < to; index++) {
    if (opens(tokens[index])) depth++;
    else if (closes(tokens[index]) && --depth === 0) return index;
  }
  return to;
}

/** Function bodies in `tokens[from, to)`, with the name a function is bound to. */
function functionBodies(tokens: Token[], from: number, to: number) {
  const bodies: { start: number; end: number; name?: string }[] = [];
  for (let index = from; index < to; index++) {
    const token = tokens[index];
    if (isName(token, "function")) {
      let params = index + 1;
      const named = isName(tokens[params]) ? tokens[params]?.value : undefined;
      if (named !== undefined) params++;
      if (!isPunct(tokens[params], "(")) continue;
      const open = closing(tokens, params, to) + 1;
      if (!isPunct(tokens[open], "{")) continue;
      // `name = function`, `window.name = function`.
      const bound = isPunct(tokens[index - 1], "=")
        ? tokens[index - 2]?.value
        : undefined;
      const name = named ?? bound;
      bodies.push({
        start: open + 1,
        end: closing(tokens, open, to),
        ...(name !== undefined ? { name } : {}),
      });
    } else if (
      isPunct(token, "{") &&
      isPunct(tokens[index - 1], ")") &&
      !isName(tokens[index - 2], "function")
    ) {
      // A method's body (`onConsent() { … }`), or a block after a head:
      // either way code that runs later or under a condition.
      bodies.push({ start: index + 1, end: closing(tokens, index, to) });
    } else if (isPunct(token, "=>")) {
      if (isPunct(tokens[index + 1], "{")) {
        bodies.push({
          start: index + 2,
          end: closing(tokens, index + 1, to),
        });
        continue;
      }
      let end = index + 1;
      for (let depth = 0; end < to; end++) {
        const inside = tokens[end];
        if (opens(inside)) depth++;
        else if (closes(inside)) {
          if (depth === 0) break;
          depth--;
        } else if (
          depth === 0 &&
          (isPunct(inside, ",") || isPunct(inside, ";"))
        ) {
          break;
        }
      }
      bodies.push({ start: index + 1, end });
    }
  }
  return bodies;
}

/** A tagged template after its tag: `` fetch`/track` `` calls `fetch`. */
const taggedCall = (token: Token | undefined, previous: Token | undefined) =>
  token?.type === "template" &&
  (token.value === "full" || token.value === "head") &&
  ((isName(previous) && !KEYWORDS.has(previous?.value ?? "")) ||
    isPunct(previous, ")") ||
    isPunct(previous, "]"));

/** `=`, a compound assignment, `++` or `--`: the token changes something. */
const changes = (token: Token | undefined) =>
  token?.type === "punct" &&
  (ASSIGNMENTS.test(token.value) ||
    token.value === "++" ||
    token.value === "--");

/** Methods that only look something up or compute a value. */
const READS = new Set([
  "getElementById",
  "getElementsByClassName",
  "getElementsByName",
  "getElementsByTagName",
  "querySelector",
  "querySelectorAll",
  "getItem",
  "getAttribute",
  "getTime",
  "charAt",
  "concat",
  "endsWith",
  "includes",
  "indexOf",
  "join",
  "lastIndexOf",
  "padEnd",
  "padStart",
  "slice",
  "split",
  "startsWith",
  "substr",
  "substring",
  "toLowerCase",
  "toString",
  "toUpperCase",
  "trim",
]);

/** Functions of the language that only compute a value. */
const PURE_CALLS = new Set([
  "Boolean",
  "Date",
  "Number",
  "String",
  "decodeURIComponent",
  "encodeURIComponent",
  "parseFloat",
  "parseInt",
]);

/**
 * Whether the code in `tokens[start, end)` only reads: it assigns and updates
 * nothing, and calls only lookups and string methods (`READS`), functions of
 * the language that compute a value (`PURE_CALLS`) and the tool's own names.
 * Tokens `skip` accepts (function bodies, checked on their own) are left out.
 */
function onlyReads(
  tokens: Token[],
  start: number,
  end: number,
  own: Set<string>,
  skip: (index: number) => boolean,
): boolean {
  const member = (token: Token | undefined) =>
    isPunct(token, ".") || isPunct(token, "?.");
  for (let index = start; index < end; index++) {
    if (skip(index)) continue;
    const token = tokens[index];
    if (changes(token) || taggedCall(token, tokens[index - 1])) return false;
    if (!isPunct(token, "(")) continue;
    // An optional call, `fetch?.(…)`, calls the name before its `?.`.
    const call = isPunct(tokens[index - 1], "?.") ? index - 1 : index;
    const callee = tokens[call - 1];
    // Calling what a call returns: `f()()`, `a[0]()`; loading a module.
    if (isPunct(callee, ")") || isPunct(callee, "]")) return false;
    if (isName(callee, "import")) return false;
    if (
      !isName(callee) ||
      KEYWORDS.has(callee?.value ?? "") ||
      isName(tokens[call - 2], "function")
    ) {
      continue;
    }
    const name = callee?.value ?? "";
    if (member(tokens[call - 2])) {
      let root = call - 1;
      while (member(tokens[root - 1]) && isName(tokens[root - 2])) root -= 2;
      // A read, except on `location`, whose methods navigate.
      const onLocation = tokens
        .slice(root, call - 1)
        .some((part) => isName(part, "location"));
      if (READS.has(name) && !onLocation) continue;
      // A method of the tool: `UC_UI.showSecondLayer()`, `window.UC_UI.x()`.
      if (GLOBAL_OBJECTS.has(tokens[root]?.value ?? "")) root += 2;
      if (root < call - 1 && own.has(tokens[root]?.value ?? "")) continue;
      return false;
    }
    // A method's definition: `{ onConsent() { … } }`.
    if (
      (isPunct(tokens[index - 2], "{") || isPunct(tokens[index - 2], ",")) &&
      isPunct(tokens[closing(tokens, index, end) + 1], "{")
    ) {
      continue;
    }
    if (own.has(name) || PURE_CALLS.has(name)) continue;
    return false;
  }
  return true;
}

/**
 * With `intoBanner`, what the statement gives the tool: the arguments of its
 * leading call (`UC_UI.showSecondLayer(…)`, `CookieConsent.run({…})`) or the
 * value of its leading assignment (`_iub.csConfiguration = {…}`).
 */
function inputOf(
  tokens: Token[],
  from: number,
  to: number,
): { start: number; end: number } | undefined {
  let at = from;
  if (
    GLOBAL_OBJECTS.has(tokens[at]?.value ?? "") &&
    isPunct(tokens[at + 1], ".")
  ) {
    at += 2;
  }
  if (!isName(tokens[at])) return undefined;
  at++;
  while (
    (isPunct(tokens[at], ".") || isPunct(tokens[at], "?.")) &&
    isName(tokens[at + 1])
  ) {
    at += 2;
  }
  if (isPunct(tokens[at], "(")) {
    return { start: at + 1, end: closing(tokens, at, to) };
  }
  if (isPunct(tokens[at], "=")) return { start: at + 1, end: to };
  return undefined;
}

/** Names that are no use of the page: the global object, the TCF APIs, the language's values. */
const NOT_THE_PAGE = new Set([
  ...GLOBAL_OBJECTS,
  ...TCF_APIS,
  "NaN",
  "Infinity",
]);
const APPENDS = new Set(["appendChild", "insertBefore", "append", "prepend"]);

/** The methods of `this` a callback may call: Osano's documented popup methods. */
const THIS_METHODS = new Set(["hasConsented", "hasAnswered"]);

/**
 * The vendor's own functions whose bodies are not checked: consentmanager's
 * documented stub code. A function of any other name is the site's code.
 */
const VENDOR_STUBS = new Set([
  "cmp_getlang",
  "cmp_addFrame",
  "cmp_rc",
  "cmp_stub",
  "cmp_msghandler",
  "cmp_setStub",
]);

/**
 * Whether the browser's names in a statement serve only the tool. Wherever
 * the statement is checked they may only log (`console.*`), register a
 * listener, build the tool's loader in a loader's shapes, use
 * `document.head`, `body` or `currentScript` as a bare condition or to append
 * the loader, and call Osano's popup methods on `this` (`THIS_METHODS`);
 * anything else of the browser
 * (changing the page, loading another address, timers, `fetch`, …) is the
 * site's. Not checked: the bodies of consentmanager's stub functions
 * (`VENDOR_STUBS`), and, in a call into the tool (`intoBanner`), what the
 * tool is given, which may only read (`onlyReads`); its callbacks and the
 * rest of the statement are checked.
 */
function browserServesTool(
  text: string,
  tokens: Token[],
  statement: Statement,
  tool: ConsentToolSignature,
  own: Set<string>,
  intoBanner: boolean,
): { serves: boolean; loads: boolean } {
  const NO = { serves: false, loads: false };
  const { from, to } = statement;
  const roots = new Set(rootsOf(tool));
  const bodies = functionBodies(tokens, from, to);
  const vendor = bodies.filter(
    (body) =>
      body.name !== undefined &&
      VENDOR_STUBS.has(body.name) &&
      roots.has(body.name) &&
      !tool.snippets.includes(body.name),
  );
  const inside = (list: typeof bodies, index: number) =>
    list.some((body) => index >= body.start && index < body.end);
  // A call into the tool gives it only its input; the rest of the statement
  // (`UC_UI.show(), document.body.classList.add(…)`) is checked, and in the
  // input the browser is only read.
  const input = intoBanner ? inputOf(tokens, from, to) : undefined;
  const inInput = (index: number) =>
    input !== undefined && index >= input.start && index < input.end;
  const checked = (index: number) =>
    !inside(vendor, index) && (inside(bodies, index) || !inInput(index));
  if (
    input !== undefined &&
    !onlyReads(
      tokens,
      input.start,
      input.end,
      own,
      (index) => inside(bodies, index) || inside(vendor, index),
    )
  ) {
    return NO;
  }
  const stringOf = (token: Token | undefined) =>
    token?.type === "string" ? text.slice(token.start + 1, token.end - 1) : "";

  // The tool's loaders: `x = document.createElement("script")`.
  const loaders = new Set<string>();
  for (let index = from; index < to; index++) {
    if (
      checked(index) &&
      isName(tokens[index]) &&
      isPunct(tokens[index + 1], "=") &&
      isName(tokens[index + 2], "document") &&
      isPunct(tokens[index + 3], ".") &&
      isName(tokens[index + 4], "createElement") &&
      stringOf(tokens[index + 6]).toLowerCase() === "script"
    ) {
      loaders.add(tokens[index]?.value ?? "");
    }
  }
  // What a loader is given: `x.src = …`, `x.async = …`, `x.setAttribute(…)`.
  const given = new Set<number>();
  const addresses = new Map<string, boolean[]>();
  for (let index = from; index < to; index++) {
    const name = tokens[index]?.value ?? "";
    if (
      !checked(index) ||
      !isName(tokens[index]) ||
      !loaders.has(name) ||
      !isPunct(tokens[index + 1], ".") ||
      isPunct(tokens[index - 1], ".")
    ) {
      continue;
    }
    const property = tokens[index + 2]?.value ?? "";
    let start: number;
    let end: number;
    if (isPunct(tokens[index + 3], "=")) {
      start = index + 4;
      end = start;
      for (let depth = 0; end < to; end++) {
        const token = tokens[end];
        if (opens(token)) depth++;
        else if (closes(token)) {
          if (depth === 0) break;
          depth--;
        } else if (
          depth === 0 &&
          (isPunct(token, ";") || isPunct(token, ","))
        ) {
          break;
        }
      }
    } else if (property === "setAttribute" && isPunct(tokens[index + 3], "(")) {
      start = index + 4;
      end = closing(tokens, index + 3, to);
    } else {
      continue;
    }
    // A handler (`s.onload = function () { … }`) is code, not a value: it is
    // checked like any other body.
    const handler = tokens
      .slice(start, end)
      .some((token) => isName(token, "function") || isPunct(token, "=>"));
    // A value given to the loader only reads: `s.async = localStorage.setItem(…)`
    // is the site's code.
    if (!handler && !onlyReads(tokens, start, end, own, () => false)) {
      return NO;
    }
    if (!handler) for (let at = start; at < end; at++) given.add(at);
    const isAddress =
      property === "src" ||
      (property === "setAttribute" &&
        stringOf(tokens[start]).toLowerCase() === "src");
    if (!isAddress) continue;
    let theirs = false;
    for (let at = start; at < end; at++) {
      const token = tokens[at];
      if (token?.type === "name" && own.has(token.value)) theirs = true;
      const value = stringOf(token);
      if (
        value &&
        (tool.snippets.some((snippet) => value.includes(snippet)) ||
          consentToolSignals("url", value).some((s) => s.tool === tool.id))
      ) {
        theirs = true;
      }
    }
    // `useTool ? "<tool>" : "/js/fallback.js"` may load the site's file: a
    // condition next to another complete address (not a fragment such as
    // consentmanager's `"&__cmpfcc=1"`) is the site's choice.
    const region = tokens.slice(start, end);
    const another = region.some((token) => {
      const value = stringOf(token);
      return (
        value !== "" &&
        !tool.snippets.some((snippet) => value.includes(snippet)) &&
        (/^(?:https?:)?\/\/[^/]+\/./.test(value) ||
          /^\/.*\.js(?:[?#]|$)/i.test(value))
      );
    });
    if (another && region.some((token) => isPunct(token, "?"))) theirs = false;
    addresses.set(name, [...(addresses.get(name) ?? []), theirs]);
  }
  // A loader for another address, or for none, is the site's.
  for (const loader of loaders) {
    const found = addresses.get(loader) ?? [];
    if (found.length === 0 || found.some((theirs) => !theirs)) return NO;
  }
  // A loader is used only in a loader's shapes: created, given a property or
  // an attribute, appended or written out. Anything else (`s["src"] = …`,
  // `var t = s`) may load the site's file, and is the site's.
  for (let index = from; index < to; index++) {
    const token = tokens[index];
    if (!checked(index) || !isName(token) || !loaders.has(token?.value ?? "")) {
      continue;
    }
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    if (isPunct(previous, ".") || isPunct(previous, "?.")) continue;
    const created = isPunct(next, "=") && isName(tokens[index + 2], "document");
    const set =
      isPunct(next, ".") &&
      isName(tokens[index + 2]) &&
      (isPunct(tokens[index + 3], "=") ||
        (isName(tokens[index + 2], "setAttribute") &&
          isPunct(tokens[index + 3], "(")));
    const placed =
      isPunct(previous, "(") &&
      isPunct(next, ")") &&
      APPENDS.has(tokens[index - 2]?.value ?? "") &&
      isPunct(tokens[index - 3], ".");
    const written =
      isPunct(previous, "(") &&
      isName(tokens[index - 2], "write") &&
      isPunct(next, ".") &&
      isName(tokens[index + 2], "outerHTML");
    if (!created && !set && !placed && !written) return NO;
  }

  const appendsLoader = (index: number) =>
    isPunct(tokens[index], ".") &&
    APPENDS.has(tokens[index + 1]?.value ?? "") &&
    isPunct(tokens[index + 2], "(") &&
    loaders.has(tokens[index + 3]?.value ?? "");
  const registers = (index: number) =>
    isPunct(tokens[index], "(") && tokens[index + 1]?.type === "string";
  const documentUse = (index: number): boolean => {
    if (!isPunct(tokens[index + 1], ".")) return false;
    const member = tokens[index + 2]?.value ?? "";
    const after = index + 3;
    switch (member) {
      case "createElement":
        return stringOf(tokens[after + 1]).toLowerCase() === "script";
      case "addEventListener":
        return registers(after);
      case "write":
        return (
          isPunct(tokens[after], "(") &&
          loaders.has(tokens[after + 1]?.value ?? "")
        );
      case "head":
      case "body":
      case "currentScript":
      case "getElementsByTagName": {
        let at = after;
        if (member === "getElementsByTagName") {
          if (
            !["head", "body", "script"].includes(stringOf(tokens[at + 1])) ||
            !isPunct(tokens[at + 3], "[")
          ) {
            return false;
          }
          at += 6;
        }
        while (
          isPunct(tokens[at], ".") &&
          ["parentElement", "parentNode"].includes(tokens[at + 1]?.value ?? "")
        ) {
          at += 2;
        }
        // Appending the loader, or a bare condition (`if (document.body)`,
        // `!document.currentScript`, `document.body && …`). Anything else
        // (`var b = document.body`, `[document.body]`) may change the page.
        const condition =
          ["(", "!", "&&", "||"].some((value) =>
            isPunct(tokens[index - 1], value),
          ) &&
          [")", "&&", "||", "?"].some((value) => isPunct(tokens[at], value));
        return appendsLoader(at) || condition;
      }
      default:
        return false;
    }
  };

  // The site's state set in a body (`analyticsAllowed = true`,
  // `window.dataLayer = …`): a name nothing in the statement binds, neither
  // the tool's nor the browser's.
  for (const { name, index } of scopeOf(tokens, from, to).assigns) {
    if (checked(index) && !own.has(name) && !NEUTRAL.has(name)) return NO;
  }
  // The global object itself, not one of its names: `window["dataLayer"]`,
  // `var w = window`, `(function (w) { … })(window)` reach the site's state
  // past the names checked here. `"x" in window` and `typeof window` only ask.
  for (let index = from; index < to; index++) {
    const token = tokens[index];
    if (
      checked(index) &&
      !given.has(index) &&
      isName(token) &&
      GLOBAL_OBJECTS.has(token?.value ?? "") &&
      !isPunct(tokens[index - 1], ".") &&
      !isPunct(tokens[index - 1], "?.") &&
      !isPunct(tokens[index + 1], ".") &&
      !isPunct(tokens[index + 1], "?.") &&
      !isName(tokens[index - 1], "in") &&
      !isName(tokens[index - 1], "typeof")
    ) {
      return NO;
    }
    // Loading a module: only the tool's own (`import("vanilla-cookieconsent")`,
    // its address) is the tool's; `import("/js/analytics.js")` is the site's.
    if (
      checked(index) &&
      isName(token, "import") &&
      isPunct(tokens[index + 1], "(")
    ) {
      const specifier = stringOf(tokens[index + 2]);
      const toolsOwn =
        specifier !== "" &&
        isPunct(tokens[index + 3], ")") &&
        (tool.packages.includes(packageOf(specifier)) ||
          consentToolSignals("url", specifier).some((s) => s.tool === tool.id));
      if (!toolsOwn) return NO;
    }
    // In a plain function `this` may be the global object (`this.siteFlag =
    // true`, `this.fetch(…)`). Only the popup methods Osano documents for its
    // callbacks are the tool's: `this.hasConsented()`, `this.hasAnswered()`.
    if (
      checked(index) &&
      isName(token, "this") &&
      !(
        isPunct(tokens[index + 1], ".") &&
        THIS_METHODS.has(tokens[index + 2]?.value ?? "") &&
        isPunct(tokens[index + 3], "(") &&
        !isName(tokens[index - 1], "delete")
      )
    ) {
      return NO;
    }
  }

  for (let index = from; index < to; index++) {
    const token = tokens[index];
    if (!checked(index) || given.has(index) || token?.type !== "name") continue;
    const name = token.value;
    if (KEYWORDS.has(name) || !NEUTRAL.has(name) || NOT_THE_PAGE.has(name)) {
      continue;
    }
    const previous = tokens[index - 1];
    if (isPunct(previous, ".") || isPunct(previous, "?.")) {
      if (!GLOBAL_OBJECTS.has(tokens[index - 2]?.value ?? "")) continue;
    }
    if (
      (isPunct(previous, "{") || isPunct(previous, ",")) &&
      isPunct(tokens[index + 1], ":")
    ) {
      continue;
    }
    if (name === "console") continue;
    if (name === "addEventListener" && registers(index + 1)) continue;
    if (name === "document" && documentUse(index)) continue;
    return NO;
  }
  return { serves: true, loads: loaders.size > 0 };
}

/** `text` with its comments blanked; as it is when it cannot be read. */
export function withoutComments(text: string): string {
  try {
    let result = text;
    for (const { start, end } of tokenize(text).comments) {
      result =
        result.slice(0, start) + " ".repeat(end - start) + result.slice(end);
    }
    return result;
  } catch (error) {
    if (error instanceof Unreadable) return text;
    throw error;
  }
}

/** The range to cut: whole lines where the statement is alone on them. */
function lineCut(script: string, start: number, end: number) {
  const lineStart = start === 0 ? 0 : script.lastIndexOf("\n", start - 1) + 1;
  const before = script.slice(lineStart, start);
  const after = script.slice(end);
  const lineEnd = /^[ \t]*(?:\r?\n|$)/.exec(after);
  if (lineEnd) {
    return before.trim() === ""
      ? { start: lineStart, end: end + lineEnd[0].length }
      : { start: start - (/[ \t]*$/.exec(before)?.[0].length ?? 0), end };
  }
  return { start, end: end + (/^[ \t]*/.exec(after)?.[0].length ?? 0) };
}

/** The lines that name a banner, for a script that cannot be read safely. */
function unreadable(
  script: string,
  tools: readonly ConsentToolSignature[],
): ScriptPlan {
  const parts: ManualPart[] = [];
  let offset = 0;
  for (const line of script.split("\n")) {
    const start = offset + (line.length - line.trimStart().length);
    const end = offset + line.trimEnd().length;
    offset += line.length + 1;
    for (const tool of tools) {
      const matched =
        tool.snippets.find((snippet) => line.includes(snippet)) ??
        // A package only as a module specifier: `"klaro"`, `'klaro/dist/…'`.
        tool.packages.find((name) =>
          [`"${name}`, `'${name}`].some((quoted) => line.includes(quoted)),
        );
      if (matched) {
        parts.push({
          tool: tool.id,
          matched,
          reason: "unreadable",
          start,
          end,
        });
      }
    }
  }
  return parts.length > 0 ? { kind: "manual", parts } : { kind: "none" };
}

const PRIORITY: ManualReason[] = [
  "used-elsewhere",
  "callback",
  "mixed",
  "unsafe-cut",
  "tool-code",
  "uses-tool",
  "related",
];

/**
 * What of an inline script is the code of the given cookie banners (the ones
 * whose snippets or packages it names): the statements to cut, the whole
 * script, or the lines to leave to a person with the script unchanged.
 */
export function separateToolCode(
  script: string,
  tools: readonly ConsentToolSignature[],
  /**
   * The site's other code: inline scripts, event-handler attributes and plain
   * JavaScript files as text; the rest with how it is searched (`UseMode`):
   * TypeScript, JSX and components' scripts `loose`, markup and attribute
   * values `words`.
   */
  elsewhere: readonly (string | { text: string; mode: UseMode })[] = [],
): ScriptPlan {
  let reading: ReturnType<typeof read>;
  try {
    reading = read(script);
  } catch (error) {
    if (error instanceof Unreadable) return unreadable(script, tools);
    throw error;
  }
  const {
    statements,
    code,
    bareCode,
    tagOutsideValue,
    setsSource,
    loaderStep,
    setsOnly,
    plain,
    references,
    createsScript,
    scope,
    serves,
  } = reading;
  const ids = new Set(tools.map((tool) => tool.id));

  /**
   * Per statement, the banners it names and with what: `names` with their
   * snippets anywhere in its code, strings and regular expressions included
   * (enough to leave it to a person); `codeNames` only outside them, or by an
   * import (enough to make it the banner's). The banner's address in a string
   * makes code the banner's only as a loader's `src`.
   */
  const named = statements.map((statement) => {
    const found = new Map<string, string>();
    const inCode = new Map<string, string>();
    const text = code(statement);
    const bare = bareCode(statement);
    const specifiers = [...text.matchAll(IMPORT)].map((m) => m[1] ?? "");
    const packages = specifiers.map(packageOf);
    // `import "https://…"`: the banner's own file from its address.
    for (const specifier of specifiers) {
      for (const signal of consentToolSignals("url", specifier)) {
        if (ids.has(signal.tool)) {
          found.set(signal.tool, specifier);
          inCode.set(signal.tool, specifier);
        }
      }
    }
    for (const tool of tools) {
      const imported = tool.packages.find((name) => packages.includes(name));
      const matched =
        tool.snippets.find((snippet) => text.includes(snippet)) ?? imported;
      if (matched) found.set(tool.id, matched);
      const ownCode =
        tool.snippets.find((snippet) => bare.includes(snippet)) ?? imported;
      if (ownCode && !inCode.has(tool.id)) inCode.set(tool.id, ownCode);
    }
    return { found, inCode };
  });
  const names = named.map(({ found }) => found);
  const codeNames = named.map(({ inCode }) => inCode);
  if (names.every((found) => found.size === 0)) return { kind: "none" };

  // The banners' names: their globals, then what their code declares.
  const known = new Map(tools.map((tool) => [tool.id, new Set(rootsOf(tool))]));
  /**
   * Settings: statements that only set names to values, using nothing of the
   * site's (`window.gdprAppliesGlobally = false`). Another statement may read
   * them; they are a banner's only when its code alone reads them.
   */
  const settings = statements.map(
    (statement, index) =>
      (statement.kind === "var" || statement.kind === "expression") &&
      statement.declared.length > 0 &&
      names[index]?.size === 0 &&
      plain(statement) &&
      setsOnly(statement) &&
      scope(statement).free.every((name) => NEUTRAL.has(name)),
  );
  const settingNames = new Set(
    statements.flatMap((statement, index) =>
      settings[index] ? statement.declared : [],
    ),
  );
  const owner: ({ tool: string; matched: string } | undefined)[] =
    statements.map(() => undefined);
  /**
   * Code with nothing of the site's: every name it uses but does not declare
   * is the banner's, the browser's, or a setting; it uses at least one name of
   * the banner (or its snippet); it changes no setting; and it uses the
   * browser only for the banner (`browserServesTool`).
   */
  /**
   * Every name the statement uses without declaring it is the banner's, the
   * browser's or a setting, and no template tag in it writes code of its own.
   */
  const freeOfTheSite = (statement: Statement, own: Set<string>) =>
    !tagOutsideValue(statement) &&
    scope(statement).free.every(
      (name) => own.has(name) || NEUTRAL.has(name) || settingNames.has(name),
    );
  const onlyTheirs = (
    statement: Statement,
    tool: ConsentToolSignature,
    own: Set<string>,
    matched: string | undefined,
    mention: string | undefined,
  ): string | undefined => {
    if (statement.kind === "empty") return undefined;
    // A declaration list may mix the site's names with the banner's.
    if (statement.kind === "var" && statement.declared.length > 1) {
      return undefined;
    }
    if (!freeOfTheSite(statement, own)) return undefined;
    const lead = statement.lead;
    const intoBanner = lead !== undefined && own.has(lead);
    if (lead !== undefined && settingNames.has(lead) && !intoBanner) {
      return undefined;
    }
    const verdict = serves(statement, tool, own, intoBanner);
    if (!verdict.serves) return undefined;
    // The banner's address in a string names it only as its loader's `src`.
    return (
      matched ??
      scope(statement).free.find((name) => own.has(name)) ??
      (verdict.loads ? mention : undefined)
    );
  };
  const belongs = (
    statement: Statement,
    tool: ConsentToolSignature,
    own: Set<string>,
    matched: string | undefined,
    mention: string | undefined,
  ): string | undefined => {
    switch (statement.kind) {
      case "function": {
        const [name = ""] = statement.declared;
        if (statement.emptyBody && own.has(name)) return name;
        break;
      }
      case "import":
        return matched;
      case "var":
      case "expression": {
        if (!plain(statement)) break;
        const root = [
          statement.lead,
          statement.valueLead,
          ...(statement.kind === "var" &&
          statement.declared.every((name) => own.has(name))
            ? statement.declared
            : []),
        ].find((name) => name !== undefined && own.has(name));
        // Led by the banner's name, nothing else of the site's in it, and the
        // browser used only for the banner.
        if (
          root !== undefined &&
          freeOfTheSite(statement, own) &&
          serves(
            statement,
            tool,
            own,
            statement.lead !== undefined && own.has(statement.lead),
          ).serves
        ) {
          return matched ?? root;
        }
        break;
      }
    }
    return onlyTheirs(statement, tool, own, matched, mention);
  };
  for (let changed = true; changed; ) {
    changed = false;
    statements.forEach((statement, index) => {
      if (owner[index]) return;
      for (const tool of tools) {
        const own = known.get(tool.id) ?? new Set();
        const matched = belongs(
          statement,
          tool,
          own,
          codeNames[index]?.get(tool.id),
          names[index]?.get(tool.id),
        );
        if (matched === undefined) continue;
        owner[index] = { tool: tool.id, matched };
        for (const name of statement.declared) own.add(name);
        changed = true;
        return;
      }
    });
  }
  // A `<script>` element the code builds is the banner's when its address is,
  // as a `<script src>` is: the statement that creates it and every statement
  // that uses it, none with a function and none naming another banner.
  statements.forEach((statement, index) => {
    const element = createsScript(statement);
    if (owner[index] || element === undefined) return;
    const group = statements.flatMap((other, otherIndex) =>
      otherIndex === index ||
      (!owner[otherIndex] && references(other).has(element))
        ? [otherIndex]
        : [],
    );
    // The tool comes from the address alone: every statement that sets the
    // element's `src` sets it to one plain string with the tool's address.
    const sources = group.flatMap((member) => {
      const found = setsSource(statements[member] as Statement, element);
      return found.sets ? [{ member, address: found.address }] : [];
    });
    const tool = tools.find(
      (candidate) =>
        sources.length > 0 &&
        sources.every(
          ({ address }) =>
            address !== undefined &&
            (candidate.snippets.some((snippet) => address.includes(snippet)) ||
              consentToolSignals("url", address).some(
                (signal) => signal.tool === candidate.id,
              )),
        ),
    );
    if (!tool) return;
    const inGroup = new Set(group);
    const theirs = new Set([...(known.get(tool.id) ?? []), element]);
    const setsAddress = new Set(sources.map(({ member }) => member));
    const separable = group.every((member) => {
      const used = statements[member] as Statement;
      return (
        // Only a loader's shapes: creating it, its address, a literal
        // attribute, appending it. Anything else of it is the site's.
        (member === index ||
          setsAddress.has(member) ||
          loaderStep(used, element)) &&
        (used.kind === "var" || used.kind === "expression") &&
        plain(used) &&
        freeOfTheSite(used, theirs) &&
        // Elsewhere a banner is named only by its code, not by a string.
        (setsAddress.has(member) ||
          [...(codeNames[member]?.keys() ?? [])].every(
            (id) => id === tool.id,
          )) &&
        used.declared.every(
          (name) =>
            name === element ||
            statements.every(
              (other, otherIndex) =>
                inGroup.has(otherIndex) || !references(other).has(name),
            ),
        )
      );
    });
    if (!separable) return;
    for (const member of group) {
      owner[member] = {
        tool: tool.id,
        matched: names[member]?.get(tool.id) ?? element,
      };
    }
    known.get(tool.id)?.add(element);
  });
  // A setting goes with the banner whose code alone reads it.
  statements.forEach((statement, index) => {
    if (owner[index] || !settings[index]) return;
    const readers = statements.flatMap((other, otherIndex) =>
      otherIndex !== index &&
      statement.declared.some((name) => references(other).has(name))
        ? [otherIndex]
        : [],
    );
    const tool = owner[readers[0] ?? -1]?.tool;
    if (!tool || readers.some((reader) => owner[reader]?.tool !== tool)) {
      return;
    }
    owner[index] = { tool, matched: statement.declared[0] ?? "" };
    for (const name of statement.declared) known.get(tool)?.add(name);
  });

  const manual: ManualPart[] = [];
  const part = (
    statement: Statement,
    tool: string,
    matched: string,
    reason: ManualReason,
  ) =>
    manual.push({
      tool,
      matched,
      reason,
      start: statement.start,
      end: statement.end,
    });
  /** Names some statement of the script declares. */
  const declaredHere = new Set(statements.flatMap((s) => s.declared));
  const namedTools = new Set(names.flatMap((found) => [...found.keys()]));
  statements.forEach((statement, index) => {
    if (owner[index]) return;
    for (const [tool, matched] of names[index] ?? []) {
      const callback =
        statement.kind === "function" &&
        known.get(tool)?.has(statement.declared[0] ?? "");
      part(statement, tool, matched, callback ? "callback" : "mixed");
      // The site's statements that work with what this one uses or declares.
      const shared = [statement.lead, ...statement.declared].filter(
        (name): name is string => name !== undefined && declaredHere.has(name),
      );
      statements.forEach((other, otherIndex) => {
        if (otherIndex === index || owner[otherIndex]) return;
        const used = references(other);
        const name = shared.find(
          (candidate) =>
            used.has(candidate) || other.declared.includes(candidate),
        );
        if (name) part(other, tool, name, "related");
      });
    }
    const used = references(statement);
    for (const tool of namedTools) {
      // Its globals, what its code declares, and the TCF APIs it provides:
      // all go with it.
      const name = [
        ...(known.get(tool) ?? []),
        ...(tools.find((candidate) => candidate.id === tool)?.tcf ?? []),
      ].find((candidate) => used.has(candidate));
      if (name) part(statement, tool, name, "uses-tool");
    }
  });
  const owned = statements.flatMap((statement, index) => {
    const found = owner[index];
    return found ? [{ statement, ...found }] : [];
  });
  const leave = (reason: ManualReason): ScriptPlan => {
    for (const { statement, tool, matched } of owned) {
      part(statement, tool, matched, reason);
    }
    const best = new Map<string, ManualPart>();
    for (const item of manual) {
      const key = `${item.start}\0${item.tool}`;
      const kept = best.get(key);
      if (
        !kept ||
        PRIORITY.indexOf(item.reason) < PRIORITY.indexOf(kept.reason)
      ) {
        best.set(key, item);
      }
    }
    return {
      kind: "manual",
      parts: [...best.values()].sort(
        (a, b) => a.start - b.start || a.tool.localeCompare(b.tool),
      ),
    };
  };
  if (manual.length > 0) return leave("tool-code");

  // A name the cut code declares must not be used by the site's other code.
  for (const { statement, tool } of owned) {
    for (const name of statement.declared) {
      const usedIn = elsewhere.flatMap((code, index) =>
        (typeof code === "string"
          ? usesOf(code, name)
          : usesOf(code.text, name, code.mode)
        ).map((offset) => ({ index, offset })),
      );
      if (usedIn.length === 0) continue;
      manual.push({
        tool,
        matched: name,
        reason: "used-elsewhere",
        start: statement.start,
        end: statement.end,
        usedIn,
      });
      break;
    }
  }
  if (manual.length > 0) return leave("tool-code");

  const kept = statements.filter((_, index) => !owner[index]);
  if (kept.every((statement) => statement.kind === "empty")) {
    return { kind: "whole" };
  }

  // Statements next to each other (whitespace between) go in one cut, so no
  // empty line is left where they stood.
  const runs: (typeof owned)[] = [];
  for (const item of owned) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (
      run &&
      last &&
      script.slice(last.statement.end, item.statement.start).trim() === ""
    ) {
      run.push(item);
    } else {
      runs.push([item]);
    }
  }
  const parts: CutPart[] = runs.flatMap((run) => {
    const cut = lineCut(
      script,
      run[0]?.statement.start ?? 0,
      run.at(-1)?.statement.end ?? 0,
    );
    return run.map(({ statement, tool, matched }) => ({
      tool,
      matched,
      start: statement.start,
      end: statement.end,
      cut,
    }));
  });
  // The rest must read as the same statements: a cut must not join two.
  let rest = script;
  for (const run of runs.reverse()) {
    const cut = parts.find((part) => part.start === run[0]?.statement.start)
      ?.cut ?? { start: 0, end: 0 };
    rest = rest.slice(0, cut.start) + rest.slice(cut.end);
  }
  const expected = kept.map((s) => script.slice(s.start, s.end));
  try {
    const after = read(rest).statements.map((s) => rest.slice(s.start, s.end));
    if (after.join("\0") !== expected.join("\0")) return leave("unsafe-cut");
  } catch (error) {
    if (error instanceof Unreadable) return leave("unsafe-cut");
    throw error;
  }
  return { kind: "parts", parts };
}
