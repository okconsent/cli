/**
 * The edits for another cookie banner's code in a template's inline scripts
 * and event-handler attributes, and in the site's own script files and
 * components. `separateToolCode` decides what is the banner's; this turns its
 * answer into edits with lines and texts, and looks at the site's other code
 * in every file the scan read.
 */
import { extname } from "node:path";
import {
  CONSENT_TOOLS,
  type ConsentToolSignature,
  consentToolById,
  consentToolName,
  consentToolSignals,
} from "@okconsent/schema/consent-tools";
import { maskComments } from "./head";
import {
  type CallPlace,
  callAction,
  manualAction,
  removeCodeAction,
  removeFileCodeAction,
  span,
  tcfCallAction,
  usePlaceAction,
} from "./inline-actions";
import { separateToolCode, withoutComments } from "./inline-code";
import { tcfCallsIn, toolCallsIn, type UseMode } from "./name-uses";
import { excerpt, lineOf, linesOf } from "./source-text";
import {
  findElements,
  findHandlerAttributes,
  findOtherAttributes,
  type HandlerAttribute,
  type SourceElement,
} from "./tags";
import type { PlannedEdit } from "./tools";

/**
 * A piece of the site's code: an inline script's text or an attribute's code
 * in a template, or the code of one of the site's own script files or
 * components.
 */
export interface InlineCode {
  file: string;
  source: string;
  /** Where `text` starts in `source`. */
  start: number;
  text: string;
  /** A template's inline script: its element. */
  element?: SourceElement;
  /** An attribute: its name and its range in `source`. */
  attribute?: { name: string; start: number; end: number };
  /**
   * The site's own script file or a component's script (no `<script>` of a
   * page, so its edits carry no `script`). `planned`: a plain JavaScript
   * file, whose code of a banner `separateToolCode` plans as an inline
   * script's.
   */
  own?: { planned: boolean };
  /**
   * A component's markup, outside its `<script>` elements and frontmatter,
   * with its HTML comments blanked: searched by whole names, not read as code.
   */
  markup?: true;
}

/** `text` with the characters from `start` to `end` blanked, its line breaks kept. */
const blank = (text: string, start: number, end: number) =>
  text.slice(0, start) +
  text.slice(start, end).replace(/[^\n]/g, " ") +
  text.slice(end);

/** Plain JavaScript files: read whole, like an inline script. */
export const PLAIN_SCRIPTS = new Set([".js", ".mjs", ".cjs"]);

/** An Astro component's frontmatter: the code between its `---` fences. */
const FRONTMATTER = /^(\s*---\r?\n)([\s\S]*?)\r?\n---(?=\s|$)/;

/**
 * The code of one of the site's own script files or components: a plain
 * JavaScript file whole (planned); a TypeScript or JSX file whole; the
 * `<script>` blocks of a Vue or Svelte component; an Astro component's
 * frontmatter and `<script>` blocks; and the markup of these three.
 * `readWhole: false` keeps a plain JavaScript file from being planned as a
 * whole (a module of the site's own named like a banner's file).
 */
export function ownCodeOf(
  file: string,
  source: string,
  readWhole = true,
): InlineCode[] {
  const extension = extname(file).toLowerCase();
  const unit = (start: number, text: string, planned = false) => ({
    file,
    source,
    start,
    text,
    own: { planned },
  });
  if (PLAIN_SCRIPTS.has(extension)) return [unit(0, source, readWhole)];
  if (![".vue", ".svelte", ".astro"].includes(extension)) {
    return [unit(0, source)];
  }
  const front = extension === ".astro" ? FRONTMATTER.exec(source) : undefined;
  const frontEnd = front ? front[0].length : 0;
  const elements = findElements(source).filter(
    (element) => element.start >= frontEnd,
  );
  let markup = blank(maskComments(source), 0, frontEnd);
  for (const element of elements) {
    if (element.name === "script") {
      markup = blank(markup, element.start, element.end);
    }
  }
  return [
    ...(front ? [unit(front[1]?.length ?? 0, front[2] ?? "")] : []),
    ...elements.flatMap((element) =>
      element.content !== undefined && element.contentStart !== undefined
        ? [unit(element.contentStart, element.content)]
        : [],
    ),
    { ...unit(0, markup), markup: true as const },
  ];
}

export interface ToolEditFor {
  tool: string;
  edit: PlannedEdit;
}

/**
 * The inline scripts and event-handler attributes of a template, and its
 * other attributes (a framework's `@click`, `x-init`, `hx-on:…`), whose values
 * are searched as markup; not those of a `<script>` or `<link>` element that
 * loads a banner (Klaro's `data-config="klaroConfig"`), which go with it.
 */
