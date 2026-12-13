/** Pages and templates: inline scripts are separate from application code. */
export const TEMPLATES = new Set([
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
]);
/** Components: their `<script>` blocks are the application's own code. */
export const COMPONENTS = new Set([
  ".astro",
  ".svelte",
  ".vue",
  ".jsx",
  ".tsx",
]);
/** Markdown pages: their HTML is read for a person's report, never edited. */
export const MARKDOWN = new Set([".md", ".mdx", ".markdown"]);
export const SCRIPTS = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
export const MANIFESTS = {
  "package.json": [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ],
  "composer.json": ["require", "require-dev"],
} as const;
export const isManifest = (name: string): name is keyof typeof MANIFESTS =>
  Object.hasOwn(MANIFESTS, name);
export const MAX_FILE_BYTES = 512 * 1024;
