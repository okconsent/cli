import { readdir, readFile, stat } from "node:fs/promises";
import { join, sep } from "node:path";

type FrameworkId =
  | "next-app"
  | "next-pages"
  | "nuxt"
  | "sveltekit"
  | "astro"
  | "remix"
  | "vite"
  | "html"
  | "server-templates";

/** How a file takes the script. */
export type EditKind = "html" | "astro" | "jsx" | "nuxt-config";

export interface Target {
  /** Path relative to the project root, with `/` separators. */
  file: string;
  edit: EditKind;
  /** Content for a file that does not exist yet, given the script URL. */
  create?: (url: string) => string;
}

export interface Detection {
  framework: FrameworkId;
  label: string;
  targets: Target[];
}

const HEAD = /<head(?=[\s>])/i;

const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "out",
  "coverage",
  "tmp",
  "log",
  "logs",
  "storage",
  "cache",
  "target",
  "venv",
  "__pycache__",
  "wp-admin",
  "wp-includes",
]);

/** Page and template formats that can hold a `<head>`. */
const TEMPLATE_EXTENSIONS = [
  ".html",
  ".htm",
  ".erb",
  ".php",
  ".twig",
  ".jinja",
  ".jinja2",
  ".j2",
  ".njk",
  ".hbs",
  ".handlebars",
  ".ejs",
  ".liquid",
  ".cshtml",
];

const posix = (path: string) => path.split(sep).join("/");

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function firstExisting(
  root: string,
  candidates: string[],
): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (await exists(join(root, candidate))) return candidate;
  }
  return undefined;
}

async function readDependencies(root: string): Promise<Set<string>> {
  try {
    const manifest = JSON.parse(
      await readFile(join(root, "package.json"), "utf8"),
    ) as Record<string, unknown>;
    const names = new Set<string>();
    for (const key of ["dependencies", "devDependencies"]) {
      const group = manifest[key];
      if (group && typeof group === "object") {
        for (const name of Object.keys(group)) names.add(name);
      }
    }
    return names;
  } catch {
    return new Set();
  }
}

/**
 * Files under `dir` (relative paths, sorted) whose name passes `accept`;
 * directories for which `skip(path)` is true are left out.
 */
