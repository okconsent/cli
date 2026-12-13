import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
  CONSENT_TOOL_PACKAGES,
  CONSENT_TOOLS,
  type ConsentToolSignal,
  type ConsentToolSignature,
  consentToolGuideUrl,
  consentToolSignals,
} from "@okconsent/schema/consent-tools";
import {
  COMPONENTS,
  isManifest,
  MANIFESTS,
  MARKDOWN,
  MAX_FILE_BYTES,
  SCRIPTS,
  TEMPLATES,
} from "./file-kinds";
import { walk } from "./frameworks";
import { linkedPluginAction } from "./inline-actions";
import { importedPackages } from "./inline-code";
import {
  type InlineCode,
  inlineCodeOf,
  ownCodeOf,
  PLAIN_SCRIPTS,
  planInlineScript,
  planScriptFile,
  tcfCalls,
  toolCalls,
} from "./inline-scripts";
import { markdownCodeOf } from "./markdown";
import {
  isOwnerModule,
  isProjectPath,
  planCopies,
  type RemovedRange,
  textFiles,
} from "./own-files";
import {
  keepImportedDependencies,
  keepModuleLoaders,
  scanControls,
} from "./scan-followups";
import { excerpt, type Lines, lineOf } from "./source-text";
import { findElements } from "./tags";

type ToolEditKind =
  | "remove-element"
  | "remove-code"
  | "remove-dependency"
  | "remove-directory"
  | "remove-file"
  | "switch-control"
  | "manual";

/** One edit that removes (part of) a consent tool from the project. */
interface ToolEdit {
  kind: ToolEditKind;
  /** Path relative to the project root, with `/`; for a directory, the directory. */
  file: string;
  line?: number;
  /** Code inside an inline `<script>` or a script file, or a place: the lines the edit covers. */
  lines?: Lines;
  /** Code inside an inline `<script>` of a page: the lines of that `<script>` element. */
  script?: Lines;
  /** Code in an attribute of the markup (`onclick`, `href="javascript:…"`): its name. */
  attribute?: string;
  /** `remove-tools` applies it after an owner approved; false means by hand. */
  automatic: boolean;
  /** What to do, in words. */
  action: string;
  /** What identified the tool: a URL, snippet, package or plugin folder. */
  matched: string;
  /** The text that goes away, shortened. */
  excerpt?: string;
}

/** A consent tool found in the project, with what to do about it. */
export interface ExistingConsentTool {
  id: string;
  name: string;
  /** Files that load or configure it, relative to the project root. */
  files: string[];
  /** The exact edits that remove it. */
  edits: ToolEdit[];
  /**
   * The tool's section of the removal guide on okconsent.com (with the steps
   * for every platform), in English like the rest of the output.
   */
  guide: string;
  /** How to remove it; shown to the owner or agent. */
  removal: string;
}

/** An edit with what applying it needs. */
export interface PlannedEdit extends ToolEdit {
  /** `remove-element`, `remove-code`: the characters to cut (whole lines where it owns them); `switch-control`: the start tag. */
  range?: { start: number; end: number; text: string };
  /** `switch-control`: the start tag as it opens OKConsent's settings. */
  replacement?: string;
  /**
   * A control's edit: the ranges of the handlers on its tag that hold
   * exactly one documented open call, which the edit takes over; their calls
   * are not reported again.
   */
  handlers?: { start: number; end: number }[];
  /** `remove-dependency`: where it is declared, and the characters of its key. */
  dependency?: {
    section: string;
    name: string;
    key?: { start: number; end: number };
  };
  /**
   * `remove-file`: the SHA-256 of the copy when planned, and the automatic
   * edits (tool, file) that take away the references to it: it goes only
   * with them.
   */
  copy?: { digest: string; requires: { tool: string; file: string }[] };
}

export interface ProjectTool {
  tool: ConsentToolSignature;
  edits: PlannedEdit[];
}

const WORDPRESS_PLUGIN_DIRECTORIES = [
  "wp-content/plugins",
  "public/wp-content/plugins",
  "web/app/plugins",
];

/** Packages that signatures name and `text` imports. */
function importedSignals(text: string): ConsentToolSignal[] {
  const signals: ConsentToolSignal[] = [];
  for (const name of importedPackages(text)) {
    if (CONSENT_TOOL_PACKAGES.includes(name)) {
      signals.push(...consentToolSignals("package", name));
    }
  }
  return signals;
}

/** Signals of the tools whose code `text` holds: snippets and imported packages. */
const codeSignals = (text: string) => [
  ...consentToolSignals("snippet", text),
  ...importedSignals(text),
];

