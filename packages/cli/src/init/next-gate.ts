/**
 * The consent gate of the Next.js App Router.
 *
 * `next/script` with a `src` (the default strategy) and the components of
 * `@next/third-parties` make React write a `<link rel="preload" as="script">`
 * for the file into `<head>`, ahead of the runtime's tag. The browser fetches
 * it before consent, which hands the visitor's IP address to the third party,
 * and nothing the runtime does can stop a request that starts before it does.
 * What React does not render, it does not preload: a client component renders
 * its children only once `window.okconsent.has(service)` is true.
 *
 * `init` generates that component (and the `useConsent` hook it rests on, if
 * the project has none) in the project's language, next to the root layout,
 * and wraps the tags that unambiguously belong to services that need consent:
 *
 *   <Script src="https://…">           with a literal address the configuration assigns
 *   <GoogleTagManager … />             `@next/third-parties/google`
 *   <GoogleAnalytics … />
 *
 * Anything else (an address built at render time, a `key`, a service that
 * shares the address with one that needs no consent) is left as it is and
 * reported by `convert.ts` or here, for the skill or an agent to wrap by hand.
 * Nothing is parsed beyond the opening tags, and an element that stands inside
 * a `<ConsentGate>` is not touched, so a second run changes nothing.
 */

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, posix } from "node:path";
import {
  type Attribute,
  addressOf,
  buildRules,
  couldMatch,
  type FileConversion,
  findOwners,
  gateRanges,
  isPagesRouterFile,
  lineOf,
  maskAllComments,
  readAttributes,
  skipReason,
  type TagConversion,
  type TagLeftover,
  type TagService,
} from "./convert";
import { MAX_FILE_BYTES } from "./file-kinds";
import { type Detection, walk } from "./frameworks";
import { openingTagEnd } from "./tags";

// --- the generated files -----------------------------------------------------

/**
 * The file names of the gate and the hook, in the order `init` tries them: the
 * first one nothing in the project occupies. A project's own
 * `app/use-consent.ts` (another banner's hook) or `app/consent-gate.tsx` is
 * never overwritten; `init` takes the next name instead.
 */
const stems = (names: readonly [string, string]) => [
  names[0],
  names[1],
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${names[1]}-${n}`),
];
const GATE_STEMS = stems(["consent-gate", "okconsent-gate"]);
const HOOK_STEMS = stems(["use-consent", "use-okconsent"]);
const EXTENSIONS = [".js", ".jsx", ".mjs", ".ts", ".tsx"];

const HOOK_JS = `"use client";

import { useEffect, useState } from "react";

/** True once the visitor allowed \`name\` (a category or a service ID). */
export function useConsent(name) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const consent = window.okconsent;
    if (!consent) return;
    setAllowed(consent.has(name));
    return consent.on("change", () => setAllowed(consent.has(name)));
  }, [name]);
  return allowed;
}
`;

const HOOK_TS = `"use client";

import { useEffect, useState } from "react";

interface ConsentApi {
  has(name: string): boolean;
  on(event: "consent" | "change", handler: () => void): () => void;
}

