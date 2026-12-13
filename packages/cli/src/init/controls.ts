/**
 * The site's controls wired to a cookie banner being removed, by the
 * banner's own documentation (`controls` and `openCalls` of its signature):
 * links and buttons that open its settings, accept or reject, placeholders
 * it fills, WordPress shortcodes. Pure: it gets a file's text and the
 * banners, and says which start tags can open OKConsent's settings instead
 * (`data-okc-open`, added; a handler that holds exactly one documented open
 * call dropped) and which a person has to change.
 */
import type {
  ConsentToolControl,
  ConsentToolControlAction,
  ConsentToolSignature,
} from "@okconsent/schema/consent-tools";
import { maskComments } from "./head";
import { braceEnd } from "./source-text";
import { openingTagEnd } from "./tags";

/** Where a start tag is: a page or template, a component's markup, a JSX or TSX file. */
export type MarkupKind = "page" | "markup" | "jsx";

/** A control of a banner found on a start tag. */
export interface ControlFound {
  tool: string;
  /** The attribute that wires it, as written: `class`, `:class`, `data-cc`, `href`, `id`, `onclick`. */
  attribute: string;
  /** The trigger: the class, the value, the address, the id or the documented call. */
  matched: string;
  does: ConsentToolControlAction;
  /**
   * Why a person changes it: `action`, it does something else than open the
   * settings; `dynamic`, a binding or an expression sets it; `templated`, the
   * template builds the tag; `string`, the tag is in a string of code. A
   * click on it would do something else as well, which data-okc-open stops:
   * `address`, its link goes to another address; `submit`, it submits a form;
   * `element`, it is no link, button, span, image or list item; `contains`,
   * it holds a link or form control; `script`, its `javascript:` address
   * runs the site's own code; `inside`, a link that leaves the page or a form
   * control holds it. Absent when the tag is switched.
   */
  left?: ControlLeft;
  /** `address`, `script`, `inside` (a link): where the link goes, as written; absent when a binding sets it. */
  address?: string;
  /** `element`: the element's name, as written; `inside`: the element around it. */
  element?: string;
  /** It is a handler (`onclick`, `href="javascript:…"`) that holds exactly one documented open call. */
  handler?: true;
}

export type ControlLeft =
  | "action"
  | "dynamic"
  | "templated"
  | "string"
  | "address"
  | "submit"
  | "element"
  | "contains"
  | "script"
  | "inside";

/** A start tag with controls of a banner on it. */
export interface ControlTag {
  start: number;
  end: number;
  /** The tag as it opens OKConsent's settings instead, when that is safe. */
  replacement?: string;
  /** The handlers that hold exactly one documented open call, by their range in the text. */
  handlers: { start: number; end: number }[];
  found: ControlFound[];
}

interface Attribute {
  /** As written. */
  name: string;
  /** The value without its quotes or braces; none for a bare attribute. */
  value?: string;
  kind: "quoted" | "bare" | "expression" | "none";
  /** Its range in the tag, and its value's. */
  start: number;
  end: number;
  valueStart: number;
}