/** Extends a range to whole lines when the element is alone on them. */
function wholeLines(source: string, start: number, end: number) {
  const lineStart = start === 0 ? 0 : source.lastIndexOf("\n", start - 1) + 1;
  if (source.slice(lineStart, start).trim() !== "") return { start, end };
  const rest = /^[ \t]*(?:\r?\n|$)/.exec(source.slice(end));
  if (!rest) return { start, end };
  return { start: lineStart, end: end + rest[0].length };
}

export class Collector {
  readonly byTool = new Map<string, PlannedEdit[]>();
  private readonly seen = new Set<string>();

  add(tool: string, edit: PlannedEdit) {
    const key = `${tool}\0${edit.kind}\0${edit.file}\0${edit.range?.start ?? edit.line ?? ""}\0${edit.matched}\0${edit.excerpt ?? ""}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const edits = this.byTool.get(tool) ?? [];
    edits.push(edit);
    this.byTool.set(tool, edits);
  }

  /** Whether the line-based scan of application code (`scanCode`) already reports this line of `file` for `tool`. */
  scanned(tool: string, file: string, line: number | undefined) {
    return (this.byTool.get(tool) ?? []).some(
      (edit) =>
        edit.kind === "manual" &&
        edit.lines === undefined &&
        edit.file === file &&
        edit.line === line,
    );
  }

  /** Whether a control's edit takes over the handler at `at` in `file`: switched, or named with its control. */
  takesOver(file: string, at: number) {
    return [...this.byTool.values()].some((edits) =>
      edits.some(
        (edit) =>
          edit.file === file &&
          (edit.handlers ?? []).some(
            (range) => at >= range.start && at < range.end,
          ),
      ),
    );
  }

  /** The ranges the automatic edits cut, by file. */
  removedRanges(): Map<string, RemovedRange[]> {
    const ranges = new Map<string, RemovedRange[]>();
    for (const [tool, edits] of this.byTool) {
      for (const { kind, automatic, range, dependency, file } of edits) {
        const removed = range ?? dependency?.key;
        // A switched control stays, with data-okc-open.
        if (!automatic || !removed || kind === "switch-control") continue;
        ranges.set(file, [
          ...(ranges.get(file) ?? []),
          { tool, start: removed.start, end: removed.end },
        ]);
      }
    }
    return ranges;
  }
}

async function readSmallText(path: string): Promise<string | undefined> {
  try {
    if ((await stat(path)).size > MAX_FILE_BYTES) return undefined;
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function scanManifest(
  file: string,
  source: string,
  collector: Collector,
  sections: readonly string[],
) {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(source) as Record<string, unknown>;
  } catch {
    return;
  }
  const composer = basename(file) === "composer.json";
  for (const section of sections) {
    const group = manifest[section];
    if (!group || typeof group !== "object") continue;
    for (const [name, version] of Object.entries(group)) {
      const signals = composer
        ? name.startsWith("wpackagist-plugin/")
          ? consentToolSignals(
              "wordpress-plugin",
              name.slice("wpackagist-plugin/".length),
            )
          : []
        : consentToolSignals("package", name);
      const at = source.indexOf(`"${name}"`);
      for (const signal of signals) {
        collector.add(signal.tool, {
          kind: "remove-dependency",
          file,
          ...(at >= 0 ? { line: lineOf(source, at) } : {}),
          automatic: true,
          action: `Remove "${name}" from ${section} (then update the lockfile)`,
          matched: name,
          excerpt: `"${name}": ${JSON.stringify(version)}`,
          dependency: {
            section,
            name,
            ...(at >= 0
              ? { key: { start: at, end: at + name.length + 2 } }
              : {}),
          },
        });
      }
    }
  }
}

/** A `<script src>` or `<link href>` element this run removes. */
interface Load {
  file: string;
  url: string;
  tool: string;
}

function scanElements(
  file: string,
  source: string,
  collector: Collector,
  inlineRemovable: boolean,
  inline: InlineCode[],
  loads: Load[],
): Array<{ start: number; end: number }> {
  const covered: Array<{ start: number; end: number }> = [];
  for (const element of findElements(source)) {
    const signals =
      element.url !== undefined
        ? consentToolSignals("url", element.url)
        : inlineRemovable && element.content !== undefined
          ? [...codeSignals(element.content)]
          : [];
    if (signals.length === 0) continue;
    const range = wholeLines(source, element.start, element.end);
    covered.push(range);
    if (element.url === undefined) {
      const planned = planInlineScript(
        file,
        source,
        element,
        [...new Set(signals.map((signal) => signal.tool))],
        inline,
      );
      if (planned) {
        for (const { tool, edit } of planned) collector.add(tool, edit);
        continue;
      }
    }
    const text = source.slice(element.start, element.end);
    const noun =
      element.name === "link"
        ? "<link>"
        : element.url !== undefined
          ? "<script>"
          : "inline <script>";
    for (const signal of signals) {
      if (element.url !== undefined) {
        loads.push({ file, url: element.url, tool: signal.tool });
      }
      collector.add(signal.tool, {
        kind: "remove-element",
        file,
        line: lineOf(source, element.start),
        automatic: true,
        action:
          element.url !== undefined
            ? `Remove the ${noun} element that loads ${element.url}`
            : `Remove the ${noun} element that sets up the tool (it contains "${signal.pattern}")`,
        matched: element.url ?? signal.pattern,
        excerpt: excerpt(text),
        range: { ...range, text: source.slice(range.start, range.end) },
      });
    }
  }
  return covered;
}

/** Application code that uses a tool cannot be cut out safely: report it for a human. */
function scanCode(
  file: string,
  source: string,
  collector: Collector,
  covered: Array<{ start: number; end: number }>,
) {
  let offset = 0;
  source.split("\n").forEach((text, index) => {
    const start = offset;
    offset += text.length + 1;
    if (covered.some((range) => start >= range.start && start < range.end)) {
      return;
    }
    for (const signal of codeSignals(text)) {
      collector.add(signal.tool, {
        kind: "manual",
        file,
        line: index + 1,
        automatic: false,
        action:
          signal.type === "package"
            ? `Remove the import of ${signal.value} and the code that uses it`
            : `Remove the code that sets up or calls the tool (it contains "${signal.pattern}")`,
        matched: signal.pattern,
        excerpt: excerpt(text),
      });
    }
  });
}

async function scanPluginDirectories(root: string, collector: Collector) {
  for (const base of WORDPRESS_PLUGIN_DIRECTORIES) {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(join(root, base), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const folder = `${base}/${entry.name}`;
      for (const signal of consentToolSignals("wordpress-plugin", entry.name)) {
        // A folder behind a symbolic link (the folder itself or `wp-content`)
        // lives elsewhere: the CLI deletes nothing there.
        collector.add(
          signal.tool,
          (await isProjectPath(root, folder))
            ? {
                kind: "remove-directory",
                file: folder,
                automatic: true,
                action: `Delete the plugin folder ${folder} (deactivate the plugin on the live site as well)`,
                matched: entry.name,
              }
            : {
                kind: "manual",
                file: folder,
                automatic: false,
                action: linkedPluginAction(folder),
                matched: entry.name,
              },
        );
      }
    }
  }
}

/**
 * Looks through the project for consent tools: the tags that load them, their
 * set-up code, the copies of their files the site hosts, the dependencies
 * that bring them, and WordPress plugin folders. Reads files only; every edit
 * it plans stays a proposal. `removedBefore` are tools a run already took out
 * (by id): the site's calls into them are still reported.
 */
export async function scanProject(
  root: string,
  removedBefore: readonly string[] = [],
): Promise<ProjectTool[]> {
  const collector = new Collector();
  const files = await walk(
    root,
    "",
    (name) =>
      isManifest(name) ||
      [...TEMPLATES, ...COMPONENTS, ...SCRIPTS, ...MARKDOWN, ".css"].includes(
        extname(name).toLowerCase(),
      ),
    (path) => WORDPRESS_PLUGIN_DIRECTORIES.includes(path),
  );
  // A copy of a tool's own file, such as a self-hosted library: by its path,
  // unless it is the site's own module (it exports or imports the site's code).
  const named = files.filter(
    (file) =>
      [...SCRIPTS, ".css"].includes(extname(file).toLowerCase()) &&
      consentToolSignals("url", `/${file}`).length > 0,
  );

  const sources: { file: string; source: string }[] = [];
  const modules: string[] = [];
  for (const file of files) {
    const source = await readSmallText(join(root, file));
    if (named.includes(file)) {
      if (source === undefined || !isOwnerModule(source)) continue;
      modules.push(file);
    }
    if (source !== undefined) sources.push({ file, source });
  }
  const copies = named.filter((file) => !modules.includes(file));
  // The site's code: every template's inline scripts and event-handler
  // attributes, and its own script files and components. Code in one may use
  // what another declares.
  const inline = sources.flatMap(({ file, source }) => {
    const extension = extname(file).toLowerCase();
    if (TEMPLATES.has(extension)) return inlineCodeOf(file, source);
    // A Markdown page: its handlers and MDX's code, whose calls are named, never cut.
    if (MARKDOWN.has(extension)) return markdownCodeOf(file, source);
    if (SCRIPTS.has(extension) || COMPONENTS.has(extension)) {
      // A module of the site's own is never cut: its lines are reported.
      return ownCodeOf(file, source, !modules.includes(file));
    }
    return [];
  });

  const loads: Load[] = [];
  for (const { file, source } of sources) {
    const name = basename(file);
    const extension = extname(file).toLowerCase();

    if (isManifest(name)) {
      scanManifest(file, source, collector, MANIFESTS[name]);
      continue;
    }
    // A plain JavaScript file is read whole, as an inline script is; a
    // module of the site's own named like a tool's file only line by line.
    if (PLAIN_SCRIPTS.has(extension) && !modules.includes(file)) {
      const signals = codeSignals(source);
      if (signals.length === 0) continue;
      const matched = new Map<string, string>();
      for (const signal of signals) {
        if (!matched.has(signal.tool)) matched.set(signal.tool, signal.pattern);
      }
      for (const { tool, edit } of planScriptFile(
        file,
        source,
        [...matched.keys()],
        matched,
        inline,
      )) {
        collector.add(tool, edit);
      }
      continue;
    }
    const isTemplate = TEMPLATES.has(extension);
    const isComponent = COMPONENTS.has(extension);
    const covered =
      isTemplate || isComponent
        ? scanElements(file, source, collector, isTemplate, inline, loads)
        : [];
    if (isComponent || SCRIPTS.has(extension)) {
      scanCode(file, source, collector, covered);
    }
  }
  await scanPluginDirectories(root, collector);
  let read: Promise<{ file: string; text: string }[]> | undefined;
  const texts = () => {
    read ??= textFiles(root, MAX_FILE_BYTES);
    return read;
  };
  await keepImportedDependencies(collector, sources, texts);
  const { edits: copyEdits, kept } = await planCopies({
    root,
    walked: copies,
    modules,
    loads,
    removed: collector.removedRanges(),
    texts,
    // A plugin's files go with its folder.
    skip: (path) =>
      WORDPRESS_PLUGIN_DIRECTORIES.some((base) => path.startsWith(`${base}/`)),
  });
  for (const { tool, edit } of copyEdits) collector.add(tool, edit);
  keepModuleLoaders(collector, kept);
  // The tools this run removes; then the site's calls into them, reported
  // only. A line of application code already reported for a tool is not
  // reported again.
  const removed = [...new Set([...collector.byTool.keys(), ...removedBefore])];
  scanControls(
    collector,
    sources,
    inline,
    CONSENT_TOOLS.filter((tool) => removed.includes(tool.id)),
  );
  // A handler a control's edit takes over is not reported again as a call;
  // every other handler, on the same line too, is.
  const calling = inline.filter(
    (unit) =>
      !unit.attribute || !collector.takesOver(unit.file, unit.attribute.start),
  );
  for (const { tool, edit } of [
    ...toolCalls(calling, removed),
    ...tcfCalls(calling, removed),
  ]) {
    if (!collector.scanned(tool, edit.file, edit.line)) {
      collector.add(tool, edit);
    }
  }

  return CONSENT_TOOLS.flatMap((tool) => {
    const edits = collector.byTool.get(tool.id);
    if (!edits) return [];
    edits.sort(
      (a, b) =>
        a.file.localeCompare(b.file) ||
        (a.line ?? 0) - (b.line ?? 0) ||
        a.matched.localeCompare(b.matched),
    );
    return [{ tool, edits }];
  });
}

function summary(edits: ToolEdit[]): string {
  const automatic = edits.filter((edit) => edit.automatic).length;
  const manual = edits.length - automatic;
  const parts = [
    automatic > 0
      ? `${automatic} edit${automatic === 1 ? "" : "s"} \`remove-tools\` applies after an owner approved`
      : "",
    manual > 0 ? `${manual} to do by hand` : "",
  ].filter(Boolean);
  return `${parts.join(", ")}.`;
}

