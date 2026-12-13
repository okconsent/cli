import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError } from "../runtime";
import { digestOf, isProjectPath } from "./own-files";
import type { PlannedEdit } from "./tools";

export interface RemovedFile {
  path: string;
  action: "edited" | "deleted";
}

/** Cuts the edits' ranges out of `source`, or puts a `switch-control`'s replacement in. */
function cutElements(file: string, source: string, edits: PlannedEdit[]) {
  const ranges = new Map<
    string,
    NonNullable<PlannedEdit["range"]> & { replacement: string }
  >();
  for (const { range, replacement } of edits) {
    if (range) {
      ranges.set(`${range.start}-${range.end}`, {
        ...range,
        replacement: replacement ?? "",
      });
    }
  }
  let content = source;
  for (const range of [...ranges.values()].sort((a, b) => b.start - a.start)) {
    if (content.slice(range.start, range.end) !== range.text) {
      throw new CliError(
        "file_changed",
        `${file} changed while the edits were prepared; nothing was removed. Run the command again.`,
        { file },
      );
    }
    content =
      content.slice(0, range.start) +
      range.replacement +
      content.slice(range.end);
  }
  return content;
}

function dropDependencies(source: string, edits: PlannedEdit[]) {
  const manifest = JSON.parse(source) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  for (const { dependency } of edits) {
    if (dependency) delete manifest[dependency.section]?.[dependency.name];
  }
  const indent = /^([ \t]+)\S/m.exec(source)?.[1] ?? "  ";
  let content = JSON.stringify(manifest, null, indent);
  if (source.endsWith("\n")) content += "\n";
  return source.includes("\r\n") ? content.replace(/\n/g, "\r\n") : content;
}

/**
 * Applies the automatic edits. All of them are worked out before the first
 * file is written, so a changed file leaves everything as it was. The caller
 * has the owner's approval; nothing here asks for it.
 */
export async function applyEdits(
  root: string,
  edits: PlannedEdit[],
): Promise<RemovedFile[]> {
  const automatic = edits.filter((edit) => edit.automatic);
  const byFile = new Map<string, PlannedEdit[]>();
  const directories = new Set<string>();
  const copies = new Map<string, string>();
  for (const edit of automatic) {
    if (edit.kind === "remove-directory") {
      directories.add(edit.file);
    } else if (edit.kind === "remove-file") {
      copies.set(edit.file, edit.copy?.digest ?? "");
    } else {
      byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
    }
  }

  // Every path written or deleted is in the project as written: no symbolic
  // link on the way out of it.
  for (const directory of directories) {
    if (!(await isProjectPath(root, directory))) {
      throw new CliError(
        "unsafe_path",
        `${directory} is outside the project or behind a symbolic link; nothing was removed.`,
        { directory },
      );
    }
  }
  for (const file of [...copies.keys(), ...byFile.keys()]) {
    if (!(await isProjectPath(root, file))) {
      throw new CliError(
        "unsafe_path",
        `${file} is outside the project or behind a symbolic link; nothing was removed.`,
        { file },
      );
    }
  }
  for (const [file, digest] of copies) {
    if ((await digestOf(join(root, file)).catch(() => "")) !== digest) {
      throw new CliError(
        "file_changed",
        `${file} changed while the edits were prepared; nothing was removed. Run the command again.`,
        { file },
      );
    }
  }

  const writes: { path: string; content: string }[] = [];
  for (const [file, group] of byFile) {
    const source = await readFile(join(root, file), "utf8");
    const content = group.some((edit) => edit.kind === "remove-dependency")
      ? dropDependencies(source, group)
      : cutElements(file, source, group);
    writes.push({ path: file, content });
  }

  for (const { path, content } of writes) {
    await writeFile(join(root, path), content, "utf8");
  }
  for (const directory of directories) {
    await rm(join(root, directory), { recursive: true, force: true });
  }
  for (const file of copies.keys()) await rm(join(root, file), { force: true });
  return [
    ...writes.map(({ path }) => ({ path, action: "edited" as const })),
    ...[...directories, ...copies.keys()].map((path) => ({
      path,
      action: "deleted" as const,
    })),
  ].sort((a, b) => a.path.localeCompare(b.path));
}
