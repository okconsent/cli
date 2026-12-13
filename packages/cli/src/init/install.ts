import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CliError } from "../runtime";
import type { Detection, EditKind, Target } from "./frameworks";
import {
  insertAfterTag,
  insertInHead,
  insertInJsxHead,
  scriptTag,
} from "./head";

type FileAction = "edited" | "created" | "unchanged";

export interface FileResult {
  path: string;
  action: FileAction;
}

/** Nuxt takes head tags from `app.head` in its configuration. */
function insertInNuxtConfig(source: string, url: string): string | null {
  const start = /(?:defineNuxtConfig\(|export default)\s*\{/.exec(source);
  // An existing `app` key needs a human: merging into it could break the file.
  if (!start || /\bapp\s*:/.test(source)) return null;
  const end = start.index + start[0].length;
  return insertAfterTag(source, start.index, end, ({ unit }) => [
    "app: {",
    `${unit}head: {`,
    `${unit}${unit}script: [{ src: "${url}", tagPriority: "critical" }],`,
    `${unit}},`,
    "},",
  ]);
}

function edit(kind: EditKind, source: string, url: string): string | null {
  switch (kind) {
    case "html":
      return insertInHead(source, scriptTag(url, "html"));
    case "astro":
      return insertInHead(source, scriptTag(url, "astro"));
    case "jsx":
      return insertInJsxHead(source, scriptTag(url, "jsx"));
    case "nuxt-config":
      return insertInNuxtConfig(source, url);
  }
}

async function plan(
  root: string,
  target: Target,
  url: string,
  marker: string,
): Promise<{ path: string; action: FileAction; content: string }> {
  let source: string;
  try {
    source = await readFile(join(root, target.file), "utf8");
  } catch {
    if (!target.create) {
      throw new CliError("cannot_read", `Cannot read ${target.file}.`);
    }
    return {
      path: target.file,
      action: "created",
      content: target.create(url),
    };
  }
  // The script of this site is already there, in whatever form: nothing to do.
  if (source.includes(marker)) {
    return { path: target.file, action: "unchanged", content: source };
  }
  const content = edit(target.edit, source, url);
  if (content === null) {
    throw new CliError(
      "cannot_edit",
      `Cannot place the script in ${target.file}. Add this as the first element of <head> yourself: ${scriptTag(url, "html")}`,
      { file: target.file, snippet: scriptTag(url, "html") },
    );
  }
  return { path: target.file, action: "edited", content };
}

/**
 * Puts the site script first in `<head>` of every target. All edits are worked
 * out before the first file is written, so a failure leaves nothing half done.
 * A file that already carries the script of this site is left alone, which
 * makes a second run change nothing.
 */
export async function installScript(
  root: string,
  detection: Detection,
  siteId: string,
  url: string,
): Promise<FileResult[]> {
  const marker = `/s/${siteId}.js`;
  const planned = [];
  for (const target of detection.targets) {
    planned.push(await plan(root, target, url, marker));
  }
  for (const file of planned) {
    if (file.action === "unchanged") continue;
    await mkdir(dirname(join(root, file.path)), { recursive: true });
    await writeFile(join(root, file.path), file.content, "utf8");
  }
  return planned.map(({ path, action }) => ({ path, action }));
}