/** True once the visitor allowed \`name\` (a category or a service ID). */
export function useConsent(name: string): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const consent = (window as unknown as { okconsent?: ConsentApi })
      .okconsent;
    if (!consent) return;
    setAllowed(consent.has(name));
    return consent.on("change", () => setAllowed(consent.has(name)));
  }, [name]);
  return allowed;
}
`;

/** The gate; \`hook\` is the import path of \`useConsent\` from the gate's directory. */
export function gateSourceText(typescript: boolean, hook: string): string {
  const doc = `/**
 * Renders its children only while the visitor allowed \`service\` (a service ID
 * or a category). Put every tracker that needs consent inside it: nothing is
 * rendered before consent, so React writes no preload for it either.
 */`;
  // A gate renders nothing before consent, so nothing in the page shows a
  // tracker behind one that never opens (a mistyped service id). It notes what
  // it waits for in `window.__okconsentAwaited`; `okconsent verify`
  // reads it, nothing else does.
  const note = `// Notes what this gate waits for in window.__okconsentAwaited, where
  // \`okconsent verify\` finds a gate that never opens (a mistyped service
  // ID). Nothing else reads it.`;
  return typescript
    ? `"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { useConsent } from "${hook}";

${doc}
export function ConsentGate({
  service,
  children,
}: {
  service: string;
  children: ReactNode;
}) {
  const allowed = useConsent(service);
  ${note}
  useEffect(() => {
    const page = window as unknown as { __okconsentAwaited?: string[] };
    const awaited = page.__okconsentAwaited ?? (page.__okconsentAwaited = []);
    if (!awaited.includes(service)) awaited.push(service);
  }, [service]);
  return allowed ? <>{children}</> : null;
}
`
    : `"use client";

import { useEffect } from "react";
import { useConsent } from "${hook}";

${doc}
export function ConsentGate({ service, children }) {
  const allowed = useConsent(service);
  ${note}
  useEffect(() => {
    const awaited =
      window.__okconsentAwaited || (window.__okconsentAwaited = []);
    if (!awaited.includes(service)) awaited.push(service);
  }, [service]);
  return allowed ? <>{children}</> : null;
}
`;
}

export const hookSourceText = (typescript: boolean) =>
  typescript ? HOOK_TS : HOOK_JS;

// --- reading the imports -------------------------------------------------------

interface Names {
  script: string[];
  gtm: string[];
  ga: string[];
}

const IDENT = "[A-Za-z_$][\\w$]*";

function importedNames(source: string): Names {
  const names: Names = { script: [], gtm: [], ga: [] };
  for (const found of source.matchAll(
    new RegExp(
      `import\\s+(${IDENT})\\s*(?:,\\s*\\{[^}]*\\})?\\s*from\\s*["']next/script["']`,
      "g",
    ),
  )) {
    if (found[1]) names.script.push(found[1]);
  }
  for (const found of source.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*["']next\/script["']/g,
  )) {
    const alias = new RegExp(`\\bdefault\\s+as\\s+(${IDENT})`).exec(
      found[1] ?? "",
    );
    if (alias?.[1]) names.script.push(alias[1]);
  }
  for (const found of source.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*["']@next\/third-parties\/google["']/g,
  )) {
    for (const specifier of (found[1] ?? "").split(",")) {
      const parts = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(
        specifier,
      );
      const exported = parts?.[1];
      const local = parts?.[2] ?? exported;
      if (!exported || !local) continue;
      if (exported === "GoogleTagManager") names.gtm.push(local);
      if (exported === "GoogleAnalytics") names.ga.push(local);
    }
  }
  return names;
}

// --- finding the elements ------------------------------------------------------

interface Found {
  start: number;
  /** End of the whole element, children and closing tag included. */
  end: number;
  attributes: Attribute[];
}

/**
 * Every `<Name …>` element in the file (its closing tag found by nesting
 * depth). A tag counts when it starts outside a comment (`masked`); where tags
 * end is read from `source`, because blanking a comment must not move an end.
 */
function elementsNamed(masked: string, source: string, name: string): Found[] {
  const found: Found[] = [];
  const opening = new RegExp(`<${name.replace(/\$/g, "\\$")}(?=[\\s/>])`, "g");
  for (const match of masked.matchAll(opening)) {
    const openEnd = openingTagEnd(source, match.index);
    if (openEnd === -1) continue;
    const attributes = readAttributes(
      source.slice(match.index, openEnd),
      1 + name.length,
    );
    if (source[openEnd - 2] === "/") {
      found.push({ start: match.index, end: openEnd, attributes });
      continue;
    }
    const nesting = new RegExp(
      `<(/?)${name.replace(/\$/g, "\\$")}(?=[\\s/>])`,
      "g",
    );
    nesting.lastIndex = openEnd;
    let depth = 1;
    let end = -1;
    for (let next = nesting.exec(source); next; next = nesting.exec(source)) {
      if (masked[next.index] !== "<") continue; // inside a comment
      if (next[1]) {
        depth--;
        if (depth === 0) {
          const close = source.indexOf(">", next.index);
          end = close === -1 ? -1 : close + 1;
          break;
        }
      } else {
        const inner = openingTagEnd(source, next.index);
        if (inner !== -1 && source[inner - 2] !== "/") depth++;
      }
    }
    if (end !== -1) found.push({ start: match.index, end, attributes });
  }
  return found;
}

