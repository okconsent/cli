import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  apiError,
  fakeSite,
  type MockApi,
  ORGANIZATION,
  serveSites,
  startMockApi,
} from "../testing/mock-api";
import {
  CDN,
  cleanupTempDirs,
  copyFixture,
  copyTestSite,
  makeTempDir,
  type RunResult,
  runCli,
} from "../testing/run";

/** The stable address; `init` reports it as `scriptUrl`. */
const ADDRESS = `${CDN}/s/site_1.js`;
/** What goes into pages: the address with the install source of the CLI. */
const SCRIPT = `${ADDRESS}?src=cli`;

let api: MockApi;
let configDir: string;

beforeAll(async () => {
  api = await startMockApi();
});
afterAll(async () => {
  await api.close();
});
afterEach(async () => {
  api.requests.length = 0;
  await cleanupTempDirs();
});

async function init(cwd: string, ...extra: string[]): Promise<RunResult> {
  configDir ??= await makeTempDir("okc-config-");
  return runCli(["init", "--domain", "example.com", "--json", ...extra], {
    api,
    cwd,
    configDir,
  });
}

async function write(root: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content, "utf8");
  }
}

const read = (root: string, path: string) => readFile(join(root, path), "utf8");

/** Fresh mock sites for each test, so ids are always `site_1`. */
function freshSites() {
  api.requests.length = 0;
  return serveSites(api, []);
}

interface Expectation {
  /** The text before the insertion, as it is in the original file. */
  anchor: string;
  insertion: string;
}

/** The test sites carry no script of their own; `init` must add exactly this. */
const TEST_SITES: Record<
  string,
  { framework: string; edits: Record<string, Expectation> }
> = {
  static: {
    framework: "html",
    edits: {
      "index.html": {
        anchor: "  <head>",
        insertion: `\n    <script src="${SCRIPT}"></script>`,
      },
    },
  },
  clean: {
    framework: "html",
    edits: {
      "index.html": {
        anchor: "  <head>",
        insertion: `\n    <script src="${SCRIPT}"></script>`,
      },
    },
  },
  spa: {
    framework: "vite",
    edits: {
      "index.html": {
        anchor: "  <head>",
        insertion: `\n    <script src="${SCRIPT}"></script>`,
      },
    },
  },
  sveltekit: {
    framework: "sveltekit",
    edits: {
      "src/app.html": {
        anchor: "  <head>",
        insertion: `\n    <script src="${SCRIPT}"></script>`,
      },
    },
  },
  astro: {
    framework: "astro",
    edits: {
      "src/pages/index.astro": {
        anchor: "  <head>",
        insertion: `\n    <script is:inline src="${SCRIPT}"></script>`,
      },
    },
  },
  next: {
    framework: "next-app",
    edits: {
      "app/layout.js": {
        anchor: '    <html lang="en">',
        insertion: `\n      <head>\n        <script src="${SCRIPT}" />\n      </head>`,
      },
    },
  },
};

describe("init on the test sites", () => {
  for (const [name, expected] of Object.entries(TEST_SITES)) {
    it(`${name}: edits exactly the head, and a second run changes nothing`, async () => {
      freshSites();
      const root = await copyTestSite(name);
      const before: Record<string, string> = {};
      for (const file of Object.keys(expected.edits)) {
        before[file] = await read(root, file);
        expect(before[file]).not.toContain("/s/site_1.js");
      }

      const first = await init(root);
      expect(first.code).toBe(0);
      expect(first.json).toMatchObject({
        ok: true,
        framework: expected.framework,
        changed: true,
        scriptUrl: ADDRESS,
        snippet: `<script src="${SCRIPT}"></script>`,
      });
      for (const [file, { anchor, insertion }] of Object.entries(
        expected.edits,
      )) {
        const original = before[file] as string;
        expect(original).toContain(anchor);
        expect(await read(root, file)).toBe(
          original.replace(anchor, () => anchor + insertion),
        );
      }

      const edited: Record<string, string> = {};
      for (const file of Object.keys(expected.edits)) {
        edited[file] = await read(root, file);
      }
      const link = await read(root, ".okconsent.json");
      expect(JSON.parse(link)).toEqual({
        organizationId: ORGANIZATION,
        siteId: "site_1",
      });

      const second = await init(root);
      expect(second.code).toBe(0);
      expect(second.json).toMatchObject({ ok: true, changed: false });
      expect(second.json.files).toSatisfy((files: { action: string }[]) =>
        files.every((file) => file.action === "unchanged"),
      );
      for (const file of Object.keys(expected.edits)) {
        expect(await read(root, file)).toBe(edited[file]);
      }
      expect(await read(root, ".okconsent.json")).toBe(link);
    });
  }

  it("matches the JSON of a first and a second run on the static site", async () => {
    freshSites();
    const root = await copyTestSite("static");
    expect((await init(root)).json).toMatchSnapshot("first run");
    expect((await init(root)).json).toMatchSnapshot("second run");
  });
});

