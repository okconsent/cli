/**
 * The edits for the site's controls wired to a cookie banner being removed:
 * `switch-control` (automatic) where a start tag can open OKConsent's
 * settings instead, `manual` with the lines for everything else. `controls.ts`
 * decides; this turns its answer into edits with lines and texts.
 */
import {
  type ConsentToolSignature,
  consentToolName,
} from "@okconsent/schema/consent-tools";
import {
  addressKind,
  bareAddressesOf,
  controlMentions,
  controlsIn,
  hrefMatches,
  type MarkupKind,
  markersIn,
  normalCall,
  shortcodesIn,
} from "./controls";
import {
  controlAction,
  controlMentionAction,
  markdownLinkAction,
  markerAction,
  notEditedControlAction,
  shortcodeAction,
  switchControlAction,
} from "./inline-actions";
import type { ToolEditFor } from "./inline-scripts";
import { markdownLinks } from "./markdown";
import { tcfCallsIn, toolCallsIn } from "./name-uses";
import { excerpt, lineOf, linesOf } from "./source-text";

/**
 * The edits for the controls on the start tags of `text` (a file's text, or a
 * component's markup with its scripts blanked). `editable: false` (a Markdown
 * page): a control that could be switched is named for a person instead.
 */
export function controlEdits(
  file: string,
  text: string,
  kind: MarkupKind,
  tools: readonly ConsentToolSignature[],
  editable = true,
): ToolEditFor[] {
  return controlsIn(text, kind, tools).flatMap((tag) => {
    const original = text.slice(tag.start, tag.end);
    const lines = linesOf(text, tag.start, tag.end);
    const common = {
      file,
      line: lines.start,
      lines,
      excerpt: excerpt(original),
    };
    // The handlers this tag's edits take over: their calls are not reported again.
    const handlers = tag.handlers.length > 0 ? { handlers: tag.handlers } : {};
    const switched = new Set<string>();
    return tag.found.flatMap(
      ({
        tool,
        attribute,
        matched,
        does,
        left,
        address,
        element,
        handler,
      }): ToolEditFor[] => {
        const name = consentToolName(tool);
        if (left) {
          return [
            {
              tool,
              edit: {
                kind: "manual" as const,
                ...common,
                attribute,
                automatic: false,
                action: controlAction({
                  name,
                  attribute,
                  matched,
                  does,
                  left,
                  ...(address !== undefined ? { address } : {}),
                  ...(element !== undefined ? { element } : {}),
                  ...(handler ? { handler } : {}),
                }),
                matched,
                ...handlers,
              },
            },
          ];
        }
        // One switch per tool and tag: the replacement is the tag's.
        if (tag.replacement === undefined || switched.has(tool)) return [];
        switched.add(tool);
        const kind = attribute.toLowerCase();
        const how: { handler?: "onclick" | "href" } =
          handler && (kind === "onclick" || kind === "href")
            ? { handler: kind }
            : {};
        if (!editable) {
          return [
            {
              tool,
              edit: {
                kind: "manual" as const,
                ...common,
                attribute,
                automatic: false,
                action: notEditedControlAction({
                  name,
                  attribute,
                  matched,
                  ...how,
                }),
                matched,
                ...handlers,
              },
            },
          ];
        }
        return [
          {
            tool,
            edit: {
              kind: "switch-control" as const,
              ...common,
              attribute,
              automatic: true,
              action: switchControlAction({ name, attribute, matched, ...how }),
              matched,
              range: { start: tag.start, end: tag.end, text: original },
              replacement: tag.replacement,
              ...handlers,
            },
          },
        ];
      },
    );
  });
}

/** An element held back by a banner's markup: `manual`, nothing runs it once the banner is gone. */
export function markerEdits(
  file: string,
  text: string,
  tools: readonly ConsentToolSignature[],
): ToolEditFor[] {
  return markersIn(text, tools).map((marker) => {
    const lines = linesOf(text, marker.start, marker.end);
    return {
      tool: marker.tool,
      edit: {
        kind: "manual",
        file,
        line: lines.start,
        lines,
        attribute: marker.attribute,
        automatic: false,
        action: markerAction({ name: consentToolName(marker.tool), ...marker }),
        matched: marker.marks[0]?.replace(/^class /, "") ?? marker.attribute,
        excerpt: excerpt(text.slice(marker.start, marker.end)),
      },
    };
  });
}