/** An attribute by name; `readAttributes` lower-cases the names it reads. */
const attribute = (found: Found, name: string) =>
  found.attributes.find((candidate) => candidate.name === name.toLowerCase());

// --- editing one file ----------------------------------------------------------

export interface GateSourceResult {
  content: string;
  converted: TagConversion[];
  notConverted: TagLeftover[];
}

interface Target {
  found: Found;
  element: "Script" | "GoogleTagManager" | "GoogleAnalytics";
  url: string;
  ids: string[];
}

const GATE_PROPS = {
  GoogleTagManager: {
    base: "https://www.googletagmanager.com/gtm.js?id=",
    id: "gtmId",
    url: "gtmScriptUrl",
  },
  GoogleAnalytics: {
    base: "https://www.googletagmanager.com/gtag/js?id=",
    id: "gaId",
    url: null,
  },
} as const;

function importLine(source: string, path: string): string {
  // Follow the file: its quotes and whether its imports end in a semicolon.
  const imports = [
    ...maskAllComments(source).matchAll(
      /^import(?:[\s\S]*?\sfrom)?\s*(["'])[^"']+\1(;?)[ \t]*\r?$/gm,
    ),
  ];
  const last = imports.at(-1);
  const quote = last?.[1] ?? '"';
  const semicolon = last ? (last[2] ?? "") : ";";
  return `import { ConsentGate } from ${quote}${path}${quote}${semicolon}`;
}

/** The text with the import added after the last one (or the directive), and where it went in. */
function withImport(
  source: string,
  path: string,
): { content: string; at: number } {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const line = importLine(source, path);
  const masked = maskAllComments(source);
  const imports = [
    ...masked.matchAll(
      /^import(?:[\s\S]*?\sfrom)?\s*(["'])[^"']+\1;?[ \t]*\r?$/gm,
    ),
  ];
  const last = imports.at(-1);
  if (last) {
    const end = last.index + last[0].replace(/\r$/, "").length;
    return {
      content: `${source.slice(0, end)}${eol}${line}${source.slice(end)}`,
      at: end,
    };
  }
  const directive =
    /^(?:\s*(?:["']use (?:client|server)["'];?[ \t]*\r?\n))+/.exec(masked);
  const at = directive ? directive[0].length : 0;
  return {
    content: `${source.slice(0, at)}${directive ? eol : ""}${line}${eol}${eol}${source.slice(at)}`,
    at,
  };
}

function wrap(source: string, target: Target): string {
  const { start, end } = target.found;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const before = source.slice(lineStart, start);
  const element = source.slice(start, end);
  const alone = before.trim() === "";
  const unit = before.includes("\t") ? "\t" : "  ";
  // A template literal inside would change if its lines were indented.
  const reindent = !element.includes("`");
  let text = element;
  for (const id of [...target.ids].reverse()) {
    const open = `<ConsentGate service="${id}">`;
    if (!alone) {
      text = `${open}${text}</ConsentGate>`;
      continue;
    }
    // The opening tag takes the place of the element (after `before`); the
    // element moves one level in, on lines of its own.
    const inner = text.split(/\r?\n/).map((line, index) => {
      if (index === 0) return `${before}${unit}${line}`;
      return reindent && line.trim() !== "" ? `${unit}${line}` : line;
    });
    text = [open, ...inner, `${before}</ConsentGate>`].join(eol);
  }
  return source.slice(0, start) + text + source.slice(end);
}

/**
 * Wraps the unambiguous trackers of one file in `<ConsentGate>` and adds the
 * import (`gateImport` is the path from this file to the gate, without
 * extension). Files without a `next/script` or `@next/third-parties/google`
 * import come back unchanged.
 */
export function gateSource(
  source: string,
  file: string,
  services: readonly TagService[],
  gateImport: string,
): GateSourceResult {
  // Comments are blanked (same length): a commented-out tag is neither
  // wrapped nor counted, and a commented-out import is no import.
  const masked = maskAllComments(source);
  const names = importedNames(masked);
  /** A `<Script>` of a file that does not import next/script: listed, never wrapped. */
  const unimported =
    names.script.length === 0 && /<Script(?=[\s/>])/.test(masked);
  if (
    names.script.length + names.gtm.length + names.ga.length === 0 &&
    !unimported
  ) {
    return { content: source, converted: [], notConverted: [] };
  }
  const rules = buildRules(services);
  const needsConsent = new Set(
    services.filter((s) => s.requiresConsent).map((s) => s.id),
  );
  const consentRules = rules.filter((rule) => needsConsent.has(rule.serviceId));

  const gates = gateRanges(masked, source);
  const inGate = (at: number) =>
    gates.some(([from, to]) => at >= from && at < to);

  /** The services of a script address that all need consent; null when none, `ambiguous` (with all owners) when only some. */
  const judge = (
    url: string,
  ): { ids: string[] } | { ambiguous: string[] } | null => {
    const owners = findOwners(rules, "script", url);
    if (!owners) return null;
    const ids = owners.serviceIds.filter((id) => needsConsent.has(id));
    if (ids.length === 0) return null;
    return ids.length === owners.serviceIds.length
      ? { ids }
      : { ambiguous: owners.serviceIds };
  };

  const targets: Target[] = [];
  /** Left tags, with where they start in `source` (the line is worked out at the end). */
  const pending: { at: number; leftover: Omit<TagLeftover, "line"> }[] = [];
  const left = (
    found: Found,
    element: Target["element"],
    url: string,
    ids: string[],
    reason: TagLeftover["reason"],
    detail: string,
  ) =>
    pending.push({
      at: found.start,
      leftover: { file, element, url, reason, services: ids, detail },
    });

  // <Script src="…">: wrapped when it can be held by a gate, listed (with the
  // advice) when not. This pass is the only one that lists a <Script> of an
  // app router project; `init` tells convert.ts to leave them to it.
  for (const name of unimported ? ["Script"] : names.script) {
    for (const found of elementsNamed(masked, source, name)) {
      const src = attribute(found, "src");
      if (!src || inGate(found.start)) continue;
      const address = addressOf(src);
      if ("prefix" in address) {
        // Built at render time: it cannot be matched, but its start may name a host.
        if (couldMatch(consentRules, address.prefix)) {
          left(
            found,
            "Script",
            address.prefix,
            [],
            "dynamic-url",
            'The address is built when the page is rendered, so init cannot tell which service it belongs to. Render the <Script> through a <ConsentGate service="<service id>">: next/script writes a preload for it that the browser fetches before consent.',
          );
        }
        continue;
      }
      const verdict = judge(address.url);
      if (verdict === null) continue;
      if ("ambiguous" in verdict) {
        left(
          found,
          "Script",
          address.url,
          verdict.ambiguous,
          "ambiguous",
          `The address belongs to services of which not all need consent (${verdict.ambiguous.join(", ")}). Decide by hand which holds it back, then render the <Script> through a ConsentGate.`,
        );
        continue;
      }
      const gateAdvice = `<ConsentGate service="${verdict.ids.join(" ")}">`;
      const strategy = attribute(found, "strategy");
      const mode = strategy
        ? strategy.literal === null
          ? null
          : strategy.literal.trim()
        : "afterInteractive";
      if (unimported) {
        left(
          found,
          "Script",
          address.url,
          verdict.ids,
          "component",
          `This <Script> is not imported from next/script in this file. If it is next/script's, React writes a preload for its file into <head>, which the browser fetches before consent: render it through ${gateAdvice}.`,
        );
      } else if (mode === "beforeInteractive" || mode === "worker") {
        left(
          found,
          "Script",
          address.url,
          verdict.ids,
          "component",
          `strategy="${mode}" puts the script into the HTML the server sends (${mode === "worker" ? "an experimental setup that the app router does not support" : "a preload and an inline push that Next reads once at startup"}), so a ConsentGate cannot hold it: rendered after consent it would never run. Use the default strategy (afterInteractive) inside ${gateAdvice}, or remove the tag.`,
        );
      } else if (
        mode === null ||
        !["", "afterInteractive", "lazyOnload"].includes(mode)
      ) {
        left(
          found,
          "Script",
          address.url,
          verdict.ids,
          "component",
          `The strategy is ${mode === null ? "an expression" : `"${mode}"`}, so init cannot tell whether a gate can hold the script. With afterInteractive or lazyOnload, render it through ${gateAdvice}.`,
        );
      } else if (attribute(found, "key")) {
        left(
          found,
          "Script",
          address.url,
          verdict.ids,
          "component",
          `The <Script> has a key prop, which would have to move to the gate. Render it through ${gateAdvice} yourself.`,
        );
      } else {
        // afterInteractive (the default) and lazyOnload: the gate renders the
        // component after consent, and next/script loads it from there.
        targets.push({
          found,
          element: "Script",
          url: address.url,
          ids: verdict.ids,
        });
      }
    }
  }

  // @next/third-parties: the file the component loads is known by its base address.
  for (const [element, locals] of [
    ["GoogleTagManager", names.gtm],
    ["GoogleAnalytics", names.ga],
  ] as const) {
    const props = GATE_PROPS[element];
    for (const name of locals) {
      for (const found of elementsNamed(masked, source, name)) {
        if (inGate(found.start)) continue;
        const idLiteral = attribute(found, props.id)?.literal;
        let url = `${props.base}${idLiteral ?? "ID"}`;
        const custom = props.url ? attribute(found, props.url) : undefined;
        let expression = false;
        if (custom) {
          if (custom.literal === null) expression = true;
          else url = custom.literal;
        }
        const verdict = judge(url);
        if (verdict === null) continue;
        if ("ambiguous" in verdict) {
          left(
            found,
            element,
            url,
            verdict.ambiguous,
            "ambiguous",
            `The address belongs to services of which not all need consent. Decide by hand which holds it back, then render <${element}> through a ConsentGate.`,
          );
          continue;
        }
        if (expression || attribute(found, "key")) {
          left(
            found,
            element,
            url,
            verdict.ids,
            "component",
            `<${element}> writes a preload for its file into <head>, which the browser fetches before consent. Render it through <ConsentGate service="${verdict.ids.join(" ")}">; ${expression ? `its ${props.url} is an expression, so init cannot tell which file it loads` : "it has a key prop, which would have to move to the gate"}.`,
          );
          continue;
        }
        targets.push({ found, element, url, ids: verdict.ids });
      }
    }
  }
  const ascending = [...targets].sort((a, b) => a.found.start - b.found.start);
  // Lines are those of the file as written: later edits move earlier text.
  const growth = new Map<Target, number>();
  let content = source;
  for (const target of [...ascending].reverse()) {
    const length = content.length;
    content = wrap(content, target);
    growth.set(target, content.length - length);
  }
  let importAt = Number.POSITIVE_INFINITY;
  let importGrowth = 0;
  if (ascending.length > 0 && !/\bConsentGate\b[^;\n]*\bfrom\b/.test(masked)) {
    const added = withImport(content, gateImport);
    importAt = added.at;
    importGrowth = added.content.length - content.length;
    content = added.content;
  }
  const finalLine = (at: number) => {
    let offset = at;
    for (const target of ascending) {
      if (target.found.start < at) offset += growth.get(target) ?? 0;
    }
    if (importAt <= offset) offset += importGrowth;
    return lineOf(content, offset);
  };
  return {
    content,
    converted: ascending.map((target) => ({
      file,
      line: finalLine(target.found.start),
      element: target.element,
      url: target.url,
      services: target.ids,
    })),
    notConverted: pending.map(({ at, leftover }) => ({
      ...leftover,
      line: finalLine(at),
    })),
  };
}

// --- the project ---------------------------------------------------------------

interface GeneratedFile {
  /** Path relative to the project root, with `/`. */
  path: string;
  content: string;
}

export interface NextGatePlan {
  /** Files that carry a wrapped tag, with their new text. */
  edits: FileConversion[];
  /** The gate and the hook, when the project has none. */
  generated: GeneratedFile[];
  /** Tags the plan wraps. */
  converted: TagConversion[];
  /** Tags of the components it could not wrap. */
  notConverted: TagLeftover[];
}

const EMPTY: NextGatePlan = {
  edits: [],
  generated: [],
  converted: [],
  notConverted: [],
};

const CODE = new Set([".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const isCandidate = (name: string) =>
  CODE.has(extname(name).toLowerCase()) && !name.endsWith(".d.ts");

const withoutExtension = (path: string) => path.replace(/\.[cm]?[jt]sx?$/, "");

/** The import path from the file at `from` to the module at `to` (both project paths, `to` without extension). */
function relativeImport(from: string, to: string): string {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith(".") ? path : `./${path}`;
}

/**
 * The text between the parenthesis that opens at `from` (or the first one in
 * the next 200 characters) and its closing one, or the next 300 characters.
 */
function parameterText(text: string, from: number): string {
  const open = text.slice(from, from + 200).indexOf("(");
  if (open === -1) return text.slice(from, from + 300);
  let depth = 0;
  for (let index = from + open; index < text.length; index++) {
    if (text[index] === "(") depth++;
    else if (text[index] === ")" && --depth === 0) {
      return text.slice(from + open, index);
    }
  }
  return text.slice(from + open, from + open + 300);
}

/** A `ConsentGate` export that takes a `service` prop: what the examples of the guide need. */
function exportsGate(text: string): boolean {
  const masked = maskAllComments(text);
  const declared = /export\s+(?:function|const)\s+ConsentGate\b/.exec(masked);
  if (!declared) return false;
  return /\bservice\b/.test(
    parameterText(masked, declared.index + declared[0].length),
  );
}

/** A `useConsent` export that reads the runtime's API: the guide's hook. */
function exportsHook(text: string): boolean {
  const masked = maskAllComments(text);
  return (
    /export\s+(?:function|const)\s+useConsent\b/.test(masked) &&
    /\bokconsent\b/.test(masked)
  );
}

/**
 * Whether `<base>` is taken: a file with a code extension, or a directory
 * module (`<base>/index.*`), which an import of `<base>` would resolve to.
 */
async function occupied(root: string, base: string): Promise<boolean> {
  for (const stem of [base, `${base}/index`]) {
    for (const extension of EXTENSIONS) {
      try {
        if ((await stat(join(root, `${stem}${extension}`))).isFile()) {
          return true;
        }
      } catch {
        // Not there.
      }
    }
  }
  return false;
}

/** The first of the stems whose file does not exist in `dir`. */
async function freeBase(
  root: string,
  dir: string,
  names: readonly string[],
): Promise<string> {
  for (const name of names) {
    const base = `${dir}/${name}`;
    if (!(await occupied(root, base))) return base;
  }
  throw new Error(`No free file name for ${names[0]} in ${dir}`);
}

async function readCandidate(root: string, path: string) {
  try {
    const full = join(root, path);
    if ((await stat(full)).size > MAX_FILE_BYTES) return null;
    return await readFile(full, "utf8");
  } catch {
    return null;
  }
}

/**
 * Works out the gate for a Next.js App Router project: the files to generate
 * and the tags to wrap. Nothing is written. The Pages Router needs none (Next
 * writes no preload for what its pages load), and a project without a service
 * that needs consent has nothing to hold.
 */
export async function planNextGate(
  root: string,
  detection: Detection,
  services: readonly TagService[],
): Promise<NextGatePlan> {
  if (detection.framework !== "next-app") return EMPTY;
  if (!services.some((service) => service.requiresConsent)) return EMPTY;
  const layout = detection.targets.find((target) =>
    /(?:^|\/)layout\.[jt]sx?$/.test(target.file),
  );
  if (!layout) return EMPTY;
  const appDir = posix.dirname(layout.file);
  const typescript = /\.tsx?$/.test(layout.file);

  const paths = await walk(root, "", isCandidate);
  const sources = new Map<string, string>();
  for (const path of paths) {
    const text = await readCandidate(root, path);
    if (text !== null) sources.set(path, text);
  }

  // What the project already has that is ours: a gate that takes `service`,
  // a hook of the runtime's API. Anything else of the same name is the
  // project's own and stays untouched: the files `init` writes get a free name.
  // Only code that ships: a Jest mock, a story or a test double that renders
  // its children would let the trackers through, so those files are not looked
  // at, and what lives in the app directory is preferred.
  const shipped = [...sources]
    .filter(([path]) => !skipReason(path))
    .sort(
      ([a], [b]) =>
        Number(!a.startsWith(`${appDir}/`)) -
        Number(!b.startsWith(`${appDir}/`)),
    );
  // A gate that carries the marker `init` writes (what `verify` reads) is
  // preferred, so another gate that happens to live elsewhere is not imported.
  const gates = shipped.filter(([, text]) => exportsGate(text));
  const ownGate = (gates.find(([, text]) =>
    text.includes("__okconsentAwaited"),
  ) ?? gates[0])?.[0];
  const ownHook = shipped.find(([, text]) => exportsHook(text))?.[0];
  const gateBase = ownGate
    ? withoutExtension(ownGate)
    : await freeBase(root, appDir, GATE_STEMS);
  const hookBase = ownHook
    ? withoutExtension(ownHook)
    : await freeBase(root, appDir, HOOK_STEMS);

  const edits: FileConversion[] = [];
  const converted: TagConversion[] = [];
  const notConverted: TagLeftover[] = [];
  for (const [path, text] of sources) {
    if (isPagesRouterFile(path) || path === ownGate || skipReason(path)) {
      continue;
    }
    if (!/next\/script|@next\/third-parties|<Script[\s/>]/.test(text)) continue;
    const result = gateSource(
      text,
      path,
      services,
      relativeImport(path, gateBase),
    );
    converted.push(...result.converted);
    notConverted.push(...result.notConverted);
    if (result.converted.length > 0 || result.notConverted.length > 0) {
      edits.push({ path, ...result });
    }
  }
  if (converted.length === 0 && notConverted.length === 0) return EMPTY;

  const generated: GeneratedFile[] = [];
  if (!ownGate) {
    generated.push({
      path: `${gateBase}.${typescript ? "tsx" : "js"}`,
      content: gateSourceText(typescript, relativeImport(gateBase, hookBase)),
    });
  }
  if (!ownHook) {
    generated.push({
      path: `${hookBase}.${typescript ? "ts" : "js"}`,
      content: hookSourceText(typescript),
    });
  }
  return { edits, generated, converted, notConverted };
}

/**
 * Writes the wrapped files and the generated ones. A generated file is
 * created exclusively: one that appeared since the plan was made is not
 * overwritten.
 */
export async function writeNextGate(
  root: string,
  plan: NextGatePlan,
): Promise<void> {
  for (const edit of plan.edits) {
    if (edit.converted.length === 0) continue;
    await writeFile(join(root, edit.path), edit.content, "utf8");
  }
  for (const file of plan.generated) {
    await mkdir(dirname(join(root, file.path)), { recursive: true });
    try {
      await writeFile(join(root, file.path), file.content, {
        encoding: "utf8",
        flag: "wx",
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