export function inlineCodeOf(file: string, source: string): InlineCode[] {
  const loaders = findElements(source).filter(
    (element) =>
      element.url !== undefined &&
      consentToolSignals("url", element.url).length > 0,
  );
  const attributeCode = (attribute: HandlerAttribute) => ({
    file,
    source,
    start: attribute.codeStart,
    text: attribute.code,
    attribute: {
      name: attribute.name,
      start: attribute.start,
      end: attribute.end,
    },
  });
  return [
    ...findElements(source).flatMap((element) =>
      element.content !== undefined && element.contentStart !== undefined
        ? [
            {
              file,
              source,
              start: element.contentStart,
              text: element.content,
              element,
            },
          ]
        : [],
    ),
    ...findHandlerAttributes(source).map(attributeCode),
    ...findOtherAttributes(source)
      .filter(
        (attribute) =>
          !loaders.some(
            (element) =>
              attribute.start >= element.start && attribute.end <= element.end,
          ),
      )
      .map((attribute) => ({
        ...attributeCode(attribute),
        markup: true as const,
      })),
  ];
}

/**
 * Whether `matched` is text of the tool's (a snippet, a package, an address)
 * rather than a name its code uses (`cc`, a loader's `s`, `cmp_host`).
 */
const contains = (id: string, matched: string) =>
  consentToolById(id)?.snippets.includes(matched) === true ||
  !/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(matched);

/**
 * A `manual` edit at `offset` in a piece of the site's inline code, for a
 * person; `action` gets where it is ("The onclick attribute on line 2",
 * "Line 4") and the attribute's name.
 */
function placeEdit(
  place: InlineCode,
  offset: number,
  tool: string,
  matched: string,
  action: (where: CallPlace) => string,
): ToolEditFor {
  const at = place.start + offset;
  const line = lineOf(place.source, at);
  const lineStart = place.source.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = place.source.indexOf("\n", at);
  const { attribute, element } = place;
  return {
    tool,
    edit: {
      kind: "manual",
      file: place.file,
      line,
      lines: { start: line, end: line },
      ...(element
        ? { script: linesOf(place.source, element.start, element.end) }
        : {}),
      ...(attribute ? { attribute: attribute.name } : {}),
      automatic: false,
      action: action(
        attribute
          ? {
              where: `The ${attribute.name} attribute on line ${line}`,
              attribute: attribute.name,
            }
          : { where: `Line ${line}` },
      ),
      matched,
      excerpt: excerpt(
        attribute
          ? place.source.slice(attribute.start, attribute.end)
          : place.source.slice(
              lineStart,
              lineEnd === -1 ? place.source.length : lineEnd,
            ),
      ),
    },
  };
}

/** The edit for a place in the site's other code that uses `name`. */
const usePlace = (
  place: InlineCode,
  offset: number,
  tool: string,
  name: string,
  declaredAt: string,
) =>
  placeEdit(place, offset, tool, name, ({ where }) =>
    usePlaceAction({
      name: consentToolName(tool),
      matched: name,
      where,
      declaredAt,
    }),
  );

/**
 * The edits for an inline `<script>` that names the given cookie banners:
 * cuts of only their own code, or what a person changes with the script left
 * unchanged. Undefined when the whole element goes, as before. `inline` is
 * the site's code across the files the scan read; the script itself is left
 * out of it here.
 */
export function planInlineScript(
  file: string,
  source: string,
  element: SourceElement,
  toolIds: string[],
  inline: InlineCode[],
): ToolEditFor[] | undefined {
  const planned = planCode(
    file,
    source,
    element.contentStart ?? element.start,
    element.content ?? "",
    toolIds,
    inline,
    linesOf(source, element.start, element.end),
  );
  return planned === "whole" ? undefined : planned;
}

/**
 * The edits for one of the site's plain JavaScript files that names the
 * given cookie banners, decided as for an inline script: cuts of only their
 * own code, or what a person changes with the file left unchanged. When all
 * of its code is theirs, all of it goes and the file stays, empty, so every
 * tag or import that loads it keeps working.
 */
export function planScriptFile(
  file: string,
  source: string,
  toolIds: string[],
  matched: Map<string, string>,
  inline: InlineCode[],
): ToolEditFor[] {
  const planned = planCode(file, source, 0, source, toolIds, inline);
  if (planned !== "whole") return planned;
  const from = source.length - source.trimStart().length;
  const lines = linesOf(source, from, source.trimEnd().length);
  return toolIds.map((tool) => {
    const signal = matched.get(tool) ?? "";
    return {
      tool,
      edit: {
        kind: "remove-code",
        file,
        line: lines.start,
        lines,
        automatic: true,
        action: removeFileCodeAction({
          name: consentToolName(tool),
          matched: signal,
          contains: contains(tool, signal),
          lines,
        }),
        matched: signal,
        excerpt: excerpt(source),
        range: { start: 0, end: source.length, text: source },
      },
    };
  });
}

/**
 * The plan of `text` (at `offset` in `source`) for the given banners, as
 * edits; `whole` when all of it is theirs. `script` is the lines of the
 * `<script>` element of an inline script; a script file has none.
 */