export async function walk(
  root: string,
  dir: string,
  accept: (name: string) => boolean,
  skip: (path: string) => boolean = () => false,
): Promise<string[]> {
  const found: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(join(root, dir), { withFileTypes: true });
  } catch {
    return found;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (
        entry.name.startsWith(".") ||
        IGNORED_DIRECTORIES.has(entry.name) ||
        skip(path)
      ) {
        continue;
      }
      found.push(...(await walk(root, path, accept, skip)));
    } else if (entry.isFile() && accept(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

async function withHead(root: string, files: string[]): Promise<string[]> {
  const result: string[] = [];
  for (const file of files) {
    const content = await readFile(join(root, file), "utf8");
    if (HEAD.test(content)) result.push(file);
  }
  return result;
}

const NEXT_DOCUMENT = (url: string) =>
  `import { Head, Html, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html>
      <Head>
        <script src="${url}" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
`;

const EXTENSIONS = ["tsx", "jsx", "ts", "js"];

const candidates = (name: string, directories: string[]) =>
  directories.flatMap((dir) =>
    EXTENSIONS.map((ext) => `${dir}/${name}.${ext}`),
  );

async function directoryExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** A file of the pages directory that Next.js renders as a page (not `_app`, `_document`, or an API route). */
const PAGE_FILE = /^[^_.].*\.(?:tsx|ts|jsx|js|mdx|md)$/;

async function hasPageRoutes(root: string, pages: string): Promise<boolean> {
  const routes = await walk(
    root,
    pages,
    (name) => PAGE_FILE.test(name) && !name.endsWith(".d.ts"),
    (path) => path === `${pages}/api`,
  );
  return routes.length > 0;
}

async function detectNext(root: string): Promise<Detection | null> {
  const targets: Target[] = [];
  const layout = await firstExisting(
    root,
    candidates("layout", ["app", "src/app"]),
  );
  if (layout) targets.push({ file: layout, edit: "jsx" });

  const document = await firstExisting(
    root,
    candidates("_document", ["src/pages", "pages"]),
  );
  if (document) {
    targets.push({ file: document, edit: "jsx" });
  } else {
    // Pages router without a custom document: create the standard one. Next
    // renders the pages of the pages router with their own document, so a
    // project with an app router layout needs it too once it has real routes
    // there (API routes alone do not).
    const pages = (await directoryExists(join(root, "src/pages")))
      ? "src/pages"
      : (await directoryExists(join(root, "pages")))
        ? "pages"
        : undefined;
    if (pages && (!layout || (await hasPageRoutes(root, pages)))) {
      const extension = (await exists(join(root, "tsconfig.json")))
        ? "tsx"
        : "js";
      targets.push({
        file: `${pages}/_document.${extension}`,
        edit: "jsx",
        create: NEXT_DOCUMENT,
      });
    }
  }
  if (targets.length === 0) return null;
  return {
    framework: layout ? "next-app" : "next-pages",
    label: !layout
      ? "Next.js (pages router)"
      : targets.length > 1
        ? "Next.js (app and pages router)"
        : "Next.js (app router)",
    targets,
  };
}

/** Detects how the project renders its pages and which files take the script. */
export async function detectProject(root: string): Promise<Detection | null> {
  const dependencies = await readDependencies(root);
  const has = (...names: string[]) =>
    names.some((name) => dependencies.has(name));

  if (has("next")) {
    const next = await detectNext(root);
    if (next) return next;
  }

  if (has("nuxt")) {
    const config = await firstExisting(
      root,
      ["ts", "js", "mjs", "cjs"].map((ext) => `nuxt.config.${ext}`),
    );
    if (config) {
      return {
        framework: "nuxt",
        label: "Nuxt",
        targets: [{ file: config, edit: "nuxt-config" }],
      };
    }
  }

  if (has("@sveltejs/kit") && (await exists(join(root, "src/app.html")))) {
    return {
      framework: "sveltekit",
      label: "SvelteKit",
      targets: [{ file: "src/app.html", edit: "html" }],
    };
  }

  if (has("astro")) {
    const pages = await withHead(
      root,
      await walk(root, "src", (name) => name.endsWith(".astro")),
    );
    if (pages.length > 0) {
      return {
        framework: "astro",
        label: "Astro",
        targets: pages.map((file) => ({ file, edit: "astro" as const })),
      };
    }
  }

  if (
    has(
      "@remix-run/react",
      "@remix-run/node",
      "@remix-run/dev",
      "@react-router/dev",
    )
  ) {
    const rootRoute = await firstExisting(
      root,
      ["tsx", "jsx", "ts", "js"].map((ext) => `app/root.${ext}`),
    );
    if (rootRoute) {
      return {
        framework: "remix",
        label: "Remix / React Router",
        targets: [{ file: rootRoute, edit: "jsx" }],
      };
    }
  }

  if (has("vite") && (await exists(join(root, "index.html")))) {
    const [page] = await withHead(root, ["index.html"]);
    if (page) {
      return {
        framework: "vite",
        label: "Vite single-page app",
        targets: [{ file: page, edit: "html" }],
      };
    }
  }

  const files = await withHead(
    root,
    await walk(root, "", (name) =>
      TEMPLATE_EXTENSIONS.some((extension) => name.endsWith(extension)),
    ),
  );
  if (files.length === 0) return null;
  const onlyHtml = files.every((file) => /\.html?$/.test(file));
  return {
    framework: onlyHtml ? "html" : "server-templates",
    label: onlyHtml ? "Plain HTML" : "Server templates",
    targets: files.map((file) => ({
      file: posix(file),
      edit: "html" as const,
    })),
  };
}