describe("init on other projects", () => {
  it("Next.js app router with an existing head", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "src/app/layout.tsx": `export default function Root({ children }) {
  return (
    <html lang="de">
      <head>
        <meta name="x" content="y" />
      </head>
      <body>{children}</body>
    </html>
  );
}
`,
    });
    const result = await init(root);
    expect(result.json.framework).toBe("next-app");
    expect(await read(root, "src/app/layout.tsx")).toContain(
      `<head>\n        <script src="${SCRIPT}" />\n        <meta name="x" content="y" />`,
    );
  });

  const APP_LAYOUT = `export default function Root({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`;

  it("Next.js with both routers puts the script in the layout and in a created document", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "src/app/layout.js": APP_LAYOUT,
      "src/pages/_app.js": "export default ({ Component }) => <Component />;\n",
      "src/pages/api/hello.js": "export default () => null;\n",
      "src/pages/blog/[slug].js": "export default () => null;\n",
    });
    const result = await init(root);
    expect(result.json.framework).toBe("next-app");
    expect(result.json.files).toEqual([
      { path: "src/app/layout.js", action: "edited" },
      { path: "src/pages/_document.js", action: "created" },
    ]);
    expect(await read(root, "src/pages/_document.js")).toContain(
      `<Head>\n        <script src="${SCRIPT}" />\n      </Head>`,
    );
    expect((await init(root)).json).toMatchObject({ changed: false });
  });

  it("Next.js with both routers edits the document it already has", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "app/layout.js": APP_LAYOUT,
      "pages/index.js": "export default () => null;\n",
      "pages/_document.js": `import { Html, Head, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html>
      <Head>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
`,
    });
    const result = await init(root);
    expect(result.json.files).toEqual([
      { path: "app/layout.js", action: "edited" },
      { path: "pages/_document.js", action: "edited" },
    ]);
    expect(await read(root, "pages/_document.js")).toContain(
      `<Head>\n        <script src="${SCRIPT}" />\n        <link rel="icon"`,
    );
  });

  it("Next.js with a layout leaves the pages directory alone when it holds only API routes and special files", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "app/layout.js": APP_LAYOUT,
      "pages/_app.js": "export default ({ Component }) => <Component />;\n",
      "pages/api/hello.js": "export default () => null;\n",
    });
    const result = await init(root);
    expect(result.json.files).toEqual([
      { path: "app/layout.js", action: "edited" },
    ]);
    await expect(stat(join(root, "pages/_document.js"))).rejects.toThrow();
  });

  it("Next.js pages router creates a document, in TypeScript when there is a tsconfig", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "tsconfig.json": "{}",
      "src/pages/index.tsx": "export default () => null;\n",
    });
    const result = await init(root);
    expect(result.json.framework).toBe("next-pages");
    expect(result.json.files).toEqual([
      { path: "src/pages/_document.tsx", action: "created" },
    ]);
    const document = await read(root, "src/pages/_document.tsx");
    expect(document).toContain(
      `<Head>\n        <script src="${SCRIPT}" />\n      </Head>`,
    );

    const again = await init(root);
    expect(again.json).toMatchObject({ changed: false });
    expect(await read(root, "src/pages/_document.tsx")).toBe(document);
  });

  it("Next.js pages router edits an existing document", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"next":"16.0.0"}}',
      "pages/_document.js": `import { Html, Head, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
`,
    });
    const result = await init(root);
    expect(result.json.files).toEqual([
      { path: "pages/_document.js", action: "edited" },
    ]);
    expect(await read(root, "pages/_document.js")).toContain(
      `<Head>\n        <script src="${SCRIPT}" />\n        <link rel="icon"`,
    );
  });

  it("Nuxt gets the script through app.head, at critical priority", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"devDependencies":{"nuxt":"4.0.0"}}',
      "nuxt.config.ts":
        "export default defineNuxtConfig({\n  devtools: { enabled: true },\n});\n",
    });
    const result = await init(root);
    expect(result.json.framework).toBe("nuxt");
    expect(await read(root, "nuxt.config.ts")).toBe(
      `export default defineNuxtConfig({
  app: {
    head: {
      script: [{ src: "${SCRIPT}", tagPriority: "critical" }],
    },
  },
  devtools: { enabled: true },
});
`,
    );
    expect((await init(root)).json).toMatchObject({ changed: false });
  });

  it("Nuxt with its own app key needs a human and says what to add", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"devDependencies":{"nuxt":"4.0.0"}}',
      "nuxt.config.ts":
        "export default defineNuxtConfig({ app: { head: {} } });\n",
    });
    const result = await init(root);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "cannot_edit" },
    });
    expect(await read(root, "nuxt.config.ts")).toContain("app: { head: {} }");
  });

  it("Remix edits the root route", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"@remix-run/react":"2.0.0"}}',
      "app/root.tsx": `export function Layout({ children }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <Links />
      </head>
      <body>{children}</body>
    </html>
  );
}
`,
    });
    const result = await init(root);
    expect(result.json.framework).toBe("remix");
    expect(await read(root, "app/root.tsx")).toContain(
      `<head>\n        <script src="${SCRIPT}" />\n        <meta charSet="utf-8" />`,
    );
  });

  it("server templates: Rails, Laravel, Django and plain PHP, only files with a head", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      Gemfile: "gem 'rails'\n",
      "app/views/layouts/application.html.erb":
        "<!DOCTYPE html>\n<html>\n<head>\n  <title><%= yield :title %></title>\n</head>\n<body><%= yield %></body>\n</html>\n",
      "app/views/shared/_footer.html.erb": "<footer>x</footer>\n",
      "resources/views/layouts/app.blade.php":
        "<html>\n    <head>\n        <title>{{ $title }}</title>\n    </head>\n</html>\n",
      "templates/base.html":
        "{% load static %}\n<html>\n<head>\n  <title>{% block title %}{% endblock %}</title>\n</head>\n</html>\n",
      "index.php": "<?php echo 1; ?>\n<head><title>x</title></head>\n",
      "vendor/pkg/view.php": "<head></head>",
      "node_modules/pkg/index.html": "<head></head>",
    });
    const result = await init(root);
    expect(result.code).toBe(0);
    expect(result.json.framework).toBe("server-templates");
    expect(result.json.files).toEqual([
      { path: "app/views/layouts/application.html.erb", action: "edited" },
      { path: "index.php", action: "edited" },
      { path: "resources/views/layouts/app.blade.php", action: "edited" },
      { path: "templates/base.html", action: "edited" },
    ]);
    expect(
      await read(root, "app/views/layouts/application.html.erb"),
    ).toContain(`<head>\n  <script src="${SCRIPT}"></script>\n  <title>`);
    expect(await read(root, "resources/views/layouts/app.blade.php")).toContain(
      `<head>\n        <script src="${SCRIPT}"></script>\n        <title>`,
    );
    expect(await read(root, "index.php")).toContain(
      `<head><script src="${SCRIPT}"></script><title>`,
    );
    expect(await read(root, "app/views/shared/_footer.html.erb")).toBe(
      "<footer>x</footer>\n",
    );
    expect(await read(root, "vendor/pkg/view.php")).toBe("<head></head>");
    expect((await init(root)).json).toMatchObject({ changed: false });
  });

  it("plain HTML: every page with a head, nested ones too", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "index.html": "<head>\n  <title>a</title>\n</head>\n",
      "blog/post.html": "<head>\n  <title>b</title>\n</head>\n",
      "fragment.html": "<p>no head</p>\n",
    });
    const result = await init(root);
    expect(result.json.framework).toBe("html");
    expect(result.json.files).toEqual([
      { path: "blog/post.html", action: "edited" },
      { path: "index.html", action: "edited" },
    ]);
  });

  it("completes a partial install: a page added later gets the script, the others stay", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, { "a.html": "<head>\n  <title>a</title>\n</head>\n" });
    await init(root);
    await write(root, { "b.html": "<head>\n  <title>b</title>\n</head>\n" });
    const result = await init(root);
    expect(result.json.files).toEqual([
      { path: "a.html", action: "unchanged" },
      { path: "b.html", action: "edited" },
    ]);
  });

  it("keeps Windows line endings", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, {
      "index.html": "<head>\r\n  <title>a</title>\r\n</head>\r\n",
    });
    await init(root);
    expect(await read(root, "index.html")).toBe(
      `<head>\r\n  <script src="${SCRIPT}"></script>\r\n  <title>a</title>\r\n</head>\r\n`,
    );
  });

  it("fails with exit 1 and edits nothing when the project is not supported", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, { "main.go": "package main\n" });
    const result = await init(root);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "unsupported_project" },
    });
    expect(api.requests).toHaveLength(0);
  });
});

