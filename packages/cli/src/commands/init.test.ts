import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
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
  makeTempDir,
  type RunResult,
  runCli,
} from "../testing/run";

let api: MockApi;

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
  return runCli(["init", "--domain", "example.com", "--json", ...extra], {
    api,
    cwd,
    configDir: await makeTempDir("okc-config-"),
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

const PAGE = "<head>\n  <title>a</title>\n</head>\n";
const MANIFEST = '{"name":"my-shop"}';

/** A folder with a page and a package.json, which `init` must neither read nor change. */
async function project(): Promise<string> {
  const root = await makeTempDir();
  await write(root, { "package.json": MANIFEST, "index.html": PAGE });
  return root;
}

describe("init and the site", () => {
  it("creates the site and the project file, and prints the tag to add", async () => {
    freshSites();
    const root = await makeTempDir("okc-plain-");
    const first = await init(root, "--name", "Plain site");
    expect(first.code).toBe(0);
    expect(first.json).toMatchSnapshot("first run");
    expect(await read(root, ".okconsent.json")).toBe(
      `${JSON.stringify({ organizationId: ORGANIZATION, siteId: "site_1" }, null, 2)}\n`,
    );

    const second = await init(root, "--name", "Plain site");
    expect(second.code).toBe(0);
    expect(second.json).toMatchSnapshot("second run");
  });

  it("writes no file but the project file, reads no package.json, and accepts --no-install without effect", async () => {
    for (const extra of [[], ["--no-install"]]) {
      freshSites();
      const root = await project();
      const result = await init(root, ...extra);
      expect(result.code, extra.join(" ")).toBe(0);
      expect(result.stderr, extra.join(" ")).toBe("");
      expect(await readdir(root)).toEqual(
        expect.arrayContaining([
          ".okconsent.json",
          "index.html",
          "package.json",
        ]),
      );
      expect(await readdir(root)).toHaveLength(3);
      expect(await read(root, "index.html")).toBe(PAGE);
      expect(await read(root, "package.json")).toBe(MANIFEST);
      // A new site is named by the API from its first domain, not from the
      // folder or package.json's name.
      const post = api.requests.find((request) => request.method === "POST");
      expect(post?.path).toBe("/sites");
      expect(post?.body).toEqual({
        domains: ["example.com"],
        source: "cli",
      });
      expect(post?.headers.authorization).toBe("Bearer okc_test_key");
    }
  });

  it("links the site from a subfolder: named by its domain, the project file in it, the project's other files left unread", async () => {
    freshSites();
    const root = await makeTempDir();
    // Files that would break a reader: neither may change the result.
    await write(root, {
      "package.json": "{ not json",
      "shop/package.json": "\u0000\u0001 not json",
      "shop/index.html": PAGE,
    });
    const result = await runCli(
      ["init", "shop", "--domain", "example.com", "--json"],
      { api, cwd: root, configDir: await makeTempDir() },
    );
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.json).toMatchObject({
      site: { name: "example.com", created: true },
      projectFile: { path: ".okconsent.json", action: "created" },
    });
    expect(await read(root, "shop/.okconsent.json")).toBe(
      `${JSON.stringify({ organizationId: ORGANIZATION, siteId: "site_1" }, null, 2)}\n`,
    );
    expect(await stat(join(root, ".okconsent.json")).catch(() => null)).toBe(
      null,
    );
    expect((await readdir(join(root, "shop"))).sort()).toEqual([
      ".okconsent.json",
      "index.html",
      "package.json",
    ]);
    expect(await read(root, "shop/index.html")).toBe(PAGE);
  });

  it("prints the tag to add, the publish note and the setup guides", async () => {
    freshSites();
    const root = await project();
    const result = await runCli(["init", "--domain", "example.com"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.code).toBe(0);
    expect(result.stdout.split("\n")).toEqual([
      'Created site "example.com" (site_1).',
      "created   .okconsent.json",
      `Add <script src="${CDN}/s/site_1.js?src=cli"></script> as the first element of <head> on every page, without async or defer.`,
      `The script is served from ${CDN}/s/site_1.js after the site is published (\`okconsent publish\`; an owner has to approve).`,
      "Where to add it, and how to change the tags of services that need consent: https://okconsent.com/docs/",
      "",
    ]);
  });

  it("creates the site with the source --source names, and the tag carries it", async () => {
    freshSites();
    const root = await project();
    const result = await init(root, "--source", "skill");
    const post = api.requests.find((request) => request.method === "POST");
    expect(post?.body).toMatchObject({ source: "skill" });
    expect(result.json.snippet).toBe(
      `<script src="${CDN}/s/site_1.js?src=skill"></script>`,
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
    ).toEqual(["GET /sites/site_5", "GET /sites/site_5/install"]);
    expect(
      api.requests.find((request) => request.path.endsWith("/install"))?.query,
    ).toEqual({ source: "cli" });
  });

  it("writes no project file for a paused site", async () => {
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
    const result = await runCli(["init", "--site", "site_5", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "site_paused", details: { standing: "paused" } },
    });
    expect(await stat(join(root, ".okconsent.json")).catch(() => null)).toBe(
      null,
    );
  });

  it("needs a domain or a site when nothing is linked yet", async () => {
    freshSites();
    const root = await project();
    const result = await runCli(["init", "--json"], {
      api,
      cwd: root,
      configDir: await makeTempDir(),
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "domain_required" },
    });
  });

  it("fails in a directory that does not exist before it creates a site", async () => {
    freshSites();
    const root = await makeTempDir();
    const missing = join(root, "nowhere");
    const result = await runCli(
      ["init", missing, "--domain", "example.com", "--json"],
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
    const before = await read(root, ".okconsent.json");
    api.requests.length = 0;

    const result = await runCli(
      ["init", "--domain", "Other.Example", "--json"],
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
    expect(await read(root, ".okconsent.json")).toBe(before);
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
    ).toEqual(["GET /sites/site_1", "GET /sites/site_1/install"]);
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
});
