import { writeFileSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  fakeSite,
  type MockApi,
  type MockResponse,
  serveSites,
  startMockApi,
} from "../testing/mock-api";
import {
  cleanupTempDirs,
  copyFixture,
  makeTempDir,
  type RunResult,
  runCli,
} from "../testing/run";

let api: MockApi;
let configDir: string;

beforeAll(async () => {
  api = await startMockApi();
});
afterAll(async () => {
  await api.close();
});
beforeEach(async () => {
  configDir = await makeTempDir("okc-config-");
  api.requests.length = 0;
  serveSites(api, [fakeSite()]);
});
afterEach(cleanupTempDirs);

const APPROVAL_URL = "https://app.test/organizations/org_1/approvals/apr_1";

const approval = (status: string, status201 = false): MockResponse => ({
  status: status201 ? 201 : 200,
  body: {
    id: "apr_1",
    siteId: "site_1",
    kind: "remove-tool",
    status,
    payload: {},
    approvalUrl: APPROVAL_URL,
  },
});

const removeTools = (cwd: string, ...extra: string[]): Promise<RunResult> =>
  runCli(["remove-tools", "--site", "site_1", "--json", ...extra], {
    api,
    cwd,
    configDir,
  });

const read = (root: string, path: string) => readFile(join(root, path), "utf8");
const approvalRequests = () =>
  api.requests.filter((request) => request.path === "/approvals");

