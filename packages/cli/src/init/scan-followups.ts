import { basename, extname } from "node:path";
import {
  type ConsentToolSignature,
  consentToolName,
} from "@okconsent/schema/consent-tools";
import {
  controlEdits,
  controlMentionEdits,
  markdownLinkEdits,
  markerEdits,
  shortcodeEdits,
} from "./control-edits";
import { controlsIn } from "./controls";
import { COMPONENTS, isManifest, MARKDOWN, TEMPLATES } from "./file-kinds";
import { keptDependencyAction, moduleLoaderAction } from "./inline-actions";
import { importOffsets } from "./inline-code";
import type { InlineCode, ToolEditFor } from "./inline-scripts";
import { markdownWithoutCode } from "./markdown";
import { type KeptLoad, LOCKFILES, packageMentions } from "./own-files";
import { lineOf } from "./source-text";
import type { Collector } from "./tools";

/**
 * The site's controls wired to the tools being removed (`tools`): start tags
 * in pages, components' markup and JSX, WordPress shortcodes in templates, and
 * triggers in the site's code.
 */
export function scanControls(
  collector: Collector,
  sources: readonly { file: string; source: string }[],
  inline: readonly InlineCode[],
  tools: readonly ConsentToolSignature[],
) {
  if (tools.length === 0) return;
  const add = (edits: ToolEditFor[]) => {
    for (const { tool, edit } of edits) collector.add(tool, edit);
  };
  const removed = collector.removedRanges();
  /** In a JSX file, a trigger on a start tag is the tag's, not the code's. */
  const tagsOf = new Map<string, { start: number; end: number }[]>();
  for (const { file, source } of sources) {
    const extension = extname(file).toLowerCase();
    if (MARKDOWN.has(extension)) {
      // A Markdown page's HTML is named for a person, never edited.
      const page = markdownWithoutCode(source, { mdx: extension === ".mdx" });
      add(markerEdits(file, page, tools));
      add(controlEdits(file, page, "page", tools, false));
      add(markdownLinkEdits(file, page, tools));
      continue;
    }
    // Scripts and embeds the tool's markup holds back, in pages and components.
    if (TEMPLATES.has(extension) || COMPONENTS.has(extension)) {
      add(markerEdits(file, source, tools));
    }
    if (TEMPLATES.has(extension)) {
      add(controlEdits(file, source, "page", tools));
      add(shortcodeEdits(file, source, tools));
    } else if (extension === ".jsx" || extension === ".tsx") {
      add(controlEdits(file, source, "jsx", tools));
      tagsOf.set(file, controlsIn(source, "jsx", tools));
    }
  }
  for (const unit of inline) {
    if (unit.attribute) continue;
    if (unit.markup) {
      add(controlEdits(unit.file, unit.text, "markup", tools));
      continue;
    }
    const tags = tagsOf.get(unit.file) ?? [];
    add(
      controlMentionEdits(
        unit.file,
        unit.source,
        unit.start,
        unit.text,
        tools,
        [...(removed.get(unit.file) ?? []), ...tags],
      ),
    );
  }
}

/**
 * An element that loads one of the site's own modules stays, as the module
 * does: its `remove-element` becomes `manual`, so the module keeps running.
 */
export function keepModuleLoaders(
  collector: Collector,
  kept: readonly KeptLoad[],
) {
  for (const [tool, edits] of collector.byTool) {
    for (const edit of edits) {
      const load = kept.find(
        (candidate) =>
          candidate.tool === tool &&
          candidate.file === edit.file &&
          candidate.url === edit.matched,
      );
      if (edit.kind !== "remove-element" || !load) continue;
      Object.assign(edit, {
        kind: "manual",
        automatic: false,
        action: moduleLoaderAction(load.module, consentToolName(tool)),
      });
    }
  }
}

/**
 * A dependency goes only when no code that stays imports it: an import or
 * require of the package or its subpaths outside what this run's automatic
 * edits remove makes its edit `manual`, naming those places.
 */
export async function keepImportedDependencies(
  collector: Collector,
  sources: readonly { file: string; source: string }[],
  texts: () => Promise<readonly { file: string; text: string }[]>,
) {
  const removed = collector.removedRanges();
  const kept = (file: string, at: number) =>
    !(removed.get(file) ?? []).some(
      (range) => at >= range.start && at < range.end,
    );
  for (const edits of collector.byTool.values()) {
    for (const edit of edits) {
      const { dependency } = edit;
      if (edit.kind !== "remove-dependency" || !dependency) continue;
      // Imports in the code the CLI reads, and the package's path in any
      // other text file (Sass, a build's configuration), not the manifests
      // and lockfiles themselves.
      const uses = [
        ...sources.map(({ file, source }) => ({
          file,
          text: source,
          offsets: importOffsets(source, dependency.name),
        })),
        ...(await texts()).map(({ file, text }) => ({
          file,
          text,
          offsets: packageMentions(text, dependency.name),
        })),
      ];
      const places = [
        ...new Set(
          uses.flatMap(({ file, text, offsets }) =>
            isManifest(basename(file)) || LOCKFILES.has(basename(file))
              ? []
              : offsets
                  .filter((at) => kept(file, at))
                  .map((at) => `${file}:${lineOf(text, at)}`),
          ),
        ),
      ].sort();
      if (places.length === 0) continue;
      Object.assign(edit, {
        kind: "manual",
        automatic: false,
        action: keptDependencyAction(
          dependency.name,
          dependency.section,
          places,
        ),
      });
    }
  }
}
