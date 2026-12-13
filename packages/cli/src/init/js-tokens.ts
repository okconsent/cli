/**
 * Reads JavaScript as tokens and top-level statements, without a parser:
 * strings, template literals, comments, regular expressions and a template's
 * output tags, then statements as the language splits them (semicolons,
 * automatic semicolon insertion, blocks). What it cannot read safely throws
 * `Unreadable`. Used by `inline-code.ts` (what of a script is a banner's) and
 * `name-uses.ts` (where the site's code uses a name).
 */
import type { ConsentToolSignature } from "@okconsent/schema/consent-tools";

type TokenType =
  | "name"
  | "punct"
  | "string"
  | "number"
  | "regex"
  | "template"
  | "tag";

export interface Token {
  type: TokenType;
  /** The text; for a template, which part: `full`, `head`, `middle` or `tail`. */
  value: string;
  start: number;
  end: number;
  /** A line break between the previous token and this one. */
  newline: boolean;
  /** A `)` that closes the head of `if`, `while`, `for` or `with`. */
  head?: boolean;
}

/** The script cannot be read safely. */
export class Unreadable extends Error {}
const fail = (): never => {
  throw new Unreadable();
};

/** Longest first, so `>>>=` is not read as `>>` and `>=`; `/` is read apart. */
const PUNCTUATORS = [
  ...">>>= ... === !== **= <<= >>= >>> &&= ||= ??=".split(" "),
  ..."=> == != <= >= && || ?? ?. ++ -- += -= *= %= &= |= ^= ** << >>".split(
    " ",
  ),
  ..."{}()[];,<>+-*%&|^!~?:=.@",
];

/** Words after which an expression starts, so `/` opens a regular expression. */
export const BEFORE_EXPRESSION = new Set(
  "return typeof instanceof in of new delete void throw case do else yield await".split(
    " ",
  ),
);

/** Tokens a line may start with and still continue the statement before it. */
const CONTINUES = new Set(
  [
    "( [ . ?. , ? : = == === != !== < > <= >= + - * / % ** & | ^ && || ?? << >> >>>",
    "+= -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??= =>",
  ]
    .join(" ")
    .split(" "),
);

export const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/** Keywords whose `( … )` head a statement: a `/` after its `)` starts a regular expression. */
const HEADS = new Set(["if", "while", "for", "with"]);

