/**
 * Copies of another cookie banner's own files that the site hosts itself (a
 * self-hosted library): found by their path, or as the local file of an
 * element this run removes. A copy goes only when no other place of the
 * project refers to it by its file name; otherwise it stays and every place
 * is named for a person.
 */
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, posix, resolve, sep } from "node:path";
import {
  consentToolName,
  consentToolSignals,
} from "@okconsent/schema/consent-tools";
import { walk } from "./frameworks";
import {
  copyReferenceAction,
  keptCopyAction,
  ownModuleAction,
  removeCopyAction,
} from "./inline-actions";
import type { ToolEditFor } from "./inline-scripts";
import { firstPerLine } from "./name-uses";
import { excerpt, lineOf } from "./source-text";

/** Folders a package manager or a build fills: what is there is not the site's copy. */
const NOT_COPIES = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "cache",
  "tmp",
]);
/** Where a site's files are served from: its root, `public/` and `static/`. */
const SERVED = ["", "public", "static"];

/**
 * The project files (relative, with `/`) that the address of an element in
 * `template` can be: a root-relative address in the root, `public/` and
 * `static/`; a relative one next to the template first. None for another
 * host, a scheme, a template's tag, a path out of the project, or a folder a
 * package manager or a build fills.
 */
export function localTargets(template: string, url: string): string[] {
  const address = url.trim().split(/[?#]/)[0] ?? "";
  if (
    address === "" ||
    address.startsWith("//") ||
    /^[a-z][a-z\d+.-]*:/i.test(address) ||
    /[{}<>]/.test(address)
  ) {
    return [];
  }
  let path: string;
  try {
    path = decodeURI(address);
  } catch {
    return [];
  }
  const candidates = path.startsWith("/")
    ? SERVED.map((base) => posix.join(base, path.slice(1)))
    : [
        posix.join(posix.dirname(template), path),
        ...SERVED.map((base) => posix.join(base, path)),
      ];
  return [
    ...new Set(
      candidates.filter(
        (candidate) =>
          candidate !== ".." &&
          !candidate.startsWith("../") &&
          !candidate.startsWith("/") &&
          !candidate.split("/").some((part) => NOT_COPIES.has(part)),
      ),
    ),
  ];
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where `text` names the file `name`, outside the ranges this run removes,
 * the first offset on each line: its name as written anywhere, and its name
 * without the extension as the last path segment of a string, as a module
 * specifier names it (`"./klaro"`, `'../lib/klaro.min'`, `"@/lib/klaro"`).
 */
export function referencesIn(
  text: string,
  name: string,
  removed: readonly { start: number; end: number }[],
): number[] {
  if (name === "") return [];
  const base = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : "";
  const patterns = [
    new RegExp(literal(name), "g"),
    ...(base === ""
      ? []
      : [
          new RegExp(
            `(?<=[/"'\`])${literal(base)}(?=(?:[?#][^"'\`]*)?["'\`])`,
            "g",
          ),
        ]),
  ];
  const offsets = [
    ...new Set(
      patterns.flatMap((pattern) =>
        [...text.matchAll(pattern)].map((match) => match.index),
      ),
    ),
  ]
    .filter(
      (at) => !removed.some((range) => at >= range.start && at < range.end),
    )
    .sort((a, b) => a - b);
  return firstPerLine(text, offsets);
}

/**
 * Where `text` uses the package `name` by its path, the first offset on each
 * line: `node_modules/<name>/…` (a build's configuration, `angular.json`'s
 * styles) and a string that starts with `<name>/` or `~<name>/` (Sass's
 * `@use`, Less's `@import`).
 */
export function packageMentions(text: string, name: string): number[] {
  const pkg = literal(name);
  const pattern = new RegExp(
    String.raw`(?<![\w$@.-])node_modules\/${pkg}(?=[\/"'\`])|(?<=["'\`]~?)${pkg}\/`,
    "g",
  );
  return firstPerLine(
    text,
    [...text.matchAll(pattern)].map((match) => match.index),
  );
}

/** Lockfiles name every dependency; they follow the manifest. */
export const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "composer.lock",
]);

/** A relative or aliased path, as a module specifier starts. */
const SITE_PATH = String.raw`["'](?:\.{1,2}\/|\/|[@~]\/)`;

/**
 * At the start of a statement: an `export`, an `import` of a relative or
 * aliased path, `module.exports` or `exports.x =` (CommonJS); anywhere: a
 * `require` of a relative or aliased path. A library's own UMD wrapper
 * (`…?module.exports=t():…`) is not at a statement's start.
 */
const MODULE_SYNTAX = new RegExp(
  String.raw`(?:^|[;{}\n])[ \t]*(?:export\b|import\s*(?:[\w$*{}\s,]+from\s*)?${SITE_PATH}|module\.exports\b|exports\.[\w$]+\s*=)|\brequire\s*\(\s*${SITE_PATH}`,
);

/**
 * Whether a file named like a banner's own file is the site's own module: it
 * exports, or imports or requires the site's code by a relative or aliased
 * path. Such a file is never deleted as a copy.
 */
export const isOwnerModule = (text: string) => MODULE_SYNTAX.test(text);

/** A range of a file that an automatic edit of `tool` removes. */
export interface RemovedRange {
  tool: string;
  start: number;
  end: number;
}

/** A `<script src>` or `<link href>` element this run would remove. */
interface Load {
  file: string;
  url: string;
  tool: string;
}

/** An element that loads `module`, one of the site's own modules. */
export interface KeptLoad extends Load {
  module: string;
}

interface CopiesInput {
  root: string;
  /** The script and style files the scan walked that are named like a banner's own file. */
  walked: readonly string[];
  /** Of those, the site's own modules (`isOwnerModule`), which the scan reads as its code. */
  modules: readonly string[];
  /** The `<script src>` and `<link href>` elements this run removes. */
  loads: readonly Load[];
  /** What this run removes automatically, by file. */
  removed: ReadonlyMap<string, readonly RemovedRange[]>;
  /** The project's small text files (`textFiles`), read once when needed. */
  texts: () => Promise<readonly { file: string; text: string }[]>;
  /** Folders whose files are no copy of the site's (WordPress plugins). */
  skip: (path: string) => boolean;
}

async function isFile(path: string) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether `relative` is in the project as written: inside it, and with no
 * symbolic link anywhere on the way, so a write or a delete there changes
 * nothing outside the project or in a folder the scan leaves alone.
 */
export async function isProjectPath(
  root: string,
  relative: string,
): Promise<boolean> {
  try {
    const base = await realpath(root);
    const expected = resolve(base, relative);
    if (!expected.startsWith(base + sep)) return false;
    // A path that is gone is judged by its folder: whether the file changed
    // is the digest's question.
    const real = await realpath(expected).catch(async (error: unknown) =>
      (error as { code?: string }).code === "ENOENT"
        ? join(await realpath(dirname(expected)), basename(expected))
        : Promise.reject(error),
    );
    return real === expected;
  } catch {
    return false;
  }
}

/** The project's small text files, for references: no binary file. */
export async function textFiles(root: string, maxBytes: number) {
  const texts: { file: string; text: string }[] = [];
  for (const file of await walk(root, "", () => true)) {
    try {
      if ((await stat(join(root, file))).size > maxBytes) continue;
      const text = await readFile(join(root, file), "utf8");
      if (!text.includes("\0")) texts.push({ file, text });
    } catch {
      // Unreadable: it refers to nothing we can see.
    }
  }
  return texts;
}

/** The SHA-256 of a file's bytes, to see that it did not change. */
export async function digestOf(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

/** A place of the project that names a copy, by the copy's file name. */
interface Place {
  file: string;
  text: string;
  at: number;
}

/**
 * The edits for one file named like a banner's own file (pure): the site's
 * own module stays (`manual`); a copy that no place names goes
 * (`remove-file`, with the SHA-256 it had and the automatic edits it goes
 * with); a copy that places name stays, with a `manual` edit for it and one at
 * each place.
 */
export function copyEdits({
  copy,
  tools,
  ownerModule,
  places,
  digest,
  requires,
}: {
  copy: string;
  tools: readonly { tool: string; pattern: string }[];
  ownerModule: boolean;
  places: readonly Place[];
  digest: string;
  requires: readonly { tool: string; file: string }[];
}): ToolEditFor[] {
  const fileName = basename(copy);
  return tools.flatMap(({ tool, pattern }): ToolEditFor[] => {
    const name = consentToolName(tool);
    const manual = (action: string): ToolEditFor => ({
      tool,
      edit: {
        kind: "manual",
        file: copy,
        automatic: false,
        action,
        matched: pattern,
      },
    });
    if (ownerModule) return [manual(ownModuleAction(name))];
    if (places.length === 0) {
      return [
        {
          tool,
          edit: {
            kind: "remove-file",
            file: copy,
            automatic: true,
            action: removeCopyAction(name),
            matched: pattern,
            copy: { digest, requires: [...requires] },
          },
        },
      ];
    }
    return [
      manual(
        keptCopyAction(
          name,
          fileName,
          places.map(({ file, text, at }) => `${file}:${lineOf(text, at)}`),
        ),
      ),
      ...places.map(({ file, text, at }): ToolEditFor => {
        const line = lineOf(text, at);
        const lineStart = text.lastIndexOf("\n", at - 1) + 1;
        const lineEnd = text.indexOf("\n", at);
        return {
          tool,
          edit: {
            kind: "manual",
            file,
            line,
            lines: { start: line, end: line },
            automatic: false,
            action: copyReferenceAction(`Line ${line}`, {
              name,
              fileName,
              copy,
            }),
            matched: fileName,
            excerpt: excerpt(
              text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd),
            ),
          },
        };
      }),
    ];
  });
}

/**
 * The edits for the files named like the banners' own files: the walked ones
 * (`walked`, copies; `modules`, the site's own modules among them) and the
 * local files of the elements this run removes. Reads the files; `copyEdits`
 * decides. `kept`: the elements that load one of the site's own modules, with
 * that module's path: they stay, as the module does.
 */
export async function planCopies({
  root,
  walked,
  modules,
  loads,
  removed,
  texts: projectTexts,
  skip,
}: CopiesInput): Promise<{ edits: ToolEditFor[]; kept: KeptLoad[] }> {
  const copies = new Map<string, { tool: string; pattern: string }[]>();
  const loadsOf = new Map<string, Load[]>();
  const add = (file: string, tool: string, pattern: string) => {
    const found = copies.get(file) ?? [];
    if (!found.some((copy) => copy.tool === tool))
      found.push({ tool, pattern });
    copies.set(file, found);
  };
  for (const file of [...walked, ...modules]) {
    for (const signal of consentToolSignals("url", `/${file}`)) {
      add(file, signal.tool, signal.pattern);
    }
  }
  for (const load of loads) {
    for (const candidate of localTargets(load.file, load.url)) {
      if (
        skip(candidate) ||
        !(await isFile(join(root, candidate))) ||
        !(await isProjectPath(root, candidate))
      ) {
        continue;
      }
      for (const signal of consentToolSignals("url", `/${candidate}`)) {
        if (signal.tool !== load.tool) continue;
        add(candidate, signal.tool, signal.pattern);
        loadsOf.set(candidate, [...(loadsOf.get(candidate) ?? []), load]);
      }
    }
  }
  if (copies.size === 0) return { edits: [], kept: [] };

  const texts = await projectTexts();
  const edits: ToolEditFor[] = [];
  const kept: KeptLoad[] = [];
  for (const [copy, tools] of [...copies].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const fileName = basename(copy);
    const places: Place[] = [];
    const requires = new Map<string, { tool: string; file: string }>();
    for (const { file, text } of texts) {
      if (file === copy) continue;
      const ranges = removed.get(file) ?? [];
      places.push(
        ...referencesIn(text, fileName, ranges).map((at) => ({
          file,
          text,
          at,
        })),
      );
      // The removed edits that take a reference away: the copy may go only with them.
      for (const at of referencesIn(text, fileName, [])) {
        const range = ranges.find((r) => at >= r.start && at < r.end);
        if (range) {
          requires.set(`${range.tool}\0${file}`, { tool: range.tool, file });
        }
      }
    }
    const content = await readFile(join(root, copy), "utf8").catch(() => "");
    const ownerModule = modules.includes(copy) || isOwnerModule(content);
    if (ownerModule) {
      kept.push(
        ...(loadsOf.get(copy) ?? []).map((load) => ({ ...load, module: copy })),
      );
    }
    edits.push(
      ...copyEdits({
        copy,
        tools,
        ownerModule,
        places,
        digest: await digestOf(join(root, copy)),
        requires: [...requires.values()],
      }),
    );
  }
  return { edits, kept };
}