/**
 * A Markdown page's links wired to a banner being removed (`page`: the page
 * with its code blanked): by a documented address, a documented open call in
 * a `javascript:` address, or another call into the banner there. `manual`:
 * Markdown pages are never edited.
 */
export function markdownLinkEdits(
  file: string,
  page: string,
  tools: readonly ConsentToolSignature[],
): ToolEditFor[] {
  const removed = tools.map((tool) => tool.id);
  const bare = bareAddressesOf(tools);
  return markdownLinks(page).flatMap(({ destination, start }) => {
    const line = lineOf(page, start);
    const edit = (
      tool: ConsentToolSignature,
      matched: string,
      does: string,
      how: "address" | "open" | "call",
      leaves?: string,
    ): ToolEditFor => ({
      tool: tool.id,
      edit: {
        kind: "manual",
        file,
        line,
        lines: { start: line, end: line },
        automatic: false,
        action: markdownLinkAction({
          name: consentToolName(tool.id),
          matched,
          does,
          how,
          ...(leaves !== undefined ? { leaves } : {}),
        }),
        matched,
        excerpt: excerpt(lineText(page, start)),
      },
    });
    const script = /^\s*javascript:([\s\S]*)$/i.exec(destination)?.[1];
    if (script === undefined) {
      for (const tool of tools) {
        const control = (tool.controls ?? []).find(
          (candidate) =>
            "href" in candidate && hrefMatches(destination, candidate.href),
        );
        if (control && "href" in control) {
          // The HTML path's decision: a link to another page stays a link.
          const goes = addressKind(destination, bare);
          return [
            edit(
              tool,
              control.href,
              control.does,
              "address",
              goes === "stays" ? undefined : destination,
            ),
          ];
        }
      }
      return [];
    }
    for (const tool of tools) {
      const call = (tool.openCalls ?? []).find(
        (candidate) => normalCall(candidate) === normalCall(script),
      );
      if (call) return [edit(tool, call, "opens", "open")];
    }
    const calls = [
      ...toolCallsIn(script, tools, "code", removed),
      ...tcfCallsIn(script).flatMap(({ name, offset }) => {
        const by = tools.find((tool) =>
          (tool.tcf as readonly string[] | undefined)?.includes(name),
        );
        return by ? [{ tool: by.id, name, offset }] : [];
      }),
    ];
    const [first] = calls;
    const tool =
      first && tools.find((candidate) => candidate.id === first.tool);
    return first && tool ? [edit(tool, first.name, "opens", "call")] : [];
  });
}

/** A banner's WordPress shortcode in a template: `manual`, it prints as text once the plugin is gone. */
export function shortcodeEdits(
  file: string,
  text: string,
  tools: readonly ConsentToolSignature[],
): ToolEditFor[] {
  return shortcodesIn(text, tools).map(({ tool, shortcode, does, offset }) => {
    const line = lineOf(text, offset);
    return {
      tool,
      edit: {
        kind: "manual",
        file,
        line,
        lines: { start: line, end: line },
        automatic: false,
        action: shortcodeAction(consentToolName(tool), shortcode, does),
        matched: `[${shortcode}]`,
        excerpt: excerpt(lineText(text, offset)),
      },
    };
  });
}

/** The site's code that builds a banner's control (`start`: where `text` starts in `source`). */
export function controlMentionEdits(
  file: string,
  source: string,
  start: number,
  text: string,
  tools: readonly ConsentToolSignature[],
  removed: readonly { start: number; end: number }[],
): ToolEditFor[] {
  return controlMentions(text, tools).flatMap(
    ({ tool, matched, does, offset }) => {
      const at = start + offset;
      if (removed.some((range) => at >= range.start && at < range.end)) {
        return [];
      }
      const line = lineOf(source, at);
      return [
        {
          tool,
          edit: {
            kind: "manual" as const,
            file,
            line,
            lines: { start: line, end: line },
            automatic: false,
            action: controlMentionAction(consentToolName(tool), matched, does),
            matched,
            excerpt: excerpt(lineText(source, at)),
          },
        },
      ];
    },
  );
}

const lineText = (text: string, at: number) => {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end === -1 ? text.length : end);
};