describe("remove-tools", () => {
  it("asks for the approval, changes nothing and exits 2 with the link until an owner approved", async () => {
    const root = await copyFixture("cookiebot");
    const before = await read(root, "index.html");
    api.on("POST /approvals", approval("pending", true));

    const result = await removeTools(root);
    expect(result.code).toBe(2);
    expect(result.json).toMatchObject({
      ok: false,
      command: "remove-tools",
      error: {
        code: "approval_required",
        details: {
          approvalId: "apr_1",
          kind: "remove-tool",
          approvalUrl: APPROVAL_URL,
          tools: ["cookiebot"],
        },
      },
    });
    expect(approvalRequests()).toHaveLength(1);
    expect(approvalRequests()[0]?.body).toEqual({
      siteId: "site_1",
      kind: "remove-tool",
      payload: { tools: ["cookiebot"], files: ["index.html", "privacy.html"] },
    });
    expect(await read(root, "index.html")).toBe(before);
    expect(await read(root, "privacy.html")).toContain("cd.js");
  });

  it("removes what was approved and reports what is left", async () => {
    const root = await copyFixture("vanilla-cookieconsent");
    await writeFile(
      join(root, "app.ts"),
      'import CookieConsent from "vanilla-cookieconsent";\n',
    );
    api.on("POST /approvals", approval("approved"));

    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      ok: true,
      command: "remove-tools",
      approval: { id: "apr_1", status: "approved" },
      removed: [{ path: "index.html", action: "edited" }],
      changed: true,
      consentTools: [
        {
          id: "vanilla-cookieconsent",
          edits: [
            { kind: "manual", file: "app.ts", line: 1 },
            { kind: "manual", file: "package.json", line: 6 },
          ],
        },
      ],
    });
    expect(await read(root, "index.html")).not.toContain("jsdelivr");
    expect(await read(root, "app.ts")).toContain("vanilla-cookieconsent");
    // app.ts still imports the package, so the dependency stays.
    expect(await read(root, "package.json")).toContain("vanilla-cookieconsent");
    // The payload named the automatic edits only.
    expect(approvalRequests()[0]?.body).toMatchObject({
      payload: {
        tools: ["vanilla-cookieconsent"],
        files: ["index.html"],
      },
    });
  });

  it("keeps the site's own code in the scripts it takes OneTrust and Usercentrics out of", async () => {
    const root = await copyFixture("owner-code");
    api.on("POST /approvals", approval("approved"));
    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      removed: [
        { path: "index.html", action: "edited" },
        { path: "privacy.html", action: "edited" },
      ],
      consentTools: [],
      changed: true,
    });
    expect(approvalRequests()[0]?.body).toMatchObject({
      payload: {
        tools: ["onetrust", "usercentrics"],
        files: ["index.html", "privacy.html"],
      },
    });
    const index = await read(root, "index.html");
    expect(index).not.toMatch(/OptanonWrapper|cookielaw/);
    expect(index).toContain('window.dataLayer.push({ event: "site-ready" });');
    expect(index).toContain(
      'document.documentElement.dataset.ownerCode = "ran";',
    );
    const privacy = await read(root, "privacy.html");
    expect(privacy).not.toMatch(/UC_UI|usercentrics/);
    expect(privacy).toContain('menu.dataset.ready = "yes";');
    expect(privacy).toContain(
      'document.documentElement.dataset.ownerCode = "ran";',
    );
  });

  it("takes the tool out of the site's own files, deletes its self-hosted copy and names every call that is left", async () => {
    const root = await copyFixture("own-files");
    const owner = {
      button: await read(root, "js/cookie-button.js"),
      typescript: await read(root, "src/cookie-settings.ts"),
    };
    api.on("POST /approvals", approval("approved"));
    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(approvalRequests()[0]?.body).toMatchObject({
      payload: {
        tools: ["vanilla-cookieconsent"],
        files: [
          "assets/vendor/cookieconsent/cookieconsent.umd.js",
          "index.html",
          "js/cookieconsent-config.js",
          "js/site.js",
        ],
      },
    });
    expect(result.json).toMatchObject({
      removed: [
        {
          path: "assets/vendor/cookieconsent/cookieconsent.umd.js",
          action: "deleted",
        },
        { path: "index.html", action: "edited" },
        { path: "js/cookieconsent-config.js", action: "edited" },
        { path: "js/site.js", action: "edited" },
      ],
      changed: true,
    });
    const [left] = result.json.consentTools as {
      id: string;
      edits: Record<string, unknown>[];
    }[];
    expect(left?.id).toBe("vanilla-cookieconsent");
    expect(left?.edits).toEqual([
      expect.objectContaining({
        kind: "manual",
        file: "js/cookie-button.js",
        line: 3,
        lines: { start: 3, end: 3 },
        automatic: false,
        matched: "CookieConsent",
      }),
      expect.objectContaining({
        kind: "manual",
        file: "src/cookie-settings.ts",
        line: 9,
        lines: { start: 9, end: 9 },
        automatic: false,
        matched: "CookieConsent",
      }),
    ]);

    await expect(
      stat(join(root, "assets/vendor/cookieconsent/cookieconsent.umd.js")),
    ).rejects.toThrow();
    const index = await read(root, "index.html");
    expect(index).not.toContain("cookieconsent.umd.js");
    expect(index).toContain('<script src="js/site.js"></script>');
    // The tool's preferences button opens OKConsent's settings now.
    expect(index).toContain(
      '<button data-okc-open type="button" id="cookie-preferences" data-cc="show-preferencesModal">',
    );
    expect(await read(root, "js/cookieconsent-config.js")).toBe("");
    const site = await read(root, "js/site.js");
    expect(site).not.toContain("CookieConsent");
    expect(site).toContain(
      'document.documentElement.dataset.ownerCode = "ran";',
    );
    expect(site).toContain('window.dataLayer.push({ event: "site-ready" });');
    expect(await read(root, "js/cookie-button.js")).toBe(owner.button);
    expect(await read(root, "src/cookie-settings.ts")).toBe(owner.typescript);
  });

  it("removes Complianz's plugin folder after the approval", async () => {
    const root = await copyFixture("complianz");
    api.on("POST /approvals", approval("approved"));
    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json.consentTools).toEqual([]);
    await expect(
      stat(join(root, "wp-content/plugins/complianz-gdpr")),
    ).rejects.toThrow();
    expect(
      await stat(join(root, "wp-content/plugins/hello-fixture/hello.php")),
    ).toBeTruthy();
  });

  it("does nothing when the owner rejected", async () => {
    const root = await copyFixture("cookiebot");
    const before = await read(root, "index.html");
    api.on("POST /approvals", approval("rejected"));
    const result = await removeTools(root);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "approval_rejected" },
    });
    expect(await read(root, "index.html")).toBe(before);
  });

  it("leaves a tool that showed up after the approval for its own approval", async () => {
    const root = await copyFixture("cookiebot");
    const late = '<script src="https://app.termly.io/embed.min.js"></script>\n';
    api.on("POST /approvals", () => {
      // Appears while the owner decides: not part of what was approved.
      writeFileSync(join(root, "late.html"), late);
      return approval("approved");
    });

    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json.removed).toEqual([
      { path: "index.html", action: "edited" },
      { path: "privacy.html", action: "edited" },
    ]);
    expect(await read(root, "late.html")).toBe(late);
    expect(result.json.consentTools).toMatchObject([
      { id: "termly", files: ["late.html"] },
    ]);
  });

  it("keeps a self-hosted copy that a page added after the approval still loads", async () => {
    const root = await makeTempDir();
    await writeFile(
      join(root, "index.html"),
      '<script src="/klaro.min.js"></script>\n',
    );
    await writeFile(join(root, "klaro.min.js"), "/* Klaro */\n");
    const late = '<script src="/klaro.min.js"></script>\n';
    api.on("POST /approvals", () => {
      writeFileSync(join(root, "late.html"), late);
      return approval("approved");
    });

    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(approvalRequests()[0]?.body).toMatchObject({
      payload: { tools: ["klaro"], files: ["index.html", "klaro.min.js"] },
    });
    expect(result.json.removed).toEqual([
      { path: "index.html", action: "edited" },
    ]);
    expect(await read(root, "klaro.min.js")).toBe("/* Klaro */\n");
    expect(await read(root, "late.html")).toBe(late);
  });

  it("asks for nothing when there is nothing to remove", async () => {
    const root = await makeTempDir();
    await writeFile(join(root, "index.html"), "<head></head>\n");
    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      ok: true,
      consentTools: [],
      removed: [],
      changed: false,
    });
    expect(api.requests).toEqual([]);
  });

  it("asks for nothing when only manual work is left", async () => {
    const root = await makeTempDir();
    await writeFile(join(root, "app.ts"), "klaro.show();\nvar klaroConfig;\n");
    const result = await removeTools(root);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ changed: false, removed: [] });
    expect(result.json.consentTools).toHaveLength(1);
    expect(api.requests).toEqual([]);
  });
});
