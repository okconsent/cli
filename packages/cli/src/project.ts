import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { PRODUCT, PROJECT_FILE } from "./defaults";
import { CliError } from "./runtime";

/** The link between a project and its site. Contains no secrets. */
export interface ProjectLink {
  organizationId: string;
  siteId: string;
}

export const projectFilePath = (root: string) => join(root, PROJECT_FILE);

function parseLink(raw: string, path: string): ProjectLink {
  try {
    const value = JSON.parse(raw) as Partial<ProjectLink>;
    if (
      typeof value.siteId === "string" &&
      typeof value.organizationId === "string"
    ) {
      return { organizationId: value.organizationId, siteId: value.siteId };
    }
  } catch {
    // fall through
  }
  throw new CliError(
    "invalid_project_file",
    `${path} must be a JSON object with "organizationId" and "siteId". Fix it or delete it and run \`${PRODUCT} init\` again.`,
  );
}

export async function readProjectLink(
  root: string,
): Promise<ProjectLink | null> {
  const path = projectFilePath(root);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    return null;
  }
  return parseLink(raw, path);
}

/** Looks for the project file in `from` and its parents. */
export async function findProjectLink(
  from: string,
): Promise<{ root: string; link: ProjectLink } | null> {
  let dir = resolve(from);
  for (;;) {
    const link = await readProjectLink(dir);
    if (link) return { root: dir, link };
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Writes the link unless it is already there; returns whether the file changed. */
export async function writeProjectLink(
  root: string,
  link: ProjectLink,
): Promise<"created" | "updated" | "unchanged"> {
  const existing = await readProjectLink(root);
  if (
    existing?.siteId === link.siteId &&
    existing.organizationId === link.organizationId
  ) {
    return "unchanged";
  }
  await writeFile(
    projectFilePath(root),
    `${JSON.stringify(link, null, 2)}\n`,
    "utf8",
  );
  return existing ? "updated" : "created";
}