/** Line terminators: line feed, carriage return, line and paragraph separator. */
const NEWLINE = new RegExp(
  `[\\n\\r${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`,
);
const NAME_START = /[\p{ID_Start}$_]/u;
const NAME_PART = /[\p{ID_Continue}$]*/uy;
const NUMBER =
  /(?:0[xXoObB][\da-fA-F_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?)n?/y;

function regexAllowed(previous: Token | undefined): boolean {
  if (!previous) return true;
  switch (previous.type) {
    case "name":
      return BEFORE_EXPRESSION.has(previous.value);
    case "punct":
      // After `}` it is a regular expression after a block and a division
      // after an object: that needs the grammar.
      if (previous.value === "}") fail();
      // `if (…) /re/.test(x)`: a statement starts after the head.
      if (previous.head) return true;
      return ![")", "]", "++", "--"].includes(previous.value);
    case "template":
      return previous.value === "head" || previous.value === "middle";
    default:
      return false;
  }
}

/** The script's tokens and the ranges of its comments. */
export function tokenize(text: string) {
  const tokens: Token[] = [];
  const comments: { start: number; end: number }[] = [];
  const braces: ("{" | "${")[] = [];
  /** Per open `(`: whether it opens the head of `if`, `while`, `for` or `with`. */
  const parens: boolean[] = [];
  let newline = false;
  const push = (type: TokenType, value: string, start: number, end: number) => {
    tokens.push({ type, value, start, end, newline });
    newline = false;
    return end;
  };
  const closing = (from: number, marker: string) => {
    const at = text.indexOf(marker, from);
    return at === -1 ? fail() : at + marker.length;
  };
  /** A template literal's text from `from` up to its end or its next `${`. */
  const template = (start: number, from: number, first: boolean) => {
    for (let index = from; index < text.length; index++) {
      const char = text[index];
      if (char === "\\") {
        index++;
      } else if (char === "`") {
        return push("template", first ? "full" : "tail", start, index + 1);
      } else if (char === "$" && text[index + 1] === "{") {
        braces.push("${");
        return push("template", first ? "head" : "middle", start, index + 2);
      }
    }
    return fail();
  };

  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    const start = index;
    if (NEWLINE.test(char)) {
      newline = true;
      index++;
    } else if (/\s/.test(char)) {
      index++;
    } else if (char === "/" && next === "/") {
      const end = text.slice(index).search(NEWLINE);
      index = end === -1 ? text.length : index + end;
      comments.push({ start, end: index });
    } else if (char === "/" && next === "*") {
      index = closing(index + 2, "*/");
      if (NEWLINE.test(text.slice(start, index))) newline = true;
      comments.push({ start, end: index });
    } else if (text.startsWith("<!--", index)) {
      fail();
    } else if (
      char === "{" &&
      next === "{" &&
      /^\{\{\{?~?\s*(?:[#/^>!]|else\b)/.test(text.slice(index, index + 16))
    ) {
      // A template's block tags (`{{#if}}`, `{{/if}}`, `{{else}}`, `{{^x}}`,
      // `{{> partial}}`, `{{! comment}}`) wrap the script's statements.
      fail();
    } else if (char === "{" && next === "{") {
      // A template's output tag (`{{ … }}`, `{{{ … }}}`) is a value.
      index = push(
        "tag",
        "",
        start,
        closing(index + 2, text[index + 2] === "{" ? "}}}" : "}}"),
      );
    } else if (char === "<" && text.startsWith("<?=", index)) {
      index = push("tag", "", start, closing(index + 3, "?>"));
    } else if (char === "<" && text.startsWith("<%=", index)) {
      // ERB's `<%= … %>` is a value; `<%- … -%>` and `<% … %>` are statements.
      index = push("tag", "", start, closing(index + 3, "%>"));
    } else if (
      (char === "{" && (next === "%" || next === "#")) ||
      (char === "<" && (next === "?" || next === "%"))
    ) {
      // A template's own statements (`{% if %}`, `<?php`, `<% %>`) may wrap
      // the script's statements.
      fail();
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      for (; end < text.length && text[end] !== char; end++) {
        if (text[end] === "\\") end++;
        else if (NEWLINE.test(text[end] ?? "")) fail();
      }
      if (end >= text.length) fail();
      index = push("string", "", start, end + 1);
    } else if (char === "`") {
      index = template(start, index + 1, true);
    } else if (/\d/.test(char) || (char === "." && /\d/.test(next))) {
      NUMBER.lastIndex = index;
      index = push(
        "number",
        "",
        start,
        index + (NUMBER.exec(text)?.[0].length ?? 1),
      );
    } else if (
      NAME_START.test(char) ||
      (char === "#" && NAME_START.test(next))
    ) {
      NAME_PART.lastIndex = index + 1;
      const end = index + 1 + (NAME_PART.exec(text)?.[0].length ?? 0);
      index = push("name", text.slice(start, end), start, end);
    } else if (char === "/" && regexAllowed(tokens.at(-1))) {
      let end = index + 1;
      let inClass = false;
      for (; end < text.length; end++) {
        const current = text[end] ?? "";
        if (current === "\\") end++;
        else if (NEWLINE.test(current)) fail();
        else if (current === "[") inClass = true;
        else if (current === "]") inClass = false;
        else if (current === "/" && !inClass) break;
      }
      if (end >= text.length) fail();
      NAME_PART.lastIndex = end + 1;
      index = push(
        "regex",
        "",
        start,
        end + 1 + (NAME_PART.exec(text)?.[0].length ?? 0),
      );
    } else if (char === "}" && braces.at(-1) === "${") {
      braces.pop();
      index = template(start, index + 1, false);
    } else {
      const punct =
        char === "/"
          ? next === "="
            ? "/="
            : "/"
          : PUNCTUATORS.find((candidate) => text.startsWith(candidate, index));
      if (!punct) return fail();
      if (punct === "{") braces.push("{");
      if (punct === "}") braces.pop();
      const before = tokens.at(-1);
      if (punct === "(") {
        // `x.for(…)` is a property, not a statement's head.
        const property =
          tokens.at(-2)?.type === "punct" &&
          [".", "?."].includes(tokens.at(-2)?.value ?? "");
        parens.push(
          before?.type === "name" && HEADS.has(before.value) && !property,
        );
      }
      const head = punct === ")" && parens.pop() === true;
      index = push("punct", punct, start, index + punct.length);
      if (head) (tokens.at(-1) as Token).head = true;
    }
  }
  return { tokens, comments };
}

export interface Statement {
  /** Offsets of its first and last token in the script. */
  start: number;
  end: number;
  /** Its tokens, `[from, to)`. */
  from: number;
  to: number;
  kind: "var" | "function" | "import" | "expression" | "other" | "empty";
  /** Names it declares or assigns at the top level. */
  declared: string[];
  /** The name it starts with (`window.` skipped). */
  lead?: string;
  /** A declaration's or assignment's value: the name it starts with. */
  valueLead?: string;
  /** A function declaration with nothing in its body. */
  emptyBody?: boolean;
}

export const isPunct = (token: Token | undefined, value: string) =>
  token?.type === "punct" && token.value === value;
export const isName = (token: Token | undefined, value?: string) =>
  token?.type === "name" && (value === undefined || token.value === value);

/** Reads the top level of the script into statements. */
export function statementsOf(tokens: Token[]): Statement[] {
  const at = (index: number) => tokens[index];

  /** After the group that opens at `index` (`(`, `[`, `{` or a template). */
  const skipGroup = (index: number): number => {
    const open: string[] = [];
    for (let current = index; current < tokens.length; current++) {
      const token = tokens[current] as Token;
      if (token.type === "punct" && ["(", "[", "{"].includes(token.value)) {
        open.push(token.value);
      } else if (token.type === "template" && token.value === "head") {
        open.push("`");
      } else if (token.type === "template" && token.value === "middle") {
        if (open.at(-1) !== "`") fail();
      } else if (
        (token.type === "punct" && [")", "]", "}"].includes(token.value)) ||
        (token.type === "template" && token.value === "tail")
      ) {
        const expected =
          token.type === "template"
            ? "`"
            : { ")": "(", "]": "[", "}": "{" }[token.value];
        if (open.pop() !== expected) fail();
        if (open.length === 0) return current + 1;
      }
      if (open.length === 0) fail();
    }
    return fail();
  };
  const group = (index: number, opener: string) =>
    isPunct(at(index), opener) ? skipGroup(index) : fail();

  const endsExpression = (token: Token) => {
    switch (token.type) {
      case "name":
        return !BEFORE_EXPRESSION.has(token.value);
      case "punct":
        return [")", "]", "}", "++", "--"].includes(token.value);
      case "template":
        return token.value === "full" || token.value === "tail";
      default:
        return true;
    }
  };
  const continues = (token: Token) =>
    token.type === "punct"
      ? CONTINUES.has(token.value)
      : token.type === "template"
        ? token.value === "full" || token.value === "head"
        : isName(token, "in") || isName(token, "instanceof");

  /** After the expression (or declaration list) that starts at `index`. */
  const expressionEnd = (index: number): number => {
    let current = index;
    while (current < tokens.length) {
      const token = tokens[current] as Token;
      const previous = tokens[current - 1];
      if (
        current > index &&
        token.newline &&
        previous &&
        endsExpression(previous) &&
        !continues(token)
      ) {
        return current;
      }
      if (isPunct(token, ";")) return current + 1;
      if (
        (token.type === "punct" && ["(", "[", "{"].includes(token.value)) ||
        (token.type === "template" && token.value === "head")
      ) {
        current = skipGroup(current);
        continue;
      }
      if (
        (token.type === "punct" && [")", "]", "}"].includes(token.value)) ||
        (token.type === "template" && token.value !== "full")
      ) {
        fail();
      }
      current++;
    }
    return tokens.length;
  };

  /** The name an expression starts with, `window.` and the like skipped. */
  const leadAt = (index: number): string | undefined => {
    const token = at(index);
    if (!isName(token)) return undefined;
    if (
      GLOBAL_OBJECTS.has(token?.value ?? "") &&
      isPunct(at(index + 1), ".") &&
      isName(at(index + 2))
    ) {
      return at(index + 2)?.value;
    }
    return token?.value;
  };

  const statement = (index: number): Omit<Statement, "start" | "end"> => {
    const token = at(index) ?? fail();
    const base = { from: index, declared: [] as string[] };
    if (isPunct(token, ";")) return { ...base, to: index + 1, kind: "empty" };
    if (isPunct(token, "{")) {
      return { ...base, to: skipGroup(index), kind: "other" };
    }
    if (token.type !== "name") {
      return { ...base, to: expressionEnd(index), kind: "expression" };
    }
    if (isPunct(at(index + 1), ":")) fail(); // a label
    const other = (to: number) => ({ ...base, to, kind: "other" as const });
    switch (token.value) {
      case "var":
      case "let":
      case "const": {
        const to = expressionEnd(index + 1);
        const declared: string[] = [];
        let valueLead: string | undefined;
        let current = index + 1;
        while (current < to) {
          const name = at(current);
          if (!isName(name)) return other(to); // a destructuring pattern
          declared.push(name?.value ?? "");
          if (isPunct(at(current + 1), "=")) valueLead = leadAt(current + 2);
          current++;
          while (current < to && !isPunct(at(current), ",")) {
            const inside = at(current) as Token;
            current =
              (inside.type === "punct" &&
                ["(", "[", "{"].includes(inside.value)) ||
              (inside.type === "template" && inside.value === "head")
                ? skipGroup(current)
                : current + 1;
          }
          current++;
          if (isPunct(at(current - 1), ";")) break;
        }
        return {
          ...base,
          to,
          kind: "var",
          declared,
          ...(declared.length === 1 && valueLead ? { valueLead } : {}),
        };
      }
      case "async":
        if (isName(at(index + 1), "function") && !at(index + 1)?.newline) {
          return { ...statement(index + 1), from: index };
        }
        break;
      case "function": {
        let current = index + 1;
        if (isPunct(at(current), "*")) current++;
        const name = at(current);
        if (!isName(name)) fail();
        const body = group(current + 1, "(");
        const to = group(body, "{");
        return {
          ...base,
          to,
          kind: "function",
          declared: [name?.value ?? ""],
          emptyBody: to - body === 2,
        };
      }
      case "class": {
        let current = index + 1;
        while (current < tokens.length && !isPunct(at(current), "{")) {
          const inside = at(current) as Token;
          current =
            inside.type === "punct" && ["(", "["].includes(inside.value)
              ? skipGroup(current)
              : current + 1;
        }
        return other(group(current, "{"));
      }
      case "if": {
        let to = statement(group(index + 1, "(")).to;
        if (isName(at(to), "else")) to = statement(to + 1).to;
        return other(to);
      }
      case "while":
      case "with":
        return other(statement(group(index + 1, "(")).to);
      case "for": {
        const head = isName(at(index + 1), "await") ? index + 2 : index + 1;
        return other(statement(group(head, "(")).to);
      }
      case "do": {
        const body = statement(index + 1).to;
        if (!isName(at(body), "while")) fail();
        const to = group(body + 1, "(");
        return other(isPunct(at(to), ";") ? to + 1 : to);
      }
      case "switch":
        return other(group(group(index + 1, "("), "{"));
      case "try": {
        let to = group(index + 1, "{");
        if (isName(at(to), "catch")) {
          to = isPunct(at(to + 1), "(") ? skipGroup(to + 1) : to + 1;
          to = group(to, "{");
        }
        if (isName(at(to), "finally")) to = group(to + 1, "{");
        return other(to);
      }
      case "return":
      case "throw":
      case "break":
      case "continue":
      case "debugger":
        return other(
          at(index + 1)?.newline || index + 1 >= tokens.length
            ? index + 1
            : expressionEnd(index + 1),
        );
      case "export":
        return fail();
      case "import": {
        if (isPunct(at(index + 1), "(") || isPunct(at(index + 1), ".")) break;
        const to = expressionEnd(index + 1);
        // The bindings: `a`, `{ b as c }` (c), `* as d` (d).
        const declared: string[] = [];
        for (let current = index + 1; current < to; current++) {
          const inside = at(current);
          if (isName(inside, "as")) {
            if (isName(at(current - 1))) declared.pop();
          } else if (isName(inside) && !isName(inside, "from")) {
            declared.push(inside?.value ?? "");
          }
        }
        return { ...base, to, kind: "import", declared };
      }
    }
    const to = expressionEnd(index);
    const assigned = isPunct(at(index + 1), "=")
      ? index
      : GLOBAL_OBJECTS.has(token.value) &&
          isPunct(at(index + 1), ".") &&
          isName(at(index + 2)) &&
          isPunct(at(index + 3), "=")
        ? index + 2
        : undefined;
    const lead = leadAt(index);
    const valueLead = assigned === undefined ? undefined : leadAt(assigned + 2);
    return {
      ...base,
      to,
      kind: "expression",
      declared: assigned === undefined ? [] : [at(assigned)?.value ?? ""],
      ...(lead ? { lead } : {}),
      ...(valueLead ? { valueLead } : {}),
    };
  };

  const statements: Statement[] = [];
  let index = 0;
  while (index < tokens.length) {
    const read = statement(index);
    if (read.to <= index) fail();
    statements.push({
      ...read,
      start: (at(read.from) as Token).start,
      end: (at(read.to - 1) as Token).end,
    });
    index = read.to;
  }
  return statements;
}

/** `window["x"]`, `self['x']`, `globalThis["x"]` at `index`: `x`. */
export function subscriptOf(
  text: string,
  tokens: Token[],
  index: number,
): string | undefined {
  const object = tokens[index];
  const key = tokens[index + 2];
  if (
    !isName(object) ||
    !GLOBAL_OBJECTS.has(object?.value ?? "") ||
    isPunct(tokens[index - 1], ".") ||
    !isPunct(tokens[index + 1], "[") ||
    key?.type !== "string" ||
    !isPunct(tokens[index + 3], "]")
  ) {
    return undefined;
  }
  return text.slice(key.start + 1, key.end - 1);
}

/** The names a banner puts on `window`: `UC_UI` of `UC_UI`, `_iub` of `_iub.cs`. */
export const rootsOf = (tool: ConsentToolSignature) => [
  ...new Set(tool.globals.map((global) => global.split(".")[0] ?? global)),
];