/** The tags whose controls are never a link or button of the site's. */
const NOT_CONTROLS = new Set(["script", "style", "link", "meta", "head"]);
const START_TAG = /<([a-zA-Z][\w.:-]*)(?=[\s/>])/g;
const TEMPLATE_TAG = /\{\{|\{%|<\?|<%/;

/** The attributes of a start tag (`tag` from `<` to `>`), with their ranges in it. */
function attributesOf(tag: string, nameEnd: number): Attribute[] {
  const found: Attribute[] = [];
  let index = nameEnd;
  const close = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1;
  while (index < close) {
    const char = tag[index] ?? "";
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    const start = index;
    if (char === "{") {
      // `{...props}`, Svelte's `{name}`: an expression in place of attributes.
      index = braceEnd(tag, index);
      found.push({
        name: tag.slice(start, index),
        kind: "expression",
        start,
        end: index,
        valueStart: start,
      });
      continue;
    }
    const name = /^[^\s=>/"'{]+/.exec(tag.slice(index))?.[0];
    if (!name) {
      index++;
      continue;
    }
    index += name.length;
    let after = index;
    while (/\s/.test(tag[after] ?? "")) after++;
    if (tag[after] !== "=") {
      found.push({ name, kind: "none", start, end: index, valueStart: index });
      continue;
    }
    after++;
    while (/\s/.test(tag[after] ?? "")) after++;
    const quote = tag[after];
    if (quote === '"' || quote === "'") {
      const end = tag.indexOf(quote, after + 1);
      const valueEnd = end === -1 ? close : end;
      found.push({
        name,
        value: tag.slice(after + 1, valueEnd),
        kind: "quoted",
        start,
        end: valueEnd + 1,
        valueStart: after + 1,
      });
      index = valueEnd + 1;
    } else if (quote === "{") {
      const end = braceEnd(tag, after);
      found.push({
        name,
        value: tag.slice(after + 1, end - 1),
        kind: "expression",
        start,
        end,
        valueStart: after + 1,
      });
      index = end;
    } else {
      const bare = /^[^\s>]+/.exec(tag.slice(after))?.[0] ?? "";
      found.push({
        name,
        value: bare,
        kind: "bare",
        start,
        end: after + bare.length,
        valueStart: after,
      });
      index = after + bare.length;
    }
  }
  return found;
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `token` as a whole class name or word in `text`. */
const hasWord = (text: string, token: string) =>
  new RegExp(`(?<![\\w-])${literal(token)}(?![\\w-])`).test(text);

/** Whether `href` is the control's address: `#x` as any address's fragment, `?x` as its whole query, `?x=` as its query's start. */
export function hrefMatches(href: string, control: string): boolean {
  const value = href.trim();
  if (control.startsWith("#")) {
    return new RegExp(`^[^#]*${literal(control)}$`).test(value);
  }
  if (control.startsWith("?")) {
    return control.endsWith("=")
      ? new RegExp(`^[^?#]*${literal(control)}[^&#]*(?:#.*)?$`).test(value)
      : new RegExp(`^[^?#]*${literal(control)}(?:#.*)?$`).test(value);
  }
  return value === control;
}

/** The documented trigger of a control: the class, the value, the address or the id. */
const triggerOf = (control: ConsentToolControl): string | undefined =>
  "attribute" in control
    ? control.value
    : "className" in control
      ? control.className
      : "href" in control
        ? control.href
        : "id" in control
          ? control.id
          : undefined;

/** Names of a binding or directive for `attribute` (`:class`, `v-bind:class`, `[class]`, `class:list`). */
const bindsTo = (name: string, attribute: string) => {
  const bare = name.replace(/^(?::|v-bind:|\[)/, "").replace(/\]$/, "");
  return (
    bare.toLowerCase() === attribute ||
    (attribute === "class" &&
      (bare === "className" || bare.startsWith("class:")))
  );
};

/** How a control matches an attribute: `static`, `dynamic`, or not at all. */
function matchOf(
  attribute: Attribute,
  control: ConsentToolControl,
): "static" | "dynamic" | undefined {
  const trigger = triggerOf(control);
  if (trigger === undefined) return undefined;
  const wired =
    "attribute" in control
      ? control.attribute
      : "className" in control
        ? "class"
        : "href" in control
          ? "href"
          : "id";
  const name = attribute.name;
  const plain =
    name.toLowerCase() === wired || (wired === "class" && name === "className");
  const value = attribute.value ?? "";
  const statically =
    "className" in control
      ? value.split(/\s+/).includes(trigger)
      : "href" in control
        ? hrefMatches(value, trigger)
        : value.trim() === trigger;
  if (
    plain &&
    (attribute.kind === "quoted" || attribute.kind === "bare") &&
    !/[{}]/.test(value)
  ) {
    return statically ? "static" : undefined;
  }
  // A binding, an expression or an interpolated value that names the trigger.
  if (
    (plain || bindsTo(name, wired)) &&
    (hasWord(value, trigger) ||
      ("className" in control && name === `class:${trigger}`))
  ) {
    return "dynamic";
  }
  return undefined;
}

/** `code` without the white space outside its strings. */
function withoutSpaces(code: string): string {
  let out = "";
  let quote: string | undefined;
  for (const char of code) {
    if (quote) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (/\s/.test(char)) {
      continue;
    }
    out += char;
  }
  return out;
}

/** A handler's code as compared with a documented call: no space outside strings, `'` for `"`, no `return`, `window.` or trailing `;`. */
export const normalCall = (code: string) =>
  withoutSpaces(
    code
      .replace(/&quot;|&#34;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&"),
  )
    .replace(/"/g, "'")
    .replace(/^return(?=[\w$])/, "")
    .replace(/^window\./, "")
    .replace(/;+$/, "");

/**
 * A tag's name as the markup means it: in a page HTML's names are not
 * case-sensitive; in JSX and components' markup a capital marks a component.
 */
const elementName = (name: string, kind: MarkupKind) =>
  kind === "page" ? name.toLowerCase() : name;

/** Elements a click on which does nothing else by itself: data-okc-open may take the click. */
const ON_PAGE_ELEMENTS = new Set(["a", "button", "span", "img", "li"]);
/** A link, form control or nested list inside an element: data-okc-open would take its clicks too. */
const CLICKABLE_INSIDE =
  /<(?:a|button|input|select|textarea|form|label|summary|area|ul|ol|menu|Link|NuxtLink|RouterLink|router-link|nuxt-link)(?=[\s/>])/i;

/** What follows the start tag that ends at `end`, up to its element's end tag (or, for a list item, the next one). */
function contentOf(masked: string, name: string, end: number): string {
  const flags = name.toLowerCase() === name ? "gi" : "g";
  const tags = new RegExp(`<(/?)${literal(name)}(?=[\\s/>])`, flags);
  tags.lastIndex = end;
  let depth = 1;
  for (let match = tags.exec(masked); match; match = tags.exec(masked)) {
    if (match[1]) depth--;
    else if (name.toLowerCase() === "li") {
      // A list item ends where the next one starts.
      if (depth === 1) return masked.slice(end, match.index);
    } else depth++;
    if (depth === 0) return masked.slice(end, match.index);
  }
  if (name.toLowerCase() === "li") {
    const close = /<\/(?:ul|ol|menu)\s*>/i.exec(masked.slice(end));
    return masked.slice(end, close ? end + close.index : masked.length);
  }
  return masked.slice(end);
}

/** Addresses that only open a banner's settings, bare (`?cmpscreen`, also as `/?cmpscreen`). */
export const bareAddressesOf = (tools: readonly ConsentToolSignature[]) =>
  tools.flatMap((tool) =>
    (tool.controls ?? []).flatMap((control) =>
      "href" in control && control.does === "opens" ? [control.href] : [],
    ),
  );

/**
 * Where a click on a link with this static address goes: nowhere (a
 * fragment, the tool's bare address, `javascript:void(0)` and the like), into
 * the site's own script (any other `javascript:`), or to another address.
 */
export function addressKind(
  value: string,
  bareAddresses: readonly string[],
): "stays" | "script" | "leaves" {
  const address = value.trim();
  if (
    address.startsWith("#") ||
    bareAddresses.some((bare) => address === bare || address === `/${bare}`)
  ) {
    return "stays";
  }
  const script = /^javascript:([\s\S]*)$/i.exec(address);
  if (!script) return "leaves";
  return /^\s*(?:void\s*\(\s*0\s*\)|void\s+0)?\s*;?\s*$/i.test(script[1] ?? "")
    ? "stays"
    : "script";
}

/** The link's address, when the markup writes it as a plain value. */
const plainHref = (href: Attribute) =>
  href.name.toLowerCase() === "href" &&
  (href.kind === "quoted" || href.kind === "bare") &&
  !/[{}]/.test(href.value ?? "")
    ? (href.value ?? "")
    : undefined;

/** Whether a button's type is one that does nothing else (`type="button"`; none, as the vendors document it). */
function plainButton(attributes: readonly Attribute[]): boolean {
  const type = attributes.find((attribute) => bindsTo(attribute.name, "type"));
  return (
    type === undefined ||
    (type.name.toLowerCase() === "type" &&
      (type.kind === "quoted" || type.kind === "bare") &&
      /^\s*button\s*$/i.test(type.value ?? ""))
  );
}

/** Elements that never hold content. */
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/** The elements still open at `at`, outermost first, with their attributes. */
function ancestorsAt(
  text: string,
  masked: string,
  at: number,
  kind: MarkupKind,
): { name: string; attributes: Attribute[] }[] {
  const open: { name: string; attributes: Attribute[] }[] = [];
  const tags = /<(\/?)([a-zA-Z][\w.:-]*)(?=[\s/>])/g;
  for (let match = tags.exec(masked); match; match = tags.exec(masked)) {
    if (match.index >= at) break;
    const name = elementName(match[2] ?? "", kind);
    if (match[1]) {
      const index = open.map((element) => element.name).lastIndexOf(name);
      if (index === -1) continue;
      // A link stays open until its own end tag: browsers rebuild an
      // unclosed one around what follows.
      const closed = open.splice(index);
      open.push(...closed.slice(1).filter((element) => element.name === "a"));
      continue;
    }
    const end = openingTagEnd(masked, match.index);
    if (end === -1 || end > at) break;
    tags.lastIndex = end;
    const tag = text.slice(match.index, end);
    if (VOID_ELEMENTS.has(name) || tag.endsWith("/>")) continue;
    open.push({ name, attributes: attributesOf(tag, 1 + name.length) });
  }
  return open;
}

/**
 * Why a click on the control would do something else besides opening the
 * settings (which data-okc-open stops), or undefined when it only opens them:
 * the element and its address, its type, what it holds and what holds it.
 * `handled`: the handlers the switch drops or sets to `#`.
 */
function leavesPage(
  name: string,
  kind: MarkupKind,
  attributes: readonly Attribute[],
  handled: readonly Attribute[],
  tag: string,
  content: () => string,
  ancestors: () => { name: string; attributes: Attribute[] }[],
  bareAddresses: readonly string[],
): Pick<ControlFound, "left" | "address" | "element"> | undefined {
  const element = elementName(name, kind);
  if (!ON_PAGE_ELEMENTS.has(element)) return { left: "element", element: name };
  if (element === "button" && !plainButton(attributes)) {
    return { left: "submit" };
  }
  const href = attributes.find(
    (attribute) =>
      bindsTo(attribute.name, "href") && !handled.includes(attribute),
  );
  if (href) {
    const value = plainHref(href);
    if (value === undefined) return { left: "address" };
    const goes = addressKind(value, bareAddresses);
    if (goes !== "stays") {
      return { left: goes === "script" ? "script" : "address", address: value };
    }
  }
  if (
    !tag.endsWith("/>") &&
    element !== "img" &&
    CLICKABLE_INSIDE.test(content())
  ) {
    return { left: "contains" };
  }
  // A link or form control around it: its click would be stopped too.
  for (const ancestor of ancestors()) {
    if (ancestor.name === "a") {
      const around = ancestor.attributes.find((attribute) =>
        bindsTo(attribute.name, "href"),
      );
      const value = around && plainHref(around);
      if (around && value === undefined) {
        return { left: "inside", element: "a" };
      }
      if (
        value !== undefined &&
        addressKind(value, bareAddresses) !== "stays"
      ) {
        return { left: "inside", address: value, element: "a" };
      }
    } else if (
      ancestor.name === "button" &&
      !plainButton(ancestor.attributes)
    ) {
      return { left: "inside", element: "button" };
    } else if (ancestor.name === "label" || ancestor.name === "summary") {
      return { left: "inside", element: ancestor.name };
    }
  }
  return undefined;
}

/** Whether the tag is in a string of code rather than JSX: what comes before its `<`. */
function inString(text: string, at: number): boolean {
  const before = text.slice(0, at).replace(/\s+$/, "");
  if (before === "") return false;
  if (/\breturn$/.test(before)) return false;
  return !/[(>{}?:=,&|;]$/.test(before);
}

/** The start tag with data-okc-open added and the given attributes dropped or set to `#`. */
function switched(
  tag: string,
  nameEnd: number,
  drop: readonly Attribute[],
  toHash: readonly Attribute[],
  add: boolean,
): string {
  let text = tag;
  const changes = [
    ...drop.map((attribute) => ({ attribute, hash: false })),
    ...toHash.map((attribute) => ({ attribute, hash: true })),
  ].sort((a, b) => b.attribute.start - a.attribute.start);
  for (const { attribute, hash } of changes) {
    if (hash) {
      text = `${text.slice(0, attribute.valueStart)}#${text.slice(attribute.end - 1)}`;
    } else {
      let from = attribute.start;
      while (from > 0 && /\s/.test(text[from - 1] ?? "")) from--;
      text = text.slice(0, from) + text.slice(attribute.end);
    }
  }
  if (!add) return text;
  // Right after the name: an unquoted value at the tag's end stays as it was.
  return `${text.slice(0, nameEnd)} data-okc-open${text.slice(nameEnd)}`;
}

/**
 * The start tags in `text` with a control of one of `tools`, and how each can
 * open OKConsent's settings instead. A static trigger that opens the
 * banner's settings gets `data-okc-open` added; in a page, a handler
 * (`onclick`, `href="javascript:…"`) whose whole code is one of the banner's
 * documented open calls is dropped (an address becomes `#`) as well. Everything
 * else is found for a person: another action, a dynamic binding, a tag the
 * template builds, a tag in a string of code.
 */
export function controlsIn(
  text: string,
  kind: MarkupKind,
  tools: readonly ConsentToolSignature[],
): ControlTag[] {
  let masked = maskComments(text);
  if (kind !== "jsx") {
    // What is inside a script or a style is not markup.
    masked = masked.replace(
      /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
      (_, open: string, _name, body: string, close: string) =>
        open + body.replace(/[^\n]/g, " ") + close,
    );
  }
  const calls = tools.flatMap((tool) =>
    (tool.openCalls ?? []).map((call) => ({
      tool: tool.id,
      call,
      normal: normalCall(call),
    })),
  );
  const bareAddresses = bareAddressesOf(tools);
  const tags: ControlTag[] = [];
  START_TAG.lastIndex = 0;
  for (
    let match = START_TAG.exec(masked);
    match;
    match = START_TAG.exec(masked)
  ) {
    const start = match.index;
    const end = openingTagEnd(masked, start);
    if (end === -1) continue;
    START_TAG.lastIndex = end;
    const name = match[1] ?? "";
    // In JSX and components' markup, `Link` is a component, not the HTML element.
    if (NOT_CONTROLS.has(elementName(name, kind))) continue;
    const tag = text.slice(start, end);
    const attributes = attributesOf(tag, 1 + name.length);
    const templated = kind === "page" && TEMPLATE_TAG.test(tag);
    const stringy = kind === "jsx" && inString(text, start);
    const hasOpen = attributes.some(
      (attribute) => attribute.name.toLowerCase() === "data-okc-open",
    );
    const found: ControlFound[] = [];
    const drop: Attribute[] = [];
    const toHash: Attribute[] = [];
    let opens = false;
    for (const attribute of attributes) {
      for (const tool of tools) {
        for (const control of tool.controls ?? []) {
          if ("shortcode" in control) continue;
          const how = matchOf(attribute, control);
          if (!how) continue;
          const left = templated
            ? "templated"
            : how === "dynamic"
              ? "dynamic"
              : stringy
                ? "string"
                : control.does !== "opens"
                  ? "action"
                  : undefined;
          if (!left && hasOpen) continue; // It opens OKConsent's settings already.
          if (!left) opens = true;
          found.push({
            tool: tool.id,
            attribute: attribute.name,
            matched: triggerOf(control) ?? "",
            does: control.does,
            ...(left ? { left } : {}),
          });
        }
      }
      // A page's handler that holds exactly one documented open call.
      const handler = attribute.name.toLowerCase();
      if (
        kind !== "page" ||
        templated ||
        attribute.kind !== "quoted" ||
        (handler !== "onclick" && handler !== "href")
      ) {
        continue;
      }
      const code =
        handler === "href"
          ? /^\s*javascript:/i.test(attribute.value ?? "")
            ? (attribute.value ?? "").replace(/^\s*javascript:/i, "")
            : undefined
          : attribute.value;
      if (code === undefined) continue;
      const call = calls.find(({ normal }) => normal === normalCall(code));
      if (!call) continue;
      found.push({
        tool: call.tool,
        attribute: attribute.name,
        matched: call.call,
        does: "opens",
        handler: true,
      });
      if (handler === "href") toHash.push(attribute);
      else drop.push(attribute);
    }
    if (found.length === 0) continue;
    let change = (opens || drop.length > 0 || toHash.length > 0) && !templated;
    if (change && !hasOpen) {
      // data-okc-open stops whatever else a click on it does: only where a
      // click on it does nothing else is it switched.
      const leaves = leavesPage(
        name,
        kind,
        attributes,
        [...drop, ...toHash],
        tag,
        () => contentOf(masked, name, end),
        () => ancestorsAt(text, masked, start, kind),
        bareAddresses,
      );
      if (leaves) {
        change = false;
        for (const entry of found) {
          if (!entry.left) Object.assign(entry, leaves);
        }
      }
    }
    tags.push({
      start,
      end,
      ...(change
        ? {
            replacement: switched(tag, 1 + name.length, drop, toHash, !hasOpen),
          }
        : {}),
      handlers: [...drop, ...toHash].map((attribute) => ({
        start: start + attribute.start,
        end: start + attribute.end,
      })),
      found,
    });
  }
  return tags;
}

/** An element held back by a banner's markup (`markers` of its signature). */
export interface MarkerFound {
  tool: string;
  /** The start tag's range. */
  start: number;
  end: number;
  /** The element's name as written (`script`, `iframe`). */
  element: string;
  /** The attribute that marks it: the class where a class does, else the first marker attribute. */
  attribute: string;
  /** The banner's own attributes on it, as written (`data-cookieconsent`, `class _iub_cs_activate`). */
  marks: string[];
  /** The attribute that holds its address, as written (`uc-src`, `data-src`, `src`). */
  address?: string;
  /** Whether it is typed `text/plain`. */
  textPlain: boolean;
  /** Whether it names its real type in `data-type` (Klaro). */
  realType: boolean;
}

/**
 * The elements in `text` (a page, a template or a component's file) that one
 * of `tools` holds back by its documented markup (`<script type="text/plain"
 * data-cookieconsent>`, `<iframe uc-src>`): once the banner is gone, nothing
 * runs or loads them. Not in comments, nor inside a script's text.
 */
export function markersIn(
  text: string,
  tools: readonly ConsentToolSignature[],
): MarkerFound[] {
  const masked = maskComments(text).replace(
    /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
    (_, open: string, _name, body: string, close: string) =>
      open + body.replace(/[^\n]/g, " ") + close,
  );
  const found: MarkerFound[] = [];
  START_TAG.lastIndex = 0;
  for (
    let match = START_TAG.exec(masked);
    match;
    match = START_TAG.exec(masked)
  ) {
    const start = match.index;
    const end = openingTagEnd(masked, start);
    if (end === -1) continue;
    START_TAG.lastIndex = end;
    const name = match[1] ?? "";
    const attributes = attributesOf(text.slice(start, end), 1 + name.length);
    const value = (wanted: string) =>
      attributes.find(
        (attribute) => attribute.name.toLowerCase() === wanted.toLowerCase(),
      );
    const classes = (value("class")?.value ?? "").split(/\s+/).filter(Boolean);
    const textPlain =
      value("type")?.value?.trim().toLowerCase() === "text/plain";
    // The vendor's attribute first: an element may keep a placeholder in src.
    const address = ["uc-src", "data-src", "src"]
      .map((wanted) => value(wanted)?.name)
      .find((written) => written !== undefined);
    for (const tool of tools) {
      for (const marker of tool.markers ?? []) {
        if (!marker.tags.includes(name.toLowerCase())) continue;
        if (marker.textPlain && !textPlain) continue;
        if (!(marker.attributes ?? []).every((wanted) => value(wanted)))
          continue;
        const prefix = marker.classPrefix;
        const token = marker.className
          ? classes.find((candidate) => candidate === marker.className)
          : prefix
            ? classes.find((candidate) => candidate.startsWith(prefix))
            : undefined;
        if ((marker.className || prefix) && !token) continue;
        const marks = [
          ...(marker.attributes ?? []).map(
            (wanted) => value(wanted)?.name ?? wanted,
          ),
          ...(token ? [`class ${token}`] : []),
        ];
        found.push({
          tool: tool.id,
          start,
          end,
          element: name,
          attribute: token ? "class" : (marker.attributes?.[0] ?? "class"),
          marks,
          ...(address !== undefined ? { address } : {}),
          textPlain,
          realType: value("data-type") !== undefined,
        });
        break;
      }
    }
  }
  return found;
}

/** A banner's WordPress shortcode in a template, by its name and what follows it. */
export function shortcodesIn(
  text: string,
  tools: readonly ConsentToolSignature[],
): {
  tool: string;
  shortcode: string;
  does: ConsentToolControlAction;
  offset: number;
}[] {
  return tools
    .flatMap((tool) =>
      (tool.controls ?? []).flatMap((control) =>
        "shortcode" in control
          ? [
              ...text.matchAll(
                new RegExp(
                  `\\[${literal(control.shortcode)}(?=[\\s\\]/])`,
                  "g",
                ),
              ),
            ].map((match) => ({
              tool: tool.id,
              shortcode: control.shortcode,
              does: control.does,
              offset: match.index,
            }))
          : [],
      ),
    )
    .sort((a, b) => a.offset - b.offset);
}

/**
 * A banner's control trigger in the site's code (`classList.add("cky-banner-element")`,
 * `href = "#reopenBanner"`): the code builds a control the CLI cannot switch.
 * One per banner and line, the first on it.
 */
export function controlMentions(
  text: string,
  tools: readonly ConsentToolSignature[],
): {
  tool: string;
  matched: string;
  does: ConsentToolControlAction;
  offset: number;
}[] {
  const found = tools.flatMap((tool) =>
    (tool.controls ?? []).flatMap((control) => {
      const trigger = triggerOf(control);
      if (trigger === undefined) return [];
      const after = /[\w-]$/.test(trigger) ? "(?![\\w-])" : "";
      return [
        ...text.matchAll(
          new RegExp(`(?<![\\w-])${literal(trigger)}${after}`, "g"),
        ),
      ].map((match) => ({
        tool: tool.id,
        matched: trigger,
        does: control.does,
        offset: match.index,
      }));
    }),
  );
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.offset - b.offset)
    .filter(({ tool, offset }) => {
      const line = text.slice(0, offset).split("\n").length;
      const key = `${tool}\0${line}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