/** The edits without what only applying them needs. */
export function describeTools(found: ProjectTool[]): ExistingConsentTool[] {
  return found.map(({ tool, edits }) => {
    const shown = edits.map(
      ({
        range: _range,
        replacement: _replacement,
        handlers: _handlers,
        dependency: _dependency,
        copy: _copy,
        ...edit
      }) => edit,
    );
    return {
      id: tool.id,
      name: tool.name,
      files: [...new Set(shown.map((edit) => edit.file))],
      edits: shown,
      guide: consentToolGuideUrl(tool.id),
      removal: summary(shown),
    };
  });
}

/**
 * The step of `init` that lists existing consent tools (vanilla-cookieconsent,
 * Cookiebot, Usercentrics, ...) with the exact edits that remove them. It only
 * reports; removal is `remove-tools`, after an owner approved.
 */
export async function detectConsentTools(
  root: string,
): Promise<ExistingConsentTool[]> {
  return describeTools(await scanProject(root));
}

/** Text lines for people: each tool, its edits, and the guide. */
export function toolLines(tools: ExistingConsentTool[]): string[] {
  return tools.flatMap((tool) => [
    `  ${tool.name}: ${tool.removal} Guide: ${tool.guide}`,
    ...tool.edits.map((edit) => {
      const place = edit.line ? `${edit.file}:${edit.line}` : edit.file;
      return `    ${edit.automatic ? "-" : "- (by hand)"} ${place}  ${edit.action}`;
    }),
  ]);
}