describe("init and the site", () => {
  async function project(): Promise<string> {
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"name":"my-shop"}',
      "index.html": "<head>\n  <title>a</title>\n</head>\n",
    });
    return root;
  }

  it("creates a site named after the package", async () => {
    freshSites();
    const root = await project();
    await init(root);
    const post = api.requests.find((request) => request.method === "POST");
    expect(post?.path).toBe("/sites");
    expect(post?.body).toEqual({
      name: "my-shop",
      domains: ["example.com"],
      source: "cli",
    });
    expect(post?.headers.authorization).toBe("Bearer okc_test_key");
  });

  it("creates the site and writes the script with the source --source names", async () => {
    freshSites();
    const root = await project();
    await init(root, "--source", "skill");
    const post = api.requests.find((request) => request.method === "POST");
    expect(post?.body).toMatchObject({ source: "skill" });
    expect(await readFile(join(root, "index.html"), "utf8")).toContain(
      `${CDN}/s/site_1.js?src=skill`,
    );
  });

  it("refuses a --source that is not on the list before creating anything", async () => {
    freshSites();
    const root = await project();
    const result = await init(root, "--source", "newsletter");
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "usage_error" },
    });
    expect(api.requests).toHaveLength(0);
  });

  it("links the site that already has the domain instead of creating one", async () => {
    const sites = freshSites();
    sites.push(
      fakeSite({ id: "site_9", name: "Existing", domains: ["example.com"] }),
    );
    const root = await project();
    const result = await init(root);
    expect(result.json).toMatchObject({
      site: { id: "site_9", created: false },
      scriptUrl: `${CDN}/s/site_9.js`,
    });
    expect(api.requests.some((request) => request.method === "POST")).toBe(
      false,
    );
  });

  it("links a site by id and does not list or create", async () => {
    const sites = freshSites();
    sites.push(fakeSite({ id: "site_5", domains: ["other.com"] }));
    const root = await project();
    const result = await runCli(["init", "--site", "site_5", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.json).toMatchObject({
      site: { id: "site_5", created: false },
    });
    expect(
      api.requests.map((request) => `${request.method} ${request.path}`),
    ).toEqual([
      "GET /sites/site_5",
      "GET /sites/site_5/install",
      "GET /sites/site_5/draft",
    ]);
    expect(
      api.requests.find((request) => request.path.endsWith("/install"))?.query,
    ).toEqual({ source: "cli" });
  });

  it("puts nothing on the pages of a paused site and writes no file, also with --no-install", async () => {
    const sites = freshSites();
    sites.push(fakeSite({ id: "site_5", status: "live" }));
    api.on(
      "GET /sites/:siteId/install",
      apiError(
        403,
        "site_paused",
        "This site is paused: its script is no longer served, so there is no install code for it.",
        { standing: "paused", plan: "free", limit: 1 },
      ),
    );
    const root = await project();
    for (const extra of [[], ["--no-install"]]) {
      const result = await runCli(
        ["init", "--site", "site_5", "--json", ...extra],
        { api, cwd: root, configDir: await makeTempDir() },
      );
      expect(result.code, extra.join(" ")).toBe(1);
      expect(result.json).toMatchObject({
        ok: false,
        error: { code: "site_paused", details: { standing: "paused" } },
      });
      expect(await read(root, "index.html")).not.toContain("<script");
      expect(await stat(join(root, ".okconsent.json")).catch(() => null)).toBe(
        null,
      );
    }
  });

  it("needs a domain or a site when nothing is linked yet, also with --no-install", async () => {
    freshSites();
    const root = await project();
    for (const flags of [[], ["--no-install"]]) {
      const result = await runCli(["init", ...flags, "--json"], {
        api,
        cwd: root,
        configDir: await makeTempDir(),
      });
      expect(result.code, flags.join(" ")).toBe(1);
      expect(result.json).toMatchObject({
        ok: false,
        error: { code: "domain_required" },
      });
      expect(await read(root, "index.html")).not.toContain("<script");
    }
  });

  it("--no-install creates the site and the project file without reading or editing the project", async () => {
    freshSites();
    const root = await makeTempDir();
    await write(root, { "main.go": "package main\n" });
    const first = await init(root, "--no-install", "--name", "Plain site");
    expect(first.code).toBe(0);
    expect(first.json).toMatchSnapshot("first run");
    expect(await read(root, ".okconsent.json")).toBe(
      `${JSON.stringify({ organizationId: ORGANIZATION, siteId: "site_1" }, null, 2)}\n`,
    );
    expect(await read(root, "main.go")).toBe("package main\n");

    const second = await init(root, "--no-install", "--name", "Plain site");
    expect(second.code).toBe(0);
    expect(second.json).toMatchSnapshot("second run");
  });

  it("--no-install leaves a page without the script", async () => {
    freshSites();
    const root = await project();
    const result = await runCli(
      ["init", "--domain", "example.com", "--no-install"],
      { api, cwd: root, configDir: await makeTempDir() },
    );
    expect(result.code).toBe(0);
    expect(await read(root, "index.html")).not.toContain("<script");
    // A later plain `init` links the same site and installs the script.
    const installed = await runCli(["init", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(installed.json).toMatchObject({
      site: { id: "site_1", created: false },
      files: [{ path: "index.html", action: "edited" }],
    });
    expect(await read(root, "index.html")).toContain(SCRIPT);
  });

  it("--no-install in a directory that does not exist fails before it creates a site", async () => {
    freshSites();
    const root = await makeTempDir();
    const missing = join(root, "nowhere");
    const result = await runCli(
      ["init", missing, "--domain", "example.com", "--no-install", "--json"],
      { api, cwd: root, configDir: await makeTempDir() },
    );
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "path_not_found" } });
    expect(api.requests).toEqual([]);
    expect(await stat(missing).catch(() => null)).toBeNull();
  });

  it("refuses a --domain that the linked site does not have, and changes nothing", async () => {
    const sites = freshSites();
    const root = await project();
    await init(root);
    sites[0] = {
      ...(sites[0] as (typeof sites)[number]),
      domains: ["a.example"],
    };
    const before = await read(root, "index.html");
    api.requests.length = 0;

    for (const extra of [[], ["--no-install"]]) {
      const result = await runCli(
        ["init", "--domain", "Other.Example", "--json", ...extra],
        { api, cwd: root, configDir: await makeTempDir() },
      );
      expect(result.code).toBe(1);
      expect(result.json).toMatchObject({
        ok: false,
        error: {
          code: "domain_mismatch",
          details: { siteId: "site_1", domain: "other.example" },
        },
      });
    }
    expect(await read(root, "index.html")).toBe(before);
    expect(api.requests.some((request) => request.method === "POST")).toBe(
      false,
    );
  });

  it("refuses a --domain that the site named by --site does not have, and accepts one it has", async () => {
    const sites = freshSites();
    sites.push(fakeSite({ id: "site_5", domains: ["other.com"] }));
    const root = await project();
    const run = async (domain: string) =>
      runCli(["init", "--site", "site_5", "--domain", domain, "--json"], {
        api,
        cwd: root,
        configDir: await makeTempDir(),
      });
    const refused = await run("example.com");
    expect(refused.code).toBe(1);
    expect(refused.json).toMatchObject({ error: { code: "domain_mismatch" } });
    expect(await run("Other.com")).toMatchObject({ code: 0 });
  });

  it("reuses the project file on the second run without a domain", async () => {
    freshSites();
    const root = await project();
    await init(root);
    api.requests.length = 0;
    const result = await runCli(["init", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.json).toMatchObject({
      changed: false,
      site: { id: "site_1" },
    });
    expect(
      api.requests.map((request) => `${request.method} ${request.path}`),
    ).toEqual([
      "GET /sites/site_1",
      "GET /sites/site_1/install",
      "GET /sites/site_1/draft",
    ]);
  });

  it("explains a linked site that no longer exists", async () => {
    const sites = freshSites();
    const root = await project();
    await init(root);
    sites.length = 0;
    const result = await runCli(["init", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "site_not_found" } });
  });

  it("refuses a project linked to another organization", async () => {
    freshSites();
    const root = await project();
    await write(root, {
      ".okconsent.json": '{"organizationId":"org_other","siteId":"site_1"}',
    });
    const result = await init(root);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: { code: "organization_mismatch" },
    });
  });

  it("reports existing consent tools with their edits, and removes nothing", async () => {
    freshSites();
    const root = await copyFixture("cookiebot");
    const original = await read(root, "privacy.html");

    const result = await init(root);
    expect(result.code).toBe(0);
    expect(result.json.consentTools).toMatchObject([
      {
        id: "cookiebot",
        name: "Cookiebot",
        files: ["index.html", "privacy.html"],
        guide:
          "https://okconsent.com/docs/remove-existing-consent-tool/#cookiebot",
        edits: [
          {
            kind: "remove-element",
            file: "index.html",
            automatic: true,
            matched: "https://consent.cookiebot.com/uc.js",
          },
          { kind: "remove-element", file: "privacy.html", automatic: true },
        ],
      },
    ]);
    // `init` proposes only: the tool is still there, and no approval was asked for.
    expect(await read(root, "index.html")).toContain(
      "https://consent.cookiebot.com/uc.js",
    );
    expect(await read(root, "privacy.html")).toBe(
      original.replace(
        "<head>",
        `<head>\n    <script src="${SCRIPT}"></script>`,
      ),
    );
    expect(
      api.requests.filter((request) => request.path === "/approvals"),
    ).toEqual([]);
  });
});