function planCode(
  file: string,
  source: string,
  offset: number,
  text: string,
  toolIds: string[],
  inline: InlineCode[],
  script?: { start: number; end: number },
): ToolEditFor[] | "whole" {
  const tools = toolIds.flatMap((id) => consentToolById(id) ?? []);
  const elsewhere = inline.filter(
    (code) => !(code.file === file && code.start === offset),
  );
  const plan = separateToolCode(
    text,
    tools,
    elsewhere.map((code) => {
      const mode = modeOf(code);
      // A declared name in markup counts as a whole word (`words`).
      return mode === "code"
        ? code.text
        : { text: code.text, mode: mode === "markup" ? "words" : mode };
    }),
  );
  if (plan.kind === "whole") return "whole";
  if (plan.kind === "none") return [];
  const isFile = script === undefined;
  return plan.parts.flatMap((part): ToolEditFor[] => {
    const start = offset + part.start;
    const end = offset + part.end;
    const lines = linesOf(source, start, end);
    const common = {
      file,
      line: lines.start,
      lines,
      ...(script ? { script } : {}),
      matched: part.matched,
      excerpt: excerpt(source.slice(start, end)),
    };
    const described = {
      name: consentToolName(part.tool),
      matched: part.matched,
      contains: contains(part.tool, part.matched),
      lines,
      file: isFile,
    };
    if ("cut" in part) {
      const cut = {
        start: offset + part.cut.start,
        end: offset + part.cut.end,
      };
      return [
        {
          tool: part.tool,
          edit: {
            kind: "remove-code",
            ...common,
            automatic: true,
            action: removeCodeAction(described),
            range: { ...cut, text: source.slice(cut.start, cut.end) },
          },
        },
      ];
    }
    const uses = (part.usedIn ?? []).flatMap(({ index, offset: at }) => {
      const place = elsewhere[index];
      return place ? [{ place, at }] : [];
    });
    const declaredAt = `${file} (${span(lines)})`;
    return [
      {
        tool: part.tool,
        edit: {
          kind: "manual",
          ...common,
          automatic: false,
          action: manualAction(part.reason, {
            ...described,
            places: uses.map(
              ({ place, at }) =>
                `${place.file}:${lineOf(place.source, place.start + at)}`,
            ),
          }),
        },
      },
      ...uses.map(({ place, at }) =>
        usePlace(place, at, part.tool, part.matched, declaredAt),
      ),
    ];
  });
}

/**
 * Whether a template's inline script or a plain JavaScript file names `tool`
 * by a snippet: then planning covers it.
 */
const names = (code: InlineCode, tool: ConsentToolSignature) => {
  if (code.element === undefined && !code.own?.planned) return false;
  const text = withoutComments(code.text);
  return tool.snippets.some((snippet) => text.includes(snippet));
};

/**
 * Calls into a cookie banner from the site's markup (`onclick="UC_UI…"`), for
 * every banner whose globals they use, and from the site's other inline
 * scripts, script files and components (their markup too), for the banners being removed
 * (`removed`, by id): they throw once the banner is gone. Reported for a
 * person; never edited.
 */
/**
 * How a piece of the site's code is searched for calls: markup by whole
 * names; a TypeScript or JSX file and a component's script loosely, any
 * object's property of the name included; everything else as code.
 */
const modeOf = (code: InlineCode): UseMode =>
  code.markup ? "markup" : code.own && !code.own.planned ? "loose" : "code";

export function toolCalls(
  inline: InlineCode[],
  removed: readonly string[],
): ToolEditFor[] {
  return inline.flatMap((code) => {
    // A handler attribute is reported for every tool; other code, a
    // framework's attribute included, for the tools being removed.
    const tools =
      code.attribute && !code.markup
        ? CONSENT_TOOLS
        : CONSENT_TOOLS.filter(
            (tool) => removed.includes(tool.id) && !names(code, tool),
          );
    return toolCallsIn(code.text, tools, modeOf(code), removed).map((call) =>
      placeEdit(code, call.offset, call.tool, call.name, (place) =>
        callAction(place, {
          name: consentToolName(call.tool),
          matched: call.name,
          removed: removed.includes(call.tool),
        }),
      ),
    );
  });
}

/**
 * Calls into a TCF API (`__cmp('showScreen')`, `__tcfapi(…)`) in the site's
 * markup and inline scripts, when a tool being removed provides that API
 * (its signature's `tcf`): under that tool, or under the first of them, named "the
 * old consent tool", when several do. None when no tool being removed
 * provides it. Reported for a person; never edited.
 */
export function tcfCalls(
  inline: InlineCode[],
  removed: readonly string[],
): ToolEditFor[] {
  const providers = CONSENT_TOOLS.filter((tool) =>
    removed.includes(tool.id),
  ).flatMap((tool) => {
    const apis: readonly string[] | undefined = tool.tcf;
    return apis ? [{ tool, apis }] : [];
  });
  if (providers.length === 0) return [];
  return inline.flatMap((code) => {
    // A script of a tool being removed is planned with it.
    if (providers.some(({ tool }) => names(code, tool))) return [];
    return tcfCallsIn(code.text, modeOf(code)).flatMap((call) => {
      const by = providers.filter(({ apis }) => apis.includes(call.name));
      const [first] = by;
      if (!first) return [];
      const name = by.length === 1 ? first.tool.name : undefined;
      return [
        placeEdit(code, call.offset, first.tool.id, call.name, (place) =>
          tcfCallAction(place, {
            ...(name !== undefined ? { name } : {}),
            matched: call.name,
          }),
        ),
      ];
    });
  });
}