describe("init converts the tags of services that need consent", () => {
  const config = (name: string) =>
    readFile(
      new URL(
        `../../../../test-sites/${name}/consent.config.json`,
        import.meta.url,
      ),
      "utf8",
    ).then((text) => JSON.parse(text) as Record<string, unknown>);

  const serveConfig = (body: Record<string, unknown> | null) =>
    api.on(
      "GET /sites/:siteId/draft",
      body
        ? {
            status: 200,
            body: { number: 1, status: "draft", revision: 1, config: body },
          }
        : apiError(404, "not_found", "No draft"),
    );

  afterEach(() => serveConfig(null));

  it("static: the gtag.js script and the YouTube frame become explicit markup, the inline loaders stay", async () => {
    freshSites();
    serveConfig(await config("static"));
    const root = await copyTestSite("static");
    const before = await read(root, "index.html");

    const first = await init(root);
    expect(first.code).toBe(0);
    const after = await read(root, "index.html");
    expect(after).toContain(
      '<script type="text/plain" data-okc-service="google-analytics-4" async data-okc-src="https://www.googletagmanager.com/gtag/js?id=G-TEST000000"></script>',
    );
    expect(after).toContain(
      '<iframe\n        data-okc-service="youtube"\n        title="Demo video"',
    );
    expect(after).toContain(
      'data-okc-src="https://www.youtube.com/embed/aqz-KE-bpKQ"',
    );
    // Nothing is left that the parser would request: no src for these hosts.
    expect(after).not.toMatch(
      /\ssrc="https:\/\/(?:www\.googletagmanager|www\.youtube)/,
    );
    // The inline scripts (the gtag setup, the Meta Pixel loader, the first-party tracker) are as they were.
    const inline = (html: string) =>
      [...html.matchAll(/<script>[\s\S]*?<\/script>/g)].map((m) => m[0]);
    expect(inline(after)).toEqual(inline(before));
    expect(first.json).toMatchObject({
      changed: true,
      files: [{ path: "index.html", action: "edited" }],
      tags: {
        configuration: "draft",
        converted: [
          {
            file: "index.html",
            element: "script",
            services: ["google-analytics-4"],
          },
          { file: "index.html", element: "iframe", services: ["youtube"] },
        ],
        notConverted: [],
        deployAfterPublish: true,
      },
    });
    expect(first.json.tags).toMatchSnapshot("static tags");

    // Safe to repeat: nothing changes, nothing is listed.
    const second = await init(root);
    expect(second.json).toMatchObject({
      changed: false,
      tags: { configuration: "draft", converted: [], notConverted: [] },
    });
    expect(await read(root, "index.html")).toBe(after);
  });

  it("converts tags in files other than the head file and lists what it leaves", async () => {
    freshSites();
    serveConfig(await config("static"));
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"name":"shop","dependencies":{"next":"16.0.0"}}',
      "app/layout.js":
        "export default function Layout({ children }) {\n  return (\n    <html>\n      <head><title>x</title></head>\n      <body>{children}</body>\n    </html>\n  );\n}\n",
      "app/page.js": `import Script from "next/script";\nexport default function Page() {\n  return (\n    <main>\n      <iframe src="https://www.youtube.com/embed/abc" title="v" />\n      <Script src="https://www.googletagmanager.com/gtag/js?id=G-1" />\n    </main>\n  );\n}\n`,
    });
    const result = await init(root);
    expect(result.code).toBe(0);
    expect(await read(root, "app/page.js")).toContain(
      '<iframe data-okc-service="youtube" data-okc-src="https://www.youtube.com/embed/abc" title="v" />',
    );
    // next/script's tag cannot be converted to markup: React preloads its file.
    // It is rendered through the gate instead, which init generates.
    expect(await read(root, "app/page.js")).toBe(
      `import Script from "next/script";
import { ConsentGate } from "./consent-gate";
export default function Page() {
  return (
    <main>
      <iframe data-okc-service="youtube" data-okc-src="https://www.youtube.com/embed/abc" title="v" />
      <ConsentGate service="google-analytics-4">
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-1" />
      </ConsentGate>
    </main>
  );
}
`,
    );
    expect(await read(root, "app/consent-gate.js")).toContain(
      "export function ConsentGate({ service, children })",
    );
    expect(await read(root, "app/use-consent.js")).toContain(
      "export function useConsent(name)",
    );
    expect(result.json).toMatchObject({
      files: [
        { path: "app/layout.js", action: "edited" },
        { path: "app/page.js", action: "edited" },
        { path: "app/consent-gate.js", action: "created" },
        { path: "app/use-consent.js", action: "created" },
      ],
      tags: {
        converted: [
          {
            file: "app/page.js",
            element: "Script",
            line: 7,
            services: ["google-analytics-4"],
          },
          { file: "app/page.js", element: "iframe", line: 6 },
        ],
        notConverted: [],
      },
    });

    // Safe to repeat: nothing is wrapped, generated or listed again.
    const page = await read(root, "app/page.js");
    const second = await init(root);
    expect(second.json).toMatchObject({
      changed: false,
      tags: { converted: [], notConverted: [] },
    });
    expect(await read(root, "app/page.js")).toBe(page);
  });

  it("next: the Maps frame becomes markup, <Script src> goes through a generated gate, the inline loaders stay", async () => {
    freshSites();
    serveConfig(await config("next"));
    const root = await copyTestSite("next");
    const layout = await read(root, "app/layout.js");

    const first = await init(root);
    expect(first.code).toBe(0);
    // The test site has the hook already; only the gate is new.
    expect(first.json.files).toEqual([
      { path: "app/layout.js", action: "edited" },
      { path: "pages/_document.js", action: "created" },
      { path: "app/script-src/page.js", action: "edited" },
      { path: "app/page.js", action: "edited" },
      { path: "app/consent-gate.js", action: "created" },
    ]);
    expect(
      await read(root, "app/script-src/page.js"),
    ).toBe(`import Script from "next/script";
import { ConsentGate } from "../consent-gate";

// What the docs recommend for a tracker: next/script with a src and the default
// strategy. React writes a preload for it early in <head>; the script runs
// after hydration. Used by the scanner's execution-order tests.
export default function Page() {
  return (
    <main>
      <h1>next/script with a src</h1>
      <ConsentGate service="google-analytics-4">
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-TEST000001" />
      </ConsentGate>
    </main>
  );
}
`);
    // The inline loaders of the layout create their elements by code: nothing to change.
    expect(await read(root, "app/layout.js")).toBe(
      layout.replace(
        '<html lang="en">',
        `<html lang="en">\n      <head>\n        <script src="${SCRIPT}" />\n      </head>`,
      ),
    );
    expect(first.json.tags).toMatchSnapshot("next tags");

    const second = await init(root);
    expect(second.json).toMatchObject({
      changed: false,
      tags: { converted: [], notConverted: [] },
    });
  });

  it("astro: the stylesheet and the frame are converted, the preconnect hint is listed", async () => {
    freshSites();
    serveConfig(await config("astro"));
    const root = await copyTestSite("astro");
    const result = await init(root);
    expect(result.code).toBe(0);
    const page = await read(root, "src/pages/index.astro");
    expect(page).toContain('data-okc-href="https://fonts.googleapis.com/css2');
    // Plausible needs no consent in this configuration: its tag stays as it is.
    expect(page).toContain('src="https://plausible.io/js/script.js"');
    expect(page).not.toContain("text/plain");
    expect(page).toContain(
      'data-okc-src="https://player.vimeo.com/video/76979871"',
    );
    expect(result.json.tags).toMatchObject({
      converted: [{ element: "stylesheet" }, { element: "iframe" }],
      notConverted: [
        { element: "link", reason: "hint", services: ["google-fonts"] },
      ],
    });
  });

  it("converts nothing for a version that is not live yet: no runtime knows its services", async () => {
    const sites = freshSites();
    // The first publication is on its way or failed: the draft is used up, nothing is live.
    sites.push(fakeSite({ id: "site_7" }));
    const root = await copyTestSite("static");
    const result = await init(root);
    expect(result.json.tags).toMatchObject({
      configuration: "none",
      converted: [],
    });
    expect(await read(root, "index.html")).not.toContain("data-okc-service");
    expect(
      api.requests.filter((request) => request.path.includes("/versions/")),
    ).toEqual([]);
  });

  it("uses the published configuration when there is no draft", async () => {
    const sites = freshSites();
    sites.push(fakeSite({ id: "site_7", currentPublishedVersion: 3 }));
    const published = await config("static");
    api.on("GET /sites/:siteId/versions/:number", (request) => ({
      status: 200,
      body: {
        number: Number(request.params.number),
        status: "published",
        revision: 1,
        config: published,
      },
    }));
    const root = await copyTestSite("static");
    const result = await init(root);
    expect(result.json.tags).toMatchObject({
      configuration: "published",
      converted: [{ element: "script" }, { element: "iframe" }],
      deployAfterPublish: false,
    });
    expect(await read(root, "index.html")).toContain("data-okc-service");
  });

  it("changes no tag without a configuration", async () => {
    freshSites();
    const root = await copyTestSite("static");
    const before = await read(root, "index.html");
    const result = await runCli(["init", "--domain", "example.com"], {
      api,
      cwd: root,
      configDir: await makeTempDir("okc-config-"),
    });
    expect(result.code).toBe(0);
    expect(await read(root, "index.html")).toBe(
      before.replace("<head>", `<head>\n    <script src="${SCRIPT}"></script>`),
    );
  });

  it("leaves the tags of a service that needs no consent", async () => {
    freshSites();
    const body = await config("static");
    const services = body.services as { requiresConsent: boolean }[];
    for (const service of services) service.requiresConsent = false;
    serveConfig(body);
    const root = await copyTestSite("static");
    const result = await init(root);
    expect(result.json.tags).toMatchObject({ converted: [], notConverted: [] });
    expect(await read(root, "index.html")).not.toContain("data-okc-service");
  });
});
