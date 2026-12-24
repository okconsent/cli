import { readFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { UNHELD_ADVICE } from "@okconsent/schema/holding";
import { addTrackerService } from "@okconsent/schema/tracker";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { retryCommand } from "./commands/owner-wait";
import {
  apiError,
  fakeSite,
  fakeStatus,
  type MockApi,
  ORGANIZATION,
  serveSites,
  serveStatus,
  startMockApi,
} from "./testing/mock-api";
import { API_KEY, cleanupTempDirs, makeTempDir, runCli } from "./testing/run";

let api: MockApi;
let cwd: string;
let configDir: string;

beforeAll(async () => {
  api = await startMockApi();
});
afterAll(async () => {
  await api.close();
});
beforeEach(async () => {
  cwd = await makeTempDir();
  configDir = await makeTempDir("okc-config-");
  await writeFile(
    join(cwd, ".okconsent.json"),
    JSON.stringify({ organizationId: ORGANIZATION, siteId: "site_1" }),
  );
  api.requests.length = 0;
  serveSites(api, [fakeSite()]);
});
afterEach(cleanupTempDirs);

const cli = (
  argv: string[],
  extra: Partial<Parameters<typeof runCli>[1]> = {},
) => runCli(argv, { api, cwd, configDir, ...extra });

const requestLines = () =>
  api.requests.map((request) => `${request.method} ${request.path}`);

/** JSON with the mock API's address replaced, so snapshots do not change with its port. */
const withApiPlaceholder = (value: unknown) =>
  JSON.parse(JSON.stringify(value).split(api.url).join("<api>"));

/** Findings as the scanner's report stores them: technical facts first, then legal assessments. */
const FINDINGS = [
  {
    id: "service-before-consent:google-analytics",
    rule: "service-before-consent",
    kind: "technical",
    severity: "warning",
    title: "Google Analytics 4 loads before consent",
    detail: "gtag.js was requested on the first visit",
    recommendation: "Block it until the visitor accepts analytics",
    evidence: {
      pages: [],
      states: [],
      items: [],
      omittedItems: 0,
      screenshots: [],
    },
  },
  {
    id: "cookies",
    rule: "cookies",
    kind: "technical",
    severity: "info",
    title: "Cookies",
    detail: "2 cookies set",
    evidence: {
      pages: [],
      states: [],
      items: [],
      omittedItems: 0,
      screenshots: [],
    },
  },
  {
    id: "consent-before-processing",
    rule: "consent-before-processing",
    kind: "legal-assessment",
    severity: "warning",
    title: "Analytics may need prior consent",
    detail: "Opinion based on the observed request",
    recommendation: "Ask a lawyer to confirm",
    requirements: ["L1", "L2"],
    evidence: {
      pages: [],
      states: [],
      items: [],
      omittedItems: 0,
      screenshots: [],
    },
  },
];

const NOTES = ["Client-side navigation was not observed."];

const scanOf = (
  type: "discovery" | "verification",
  status: "queued" | "running" | "done" | "failed",
  error: string | null = null,
) => ({
  id: "scan_1",
  siteId: "site_1",
  type,
  status,
  options: {},
  error,
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: null,
  finishedAt: status === "done" ? "2026-01-01T00:01:00.000Z" : null,
});

/** What `status` reads for a site that has no draft, approvals or scans yet. */
function serveEmptySite() {
  api.on(
    "GET /sites/:siteId/draft",
    apiError(404, "not_found", "Draft not found"),
  );
  api.on("GET /approvals", { status: 200, body: { approvals: [] } });
  api.on("GET /sites/:siteId/scans", { status: 200, body: { scans: [] } });
  api.on("GET /sites/:siteId/bundles", { status: 200, body: { bundles: [] } });
}

const bundleOf = (
  status: "pending" | "live" | "superseded" | "failed",
  extra: Record<string, unknown> = {},
) => ({
  id: "bun_1",
  siteId: "site_1",
  number: 1,
  kind: "publish",
  status,
  configVersionNumber: 3,
  revision: 4,
  configHash: "abc",
  runtimeVersion: "0.0.0",
  path: status === "pending" ? null : "b/site_1/0123456789abcdef.js",
  error: null,
  warning: null,
  createdAt: "2026-01-02T00:00:00.000Z",
  liveAt: status === "live" ? "2026-01-02T00:00:20.000Z" : null,
  ...extra,
});

/** A scan that is running on the first poll and done on the second. */
function serveScan(
  type: "discovery" | "verification",
  findings: Record<string, unknown>[] = FINDINGS,
  unheld: string[] = [],
) {
  let polls = 0;
  api.on("POST /sites/:siteId/scans", {
    status: 201,
    body: scanOf(type, "queued"),
  });
  api.on("GET /sites/:siteId/scans/:scanId", () => ({
    status: 200,
    body: scanOf(type, ++polls < 2 ? "running" : "done"),
  }));
  api.on("GET /sites/:siteId/scans/:scanId/findings", {
    status: 200,
    body: { scanId: "scan_1", findings, unheld },
  });
  api.on("GET /sites/:siteId/scans/:scanId/result", {
    status: 200,
    body: {
      scanId: "scan_1",
      result: { version: 1, findingsReport: { notes: NOTES } },
    },
  });
  serveStatus(
    api,
    fakeStatus({
      checked: findings.some(
        (finding) =>
          finding.kind === "technical" && finding.severity === "problem",
      )
        ? "problems"
        : "passed",
    }),
  );
}

describe("login", () => {
  const withoutEnv = {
    OKCONSENT_API_KEY: undefined,
    OKCONSENT_ORGANIZATION: undefined,
  };
  const START = {
    requestId: "req_secret_1",
    code: "WDJB-MJHT",
    url: "https://app.test/connect?code=WDJB-MJHT",
    expiresAt: "2026-12-21T15:57:00.000Z",
    interval: 5,
  };
  /** The start's answer with what the API stored; the config file keeps a waiting sign-in as exactly this. */
  const startAnswer = () => ({
    ...START,
    organizationId: null,
    apiUrl: api.url,
  });

  it("checks the key, stores it for the user only and never prints it", async () => {
    const result = await cli(["login", "--json"], {
      env: { ...withoutEnv, OKCONSENT_API_KEY: "okc_from_env" },
    });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain("okc_from_env");
    expect({
      ...result.json,
      apiUrl: result.json.apiUrl === api.url ? "<api>" : result.json.apiUrl,
      configPath: String(result.json.configPath).replace(configDir, "<config>"),
    }).toMatchSnapshot();

    const path = join(configDir, "config.json");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(configDir)).mode & 0o777).toBe(0o700);
    expect(api.requests[0]?.headers.authorization).toBe("Bearer okc_from_env");
  });

  it("takes the key from --api-key and learns the organization from the API", async () => {
    expect(
      (await cli(["login", "--api-key", "okc_flag"], { env: withoutEnv })).code,
    ).toBe(0);
    expect(requestLines()).toEqual(["GET /v1/api-key", "GET /"]);
    expect(api.requests[0]?.headers.authorization).toBe("Bearer okc_flag");
    expect(
      JSON.parse(await readFile(join(configDir, "config.json"), "utf8")),
    ).toEqual({
      apiKey: "okc_flag",
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("keeps --organization as a check against the key", async () => {
    const same = await cli(
      ["login", "--api-key", "okc_flag", "--organization", ORGANIZATION],
      { env: withoutEnv },
    );
    expect(same.code).toBe(0);

    const other = await cli(
      [
        "login",
        "--api-key",
        "okc_flag",
        "--organization",
        "org_other",
        "--json",
      ],
      { env: withoutEnv },
    );
    expect(other.code).toBe(1);
    expect(other.json).toMatchObject({
      error: {
        code: "organization_mismatch",
        details: { organizationId: ORGANIZATION },
      },
    });
  });

  it("starts a browser sign-in and returns at once with --json, saving the waiting request", async () => {
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    const sleeps: number[] = [];
    const result = await cli(["login", "--json"], {
      env: withoutEnv,
      terminal: true,
      sleeps,
    });
    expect(result.code).toBe(2);
    expect(withApiPlaceholder(result.json)).toMatchSnapshot();
    expect(result.json).toMatchObject({
      ok: false,
      command: "login",
      error: {
        code: "sign_in_pending",
        details: {
          url: START.url,
          code: START.code,
          expiresAt: START.expiresAt,
          next: "okconsent login",
        },
      },
    });
    expect(sleeps).toEqual([]);
    expect(result.stdout).not.toContain(START.requestId);
    expect(result.stderr).toBe("");
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(
      JSON.parse(await readFile(join(configDir, "config.json"), "utf8")),
    ).toEqual({ signIn: startAnswer() });
    expect((await stat(join(configDir, "config.json"))).mode & 0o777).toBe(
      0o600,
    );
  });

  it("starts a browser sign-in without a terminal and prints the link and code", async () => {
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    const result = await cli(["login"], { env: withoutEnv });
    expect(result.code).toBe(2);
    expect(result.stdout).toContain(START.url);
    expect(result.stdout).toContain(START.code);
    expect(result.stdout).toContain("okconsent login");
    expect(result.stdout).not.toContain(START.requestId);
    expect(result.stderr).toBe("");
  });

  it("stops when a stored key works, unless --new starts a new sign-in", async () => {
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({
        apiKey: API_KEY,
        organizationId: ORGANIZATION,
        apiUrl: api.url,
      }),
    );
    const storedText = await cli(["login"], { env: withoutEnv });
    expect(storedText.code).toBe(0);
    expect(storedText.stdout).toBe(
      'Already signed in to Test organization (org_1) as "agent".\nRun `okconsent login --new` to sign in again, for another organization.\n',
    );
    expect(storedText.stdout).not.toContain(API_KEY);

    api.requests.length = 0;
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    const fresh = await cli(["login", "--new", "--json"], {
      env: withoutEnv,
    });
    expect(fresh.code).toBe(2);
    expect(fresh.json).toMatchObject({
      error: {
        code: "sign_in_pending",
        details: { next: "okconsent login" },
      },
    });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(
      JSON.parse(await readFile(join(configDir, "config.json"), "utf8")),
    ).toEqual({
      apiKey: API_KEY,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
      signIn: startAnswer(),
    });
  });

  it("starts a new sign-in when the stored key no longer works", async () => {
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({
        apiKey: "okc_expired",
        organizationId: ORGANIZATION,
        apiUrl: api.url,
      }),
    );
    api.on(
      "GET /v1/api-key",
      apiError(401, "unauthenticated", "Invalid API key"),
    );
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    const result = await cli(["login", "--json"], { env: withoutEnv });
    expect(result.code).toBe(2);
    expect(result.json).toMatchObject({
      error: { code: "sign_in_pending" },
    });
    expect(requestLines()).toEqual([
      "GET /v1/api-key",
      "POST /v1/agent-sign-in",
    ]);
  });

  it("stores a collected key and organization for the user only and prints its name", async () => {
    const collected = {
      key: "okc_collected_secret",
      name: "AI agent (connected on 21 Dec)",
      organizationId: ORGANIZATION,
      expiresAt: "2027-03-21T00:00:00.000Z",
    };
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({ signIn: startAnswer() }),
    );
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: collected });
    const result = await cli(["login", "--json"], { env: withoutEnv });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain(collected.key);
    expect(result.stdout).not.toContain(START.requestId);
    expect({
      ...result.json,
      apiUrl: result.json.apiUrl === api.url ? "<api>" : result.json.apiUrl,
      configPath: String(result.json.configPath).replace(configDir, "<config>"),
    }).toMatchSnapshot();
    expect(result.json).toMatchObject({
      ok: true,
      command: "login",
      organization: { id: ORGANIZATION, name: "Test organization" },
      apiKey: { name: collected.name, expiresAt: collected.expiresAt },
    });
    expect(
      JSON.parse(await readFile(join(configDir, "config.json"), "utf8")),
    ).toEqual({
      apiKey: collected.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
    expect((await stat(join(configDir, "config.json"))).mode & 0o777).toBe(
      0o600,
    );
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in/collect", "GET /"]);
  });

  it("rejects a key the API does not accept", async () => {
    api.on(
      "GET /v1/api-key",
      apiError(401, "unauthenticated", "Invalid API key"),
    );
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "unauthenticated" } });
    expect((result.json.error as { message: string }).message).toContain(
      "OKCONSENT_API_KEY",
    );
    await expect(stat(join(configDir, "config.json"))).rejects.toThrow();
  });

  it("names where a refused key came from", async () => {
    api.on(
      "GET /v1/api-key",
      apiError(401, "unauthenticated", "Invalid API key"),
    );
    const fromEnv = await cli(["login", "--json"]);
    expect(fromEnv.json).toMatchObject({
      error: { code: "unauthenticated" },
    });
    expect((fromEnv.json.error as { message: string }).message).toBe(
      "No access to OKConsent. The API rejected the key in OKCONSENT_API_KEY. Fix or unset that variable before running `okconsent login`, then send the owner the link it prints.",
    );
    const fromFlag = await cli(["login", "--api-key", "okc_flag", "--json"], {
      env: withoutEnv,
    });
    expect(fromFlag.json).toMatchObject({
      error: {
        code: "unauthenticated",
        message: expect.stringContaining("--api-key"),
      },
    });

    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({
        apiKey: "okc_stored",
        organizationId: ORGANIZATION,
        apiUrl: api.url,
      }),
    );
    api.on("GET /sites/:siteId", apiError(401, "unauthenticated", "No access"));
    const fromStore = await cli(["status", "--json"], { env: withoutEnv });
    expect(fromStore.json).toMatchObject({
      error: {
        code: "unauthenticated",
        message: expect.stringContaining("stored key"),
      },
    });
    expect((fromStore.json.error as { message: string }).message).toContain(
      "okconsent login",
    );
  });

  it("is used by later commands, and the environment variable overrides it", async () => {
    serveEmptySite();
    await cli(["login"]);
    const env = {
      OKCONSENT_API_KEY: undefined,
      OKCONSENT_ORGANIZATION: undefined,
    };
    api.requests.length = 0;
    expect((await cli(["status"], { env })).code).toBe(0);
    expect(api.requests[0]?.headers.authorization).toBe(`Bearer ${API_KEY}`);

    api.requests.length = 0;
    await cli(["status"], {
      env: { ...env, OKCONSENT_API_KEY: "okc_override" },
    });
    expect(api.requests[0]?.headers.authorization).toBe("Bearer okc_override");
  });

  it("asks the API for the organization when only a key is known", async () => {
    serveEmptySite();
    const result = await cli(["status", "--json"], {
      env: { OKCONSENT_ORGANIZATION: undefined },
    });
    expect(result.code).toBe(0);
    expect(requestLines()[0]).toBe("GET /v1/api-key");
    expect(requestLines()).toContain("GET /sites/site_1");
  });
});

describe("scan", () => {
  beforeEach(() => {
    api.on("GET /sites/:siteId/proposal", {
      status: 200,
      body: {
        scanId: "scan_1",
        config: {
          services: [{ id: "google-analytics" }, { id: "meta-pixel" }],
        },
        pending: [{ kind: "candidate", id: "first-party-tracker" }],
        complianceWarnings: [],
      },
    });
  });

  it("starts a discovery scan, waits for it and prints findings and proposal", async () => {
    serveScan("discovery");
    const sleeps: number[] = [];
    const result = await cli(["scan", "--json", "--max-pages", "5"], {
      sleeps,
    });
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    expect(sleeps).toEqual([1000, 1000]);
    const start = api.requests.find((request) => request.method === "POST");
    expect(start?.body).toEqual({
      type: "discovery",
      options: { maxPages: 5 },
    });
    expect(start?.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("creates a draft from the proposal on request, once", async () => {
    serveScan("discovery");
    let existing: { number: number } | null = null;
    api.on("GET /sites/:siteId/draft", () =>
      existing
        ? { status: 200, body: existing }
        : apiError(404, "not_found", "Draft not found"),
    );
    api.on("POST /sites/:siteId/draft", () => {
      existing = { number: 3 };
      return { status: 201, body: { number: 3, status: "draft", revision: 1 } };
    });

    const first = await cli(["scan", "--create-draft", "--json"]);
    expect(first.json.draft).toEqual({ number: 3, created: true });
    const post = api.requests.find(
      (r) => r.method === "POST" && r.path.endsWith("/draft"),
    );
    expect(post?.body).toEqual({ fromProposal: true });

    serveScan("discovery");
    const second = await cli(["scan", "--create-draft", "--json"]);
    expect(second.json.draft).toEqual({ number: 3, created: false });
  });

  it("says it created the draft without naming the proposal it came from", async () => {
    serveScan("discovery");
    let existing: { number: number } | null = null;
    api.on("GET /sites/:siteId/draft", () =>
      existing
        ? { status: 200, body: existing }
        : apiError(404, "not_found", "Draft not found"),
    );
    api.on("POST /sites/:siteId/draft", () => {
      existing = { number: 3 };
      return { status: 201, body: { number: 3, status: "draft", revision: 1 } };
    });

    const first = await cli(["scan", "--create-draft"]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("Created draft 3.");
    expect(first.stdout).not.toContain("from the proposal");

    serveScan("discovery");
    const second = await cli(["scan", "--create-draft"]);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("Draft 3 exists already; left unchanged.");
  });

  it("exits 2 with the link when the draft needs an owner's approval of an uncertain item", async () => {
    serveScan("discovery");
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on(
      "POST /sites/:siteId/draft",
      apiError(409, "approval_required", "An owner has to approve", {
        approvalId: "apr_2",
        kind: "uncertain-classification",
        approvalUrl: "https://app.test/organizations/org_1/approvals/apr_2",
      }),
    );
    const result = await cli(["scan", "--create-draft", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json).toMatchObject({
      ok: false,
      error: {
        code: "approval_required",
        details: {
          approvalId: "apr_2",
          kind: "uncertain-classification",
          approvalUrl: "https://app.test/organizations/org_1/approvals/apr_2",
        },
      },
    });
  });

  it("exits 1 and names each field and limit when the draft is over the configuration size limits", async () => {
    const issues = [
      {
        path: "config.services",
        message: "must contain at most 200 services",
      },
      {
        path: "config.texts.en.description",
        message: "must be at most 1000 characters",
      },
    ];
    const refused = apiError(
      400,
      "validation_error",
      "Configuration is not valid",
      { issues },
    );
    serveScan("discovery");
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("POST /sites/:siteId/draft", refused);

    const json = await cli(["scan", "--create-draft", "--json"]);
    expect(json.code).toBe(1);
    expect(json.json).toMatchObject({
      ok: false,
      error: { code: "validation_error", details: { issues } },
    });
  });

  it("returns right away with --no-wait", async () => {
    serveScan("discovery");
    const result = await cli(["scan", "--no-wait", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      scan: { id: "scan_1", status: "queued" },
    });
    expect(requestLines()).toEqual(["POST /sites/site_1/scans"]);
  });

  it("exits 1 when the scan fails", async () => {
    api.on("POST /sites/:siteId/scans", {
      status: 201,
      body: scanOf("discovery", "queued"),
    });
    api.on("GET /sites/:siteId/scans/:scanId", {
      status: 200,
      body: scanOf("discovery", "failed", "unreachable"),
    });
    const result = await cli(["scan", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "scan_failed" },
    });
  });

  it("exits 1 when the scan does not finish in time, without waiting for real", async () => {
    api.on("POST /sites/:siteId/scans", {
      status: 201,
      body: scanOf("discovery", "queued"),
    });
    api.on("GET /sites/:siteId/scans/:scanId", {
      status: 200,
      body: scanOf("discovery", "queued"),
    });
    const sleeps: number[] = [];
    const result = await cli(["scan", "--timeout", "3", "--json"], { sleeps });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: {
        code: "scan_timeout",
        details: { scanId: "scan_1", status: "queued" },
      },
    });
    expect(sleeps).toEqual([1000, 1000, 1000]);
  });
});

describe("verify", () => {
  it("passes with exit 0 when no fact is a problem, whatever the legal assessments say", async () => {
    serveScan("verification");
    const result = await cli([
      "verify",
      "--url",
      "http://localhost:4101/",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    const start = api.requests.find((request) => request.method === "POST");
    expect(start?.body).toEqual({
      type: "verification",
      options: { url: "http://localhost:4101/" },
    });
  });

  it("fails on its own finding even when the API's status says the site passed on a harmless answer", async () => {
    serveScan("verification", [
      {
        kind: "technical",
        severity: "problem",
        title: "A tracker the owner marked harmless",
        detail: "It loads before consent; the owner holds it harmless.",
      },
    ]);
    serveStatus(api, fakeStatus({ checked: "passed" }));
    const result = await cli(["verify", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      passed: false,
      status: { state: "done", checked: "passed" },
      summary: { technical: { problem: 1 } },
    });
    const text = await cli(["verify"]);
    expect(text.stdout).toContain("Site status: done, check passed");
  });

  it("fails with exit 1 and the findings when there is a problem", async () => {
    serveScan("verification", [
      {
        kind: "technical",
        severity: "problem",
        title: "Runtime is not first",
        detail: "A tracker loads before the script",
      },
      ...FINDINGS.filter((finding) => finding.kind === "legal-assessment"),
    ]);
    const result = await cli(["verify", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      passed: false,
      url: "https://example.com",
      summary: {
        technical: { problem: 1 },
        legalAssessments: { warning: 1 },
      },
    });
  });

  it("names the services the script holds nothing of, with what to do instead of their findings' recommendation", async () => {
    // Siteimprove, known by its cookies alone: adding it to the configuration
    // does not hold it, so its tag changes too (as the dashboard's hand-off says).
    serveScan(
      "verification",
      [
        {
          kind: "technical",
          severity: "problem",
          title: "Activity before consent",
          detail: "Siteimprove set a cookie before consent.",
          recommendation:
            "Add the missing services to the configuration, and make OKConsent's script the first script on the page.",
        },
      ],
      ["siteimprove"],
    );
    const result = await cli(["verify", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      unheld: ["siteimprove"],
      unheldAdvice: UNHELD_ADVICE,
    });
  });

  it("says whether the service found the site's script on the domain, and whether scheduled scans run", async () => {
    serveScan("verification");
    serveSites(api, [
      fakeSite({
        status: "live",
        domainVerification: {
          status: "verified",
          verifiedAt: "2026-01-03T00:00:00.000Z",
          hosts: [
            { host: "example.com", verifiedAt: "2026-01-03T00:00:00.000Z" },
          ],
        },
        scheduledScans: { status: "active", reason: null, message: null },
      }),
    ]);
    const verified = await cli(["verify", "--json"]);
    expect(verified.json).toMatchObject({
      domainVerification: { status: "verified" },
      scheduledScans: { status: "active" },
    });
  });

  it("asks for a url when the domain is localhost", async () => {
    serveSites(api, [fakeSite({ domains: ["localhost"] })]);
    const result = await cli(["verify", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "url_required" } });
  });
});

describe("a limit that clears with time", () => {
  const limited = () =>
    apiError(
      429,
      "rate_limited",
      "This organization started 50 scans in the last 24 hours; try again later",
      { limit: 50, window: "24h", retryAfterSeconds: 10_800 },
    );

  it("says when to try again in the details for --json", async () => {
    api.on("POST /sites/:siteId/scans", limited());
    const json = await cli(["scan", "--json"]);
    expect(json.code).toBe(1);
    expect(json.json).toMatchObject({
      ok: false,
      error: {
        code: "rate_limited",
        details: { limit: 50, window: "24h", retryAfterSeconds: 10_800 },
      },
    });
  });
});

describe("a limit of the organization's plan", () => {
  it("keeps the API's details for --json", async () => {
    api.on(
      "POST /sites/:siteId/scans",
      apiError(
        403,
        "plan_limit",
        "The free plan includes one manual scan per month after the setup scan, and this month's is used. It starts again on 2026-11-01. Upgrade the plan for more.",
        {
          plan: "free",
          limit: 1,
          resource: "discovery_scans",
          window: "month",
          resetsAt: "2026-11-01T00:00:00.000Z",
        },
      ),
    );
    const json = await cli(["scan", "--json"]);
    expect(json.code).toBe(1);
    expect(json.json).toMatchObject({
      ok: false,
      error: {
        code: "plan_limit",
        details: { plan: "free", resource: "discovery_scans" },
      },
    });
  });
});

describe("status", () => {
  it("collects site, draft, approvals and the latest findings", async () => {
    serveSites(api, [fakeSite({ status: "live", currentPublishedVersion: 2 })]);
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: { number: 3, status: "draft", revision: 4 },
    });
    api.on("GET /approvals", {
      status: 200,
      body: {
        approvals: [
          {
            id: "apr_1",
            siteId: "site_1",
            kind: "publish-live",
            status: "pending",
            createdAt: "2026-01-02T00:00:00.000Z",
            approvalUrl: "https://app.test/organizations/org_1/approvals/apr_1",
          },
        ],
      },
    });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: {
        bundles: [bundleOf("pending", { number: 2, configVersionNumber: 3 })],
      },
    });
    api.on("GET /sites/:siteId/scans", {
      status: 200,
      body: { scans: [scanOf("verification", "done")] },
    });
    api.on("GET /sites/:siteId/scans/:scanId/findings", {
      status: 200,
      body: { scanId: "scan_1", findings: FINDINGS },
    });

    const result = await cli(["status", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    const approvals = api.requests.find(
      (request) => request.path === "/approvals",
    );
    expect(approvals?.query).toEqual({ siteId: "site_1", status: "pending" });
  });

  it("carries the API's one status and counts in JSON and prints them as lines", async () => {
    const status = fakeStatus({
      state: "attention",
      actor: "owner",
      counts: {
        ...fakeStatus().counts,
        total: 1,
        attention: 1,
      },
      points: [
        {
          kind: "approval",
          subject: "apr_1",
          actor: "owner",
          stage: "attention",
        },
      ],
    });
    serveStatus(api, status);
    serveEmptySite();

    const result = await cli(["status", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json.status).toEqual(status);
    const text = await cli(["status"]);
    expect(text.stdout).toContain(
      "Site status: attention, check passed; next: owner",
    );
    expect(text.stdout).toContain(
      "Open points: 1 (1 need attention, 0 can wait, 0 in setup, 0 to settle, 0 owner decisions)",
    );
  });

  it("names the version that is live, and a later one that failed as the latest publication", async () => {
    serveSites(api, [fakeSite({ status: "live", currentPublishedVersion: 2 })]);
    serveEmptySite();
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: {
        bundles: [
          bundleOf("failed", {
            number: 3,
            configVersionNumber: 3,
            error: "upload failed",
          }),
        ],
      },
    });
    expect((await cli(["status", "--json"])).json).toMatchObject({
      site: { status: "live", publishedVersion: 2 },
      bundle: { status: "failed" },
    });
  });

  it("says a site whose first publication runs is a draft with nothing published", async () => {
    serveSites(api, [fakeSite()]);
    serveEmptySite();
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("pending", { configVersionNumber: 1 })] },
    });
    expect((await cli(["status", "--json"])).json).toMatchObject({
      site: { status: "draft", publishedVersion: null },
    });
  });

  it("says a paused site is paused", async () => {
    serveSites(api, [
      fakeSite({ status: "live", paused: true, currentPublishedVersion: 3 }),
    ]);
    serveEmptySite();
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("live")] },
    });
    const json = await cli(["status", "--json"]);
    expect(json.code).toBe(0);
    expect(json.json).toMatchObject({
      site: { status: "live", paused: true },
      bundle: { status: "live" },
    });
  });

  it("works for a site with nothing yet", async () => {
    serveEmptySite();
    const result = await cli(["status", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      draft: null,
      approvals: [],
      latestScan: null,
    });
  });
});

describe("publish", () => {
  // As the API answers: queued, so the site still names what is live.
  const published = {
    site: fakeSite({ status: "live", currentPublishedVersion: 2 }),
    version: { number: 3, status: "published", revision: 4 },
    bundle: bundleOf("pending"),
  };
  const siteOnVersion = (version: number) =>
    serveSites(api, [
      fakeSite({ status: "live", currentPublishedVersion: version }),
    ]);

  /** The worker makes the bundle live on the second look. */
  function serveBundles(final: ReturnType<typeof bundleOf>) {
    let looks = 0;
    api.on("GET /sites/:siteId/bundles", () => ({
      status: 200,
      body: { bundles: [++looks < 2 ? bundleOf("pending") : final] },
    }));
  }

  beforeEach(() => {
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: { number: 3, status: "draft", revision: 4 },
    });
    serveBundles(bundleOf("live"));
    // The worker has made the bundle live by the time the command looks.
    siteOnVersion(3);
  });

  it("publishes the current draft and waits until the bundle is live", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    expect(sleeps).toEqual([1000, 1000]);
    expect(api.requests.find((r) => r.method === "POST")?.body).toEqual({
      version: 3,
    });
  });

  it("publishes a configuration with compliance warnings and reports them", async () => {
    const warning = {
      code: "necessary-custom-service",
      path: "services.2.category",
      message: 'The custom service "Our chat" is set to necessary.',
    };
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: {
        ...published,
        version: { ...published.version, complianceWarnings: [warning] },
      },
    });
    const result = await cli(["publish", "--json"], { sleeps: [] });
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ warnings: [warning] });
  });

  it("passes on the warning that a banner without its floating button needs the footer link, in the JSON and as a line of the text", async () => {
    const footerLinkWarning =
      'The banner shows no button to change the choice later. Put this link in the footer of every page, or visitors cannot change or withdraw their consent: <a href="#" data-okc-open>Cookie settings</a>';
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: {
        ...published,
        version: { ...published.version, footerLinkWarning },
      },
    });
    const json = await cli(["publish", "--json"], { sleeps: [] });
    expect(json.json).toMatchObject({ footerLinkWarning });
    const text = await cli(["publish"], { sleeps: [] });
    expect(text.stdout.split("\n")).toContain(footerLinkWarning);
  });

  it("returns at once with --no-wait and reports the pending bundle", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--no-wait", "--json"], { sleeps });
    expect(result.code).toBe(0);
    // What is live until the bundle is; the version on its way is `version`.
    expect(result.json).toMatchObject({
      bundle: { status: "pending" },
      site: { status: "live", publishedVersion: 2 },
      version: { number: 3 },
    });
    expect(sleeps).toEqual([]);
    expect(requestLines()).not.toContain("GET /sites/site_1/bundles");
  });

  it("says nothing is published yet with --no-wait on a first publication", async () => {
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: { ...published, site: fakeSite() },
    });
    const result = await cli(["publish", "--no-wait", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { status: "draft", publishedVersion: null },
      version: { number: 3 },
    });
  });

  it("reports the version that went live once it waited, not what the request answered", async () => {
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: { ...published, site: fakeSite() },
    });
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { status: "live", publishedVersion: 3 },
      version: { number: 3 },
      bundle: { status: "live" },
    });
  });

  it("does not poll when the bundle is live already", async () => {
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: { ...published, bundle: bundleOf("live") },
    });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(sleeps).toEqual([]);
  });

  it("exits 1 when the bundle fails, with the reason", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    serveBundles(bundleOf("failed", { error: "upload failed" }));
    // It stays on the version that is live.
    siteOnVersion(2);
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchSnapshot();
  });

  it("exits 1 when a later publication overtakes the bundle, but not after it went live", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    serveBundles(bundleOf("superseded"));
    const overtaken = await cli(["publish", "--json"]);
    expect(overtaken.code).toBe(1);
    expect(overtaken.json).toMatchObject({
      error: { code: "bundle_superseded" },
    });

    serveBundles(
      bundleOf("superseded", { liveAt: "2026-01-02T00:00:20.000Z" }),
    );
    expect((await cli(["publish"])).code).toBe(0);
  });

  it("exits 1 when the bundle stays pending past the timeout", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("pending")] },
    });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--timeout", "2", "--json"], {
      sleeps,
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: { code: "publish_timeout", details: { bundleId: "bun_1" } },
    });
    expect(sleeps).toEqual([1000, 1000]);
  });

  it("reports a publish without a bundle (already current)", async () => {
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: { ...published, bundle: null },
    });
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ bundle: null });
  });

  it("exits 2 with the link the API provides", async () => {
    api.on(
      "POST /sites/:siteId/publish",
      apiError(409, "approval_required", "An owner has to approve", {
        approvalId: "apr_1",
        kind: "publish-live",
        approvalUrl: "https://app.test/organizations/org_1/approvals/apr_1",
      }),
    );
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json).toMatchSnapshot();
  });

  it("builds the link from the dashboard address when the API sends none", async () => {
    api.on(
      "POST /sites/:siteId/publish",
      apiError(409, "approval_required", "An owner has to approve", {
        approvalId: "apr_1",
        kind: "publish-live",
      }),
    );
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json).toMatchObject({
      ok: false,
      error: {
        code: "approval_required",
        details: {
          approvalId: "apr_1",
          approvalUrl: "https://app.test/organizations/org_1/approvals/apr_1",
        },
      },
    });

    // A path in the dashboard address is kept, not replaced.
    const nested = await cli(["publish", "--json"], {
      env: { OKCONSENT_DASHBOARD_URL: "https://example.test/dash/" },
    });
    expect(nested.json).toMatchObject({
      error: {
        details: {
          approvalUrl:
            "https://example.test/dash/organizations/org_1/approvals/apr_1",
        },
      },
    });
  });

  it("repeats the identical request once the owner has approved", async () => {
    let approved = false;
    api.on("POST /sites/:siteId/publish", () =>
      approved
        ? { status: 200, body: published }
        : apiError(409, "approval_required", "An owner has to approve", {
            approvalId: "apr_1",
            kind: "publish-live",
          }),
    );
    expect((await cli(["publish"])).code).toBe(2);
    approved = true;
    expect((await cli(["publish"])).code).toBe(0);
    const bodies = api.requests
      .filter((request) => request.method === "POST")
      .map((request) => request.body);
    expect(bodies).toEqual([{ version: 3 }, { version: 3 }]);
  });

  it("publishes an explicit version without looking at the draft", async () => {
    api.on("POST /sites/:siteId/publish", { status: 200, body: published });
    await cli(["publish", "--version", "3"]);
    expect(requestLines()).not.toContain("GET /sites/site_1/draft");
    expect(requestLines()[0]).toBe("POST /sites/site_1/publish");
  });

  it("exits 1 when there is no draft", async () => {
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "no_draft" } });
  });
});

const HOSTING = {
  urls: {
    de: "https://cdn.test/l/site_1/impressum.de.html",
    en: "https://cdn.test/l/site_1/impressum.en.html",
  },
  hostedAt: "2026-10-23T09:00:00.000Z",
  error: null,
};

const REVIEW_NOTICE = {
  de: "Die Texte entstehen aus eigenen Textbausteinen von OKConsent. Sie sind nicht anwaltlich geprüft und ersetzen keine Rechtsberatung.",
  en: "The texts are built from OKConsent's own text blocks. They have not been reviewed by a lawyer and are no substitute for legal advice.",
};

/** The API's answer for the published Impressum, its export without the owner's notices. */
function serveLegal(published = true) {
  api.on("GET /sites/:siteId/legal-documents", {
    status: 200,
    body: {
      siteId: "site_1",
      reviewNotice: REVIEW_NOTICE,
      readiness: {
        ready: true,
        reasons: [],
        types: {
          "privacy-policy": { ready: true, reasons: [] },
          "cookie-disclosure": { ready: true, reasons: [] },
          impressum: { ready: true, reasons: [] },
        },
      },
      documents: [
        {
          type: "privacy-policy",
          freshness: "not_generated",
          published: null,
          draft: null,
        },
        {
          type: "impressum",
          freshness: "current",
          published: published
            ? {
                version: 2,
                publishedAt: "2026-10-23T08:00:00.000Z",
                documentDate: "2026-10-23",
                hosting: HOSTING,
              }
            : null,
          draft: { version: 3 },
        },
      ],
    },
  });
  api.on("GET /sites/:siteId/legal-documents/:type/export", (request) => {
    if (!published) {
      return apiError(
        404,
        "legal_text_not_published",
        "No version of this text is published",
      );
    }
    const html = request.query.format !== "markdown";
    return {
      status: 200,
      body: {
        siteId: "site_1",
        type: request.params.type,
        language: request.query.language,
        format: request.query.format,
        version: 2,
        contentHash: "hash",
        documentDate: "2026-10-23",
        publishedAt: "2026-10-23T08:00:00.000Z",
        reviewStatus: "draft",
        reviewNotice: REVIEW_NOTICE,
        contentType: html ? "text/html; charset=utf-8" : "text/markdown",
        fileName: `${request.params.type}.${request.query.language}.${html ? "html" : "md"}`,
        hosting: HOSTING,
        body: html ? "<article>text</article>\n" : "# Impressum\n\ntext\n",
      },
    };
  });
}

describe("legal", () => {
  it("shows what is published and where it is hosted", async () => {
    serveLegal();
    const result = await cli(["legal", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    expect(requestLines()).toContain("GET /sites/site_1/legal-documents");
  });

  it("prints the published text to stdout, ready to pipe", async () => {
    serveLegal();
    const markdown = await cli([
      "legal",
      "impressum",
      "--lang",
      "de",
      "--format",
      "md",
    ]);
    expect(markdown.code).toBe(0);
    expect(markdown.stdout).toBe("# Impressum\n\ntext\n");
    const request = api.requests.find((r) => r.path.endsWith("/export"));
    expect(request).toMatchObject({
      path: "/sites/site_1/legal-documents/impressum/export",
      query: { language: "de", format: "markdown" },
    });

    const html = await cli([
      "legal",
      "impressum",
      "--lang",
      "en",
      "--format",
      "html",
    ]);
    expect(html.stdout).toBe("<article>text</article>\n");
    expect(api.requests.at(-1)?.query).toEqual({
      language: "en",
      format: "html",
    });
    const page = await cli([
      "legal",
      "impressum",
      "--lang",
      "en",
      "--format",
      "page",
    ]);
    expect(page.code).toBe(0);
    expect(api.requests.at(-1)?.query.format).toBe("html-page");
  });

  it("defaults to Markdown and keeps stdout clean of anything but the text", async () => {
    serveLegal();
    const result = await cli(["legal", "impressum", "--lang", "de"]);
    expect(result.code).toBe(0);
    expect(api.requests.at(-1)?.query.format).toBe("markdown");
    expect(result.stderr).toBe("");
  });

  it("writes the text to a file with --out", async () => {
    serveLegal();
    const result = await cli([
      "legal",
      "impressum",
      "--lang",
      "de",
      "--format",
      "html",
      "--out",
      "legal/impressum.html",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot({
      file: expect.stringContaining("impressum.html"),
    });
    expect(await readFile(join(cwd, "legal", "impressum.html"), "utf8")).toBe(
      "<article>text</article>\n",
    );
    // The file has the text; the output only describes it.
    expect(result.json).not.toHaveProperty("body");

    const text = await cli([
      "legal",
      "impressum",
      "--lang",
      "en",
      "--out",
      "impressum.md",
    ]);
    expect(text.code).toBe(0);
    expect(await readFile(join(cwd, "impressum.md"), "utf8")).toBe(
      "# Impressum\n\ntext\n",
    );
  });

  it("exports as JSON with the body and the hosted addresses", async () => {
    serveLegal();
    const result = await cli(["legal", "impressum", "--lang", "de", "--json"]);
    expect(result.json).toMatchSnapshot();
  });

  it("fails with exit 1 while the text is not published", async () => {
    serveLegal(false);
    const result = await cli(["legal", "impressum", "--lang", "de", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "legal_text_not_published" },
    });
    const text = await cli(["legal", "impressum", "--lang", "de"]);
    expect(text.code).toBe(1);
    expect(text.stdout).toBe("");
    expect(text.stderr).toContain("legal_text_not_published");
  });

  it("checks its arguments before it calls the API", async () => {
    serveLegal();
    api.requests.length = 0;
    for (const argv of [
      ["legal", "terms", "--lang", "de"],
      ["legal", "impressum"],
      ["legal", "impressum", "--lang", "fr"],
      ["legal", "impressum", "--lang", "de", "--format", "pdf"],
      ["legal", "--lang", "de"],
      ["legal", "impressum", "privacy-policy", "--lang", "de"],
    ]) {
      const result = await cli([...argv, "--json"]);
      expect(result.code, argv.join(" ")).toBe(1);
      expect(result.json, argv.join(" ")).toMatchObject({
        error: { code: "usage_error" },
      });
    }
    expect(api.requests).toEqual([]);
  });

  it("reports a file it cannot write", async () => {
    serveLegal();
    await writeFile(join(cwd, "occupied"), "a file");
    const result = await cli([
      "legal",
      "impressum",
      "--lang",
      "de",
      "--out",
      "occupied/impressum.md",
      "--json",
    ]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "write_failed" } });
  });
});

/** What a verification found: the static test site's tracker, nobody configured. */
const TRACKER = {
  id: "tracker:example-analytics.test",
  confidence: "confirmed",
  domain: "example-analytics.test",
  origins: ["https://tracker.example-analytics.test"],
  cookies: ["fp_visitor"],
  storageKeys: [],
  category: "analytics",
  states: ["first-visit", "reject"],
  evidence:
    "Cookie fp_visitor identifies the visitor and its value is in requests to tracker.example-analytics.test before consent.",
};

/** The scan list and result of a finished verification that found `trackers`. */
function serveVerification(trackers: unknown[] = [TRACKER]) {
  api.on("GET /sites/:siteId/scans", {
    status: 200,
    body: { scans: [scanOf("verification", "done")] },
  });
  api.on("GET /sites/:siteId/scans/:scanId/result", {
    status: 200,
    body: { scanId: "scan_1", result: { version: 1, trackers } },
  });
}

describe("unknown trackers", () => {
  const staticConfig = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        "../../schema/src/config/fixtures/tracker-site.json",
      ),
      "utf8",
    ),
  );
  const configWithout = {
    ...staticConfig,
    services: staticConfig.services.filter(
      (service: { id: string }) => service.id !== "first-party-tracker",
    ),
  };
  const versionOf = (config: unknown, number = 3) => ({
    id: "ver_1",
    siteId: "site_1",
    number,
    status: "draft",
    revision: 1,
    config,
  });
  const writes = () =>
    api.requests.filter((r) => r.method === "PUT" || r.method === "POST");

  it("lists the trackers verify found, each with the command that blocks it", async () => {
    serveScan("verification");
    api.on("GET /sites/:siteId/scans/:scanId/result", {
      status: 200,
      body: {
        scanId: "scan_1",
        result: {
          version: 1,
          findingsReport: { notes: NOTES },
          trackers: [TRACKER],
        },
      },
    });
    const json = await cli(["verify", "--json"]);
    expect(json.json.trackers).toMatchSnapshot();
  });

  it("adds the tracker to the draft as a service that needs consent", async () => {
    serveVerification();
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(configWithout),
    });
    api.on("PUT /sites/:siteId/draft", (request) => ({
      status: 200,
      body: versionOf((request.body as { config: unknown }).config),
    }));
    const result = await cli([
      "service",
      "add",
      "--tracker",
      "tracker:example-analytics.test",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    const [put] = writes();
    expect(put).toBeDefined();
    const sent = (put?.body as { config: typeof staticConfig } | undefined)
      ?.config;
    if (!sent) throw new Error("no draft was written");
    expect(sent.services.at(-1)).toMatchObject({
      id: "example-analytics-test",
      requiresConsent: true,
      block: {
        cookies: [{ pattern: "fp_visitor" }],
        network: [{ pattern: "https://tracker.example-analytics.test/*" }],
      },
    });
    expect(sent.services).toHaveLength(configWithout.services.length + 1);
  });

  it("reports the compliance warnings of the draft it wrote, and still adds the service", async () => {
    const warning = {
      code: "necessary-custom-service",
      path: "services.1.category",
      subject: "Our chat",
      message:
        "Our chat is set to necessary, so it loads without consent. Keep this only if visitors need it for something they asked for, such as signing in or paying.",
    };
    serveVerification();
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(configWithout),
    });
    api.on("PUT /sites/:siteId/draft", (request) => ({
      status: 200,
      body: {
        ...versionOf((request.body as { config: unknown }).config),
        complianceWarnings: [warning],
      },
    }));
    const result = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ added: true, warnings: [warning] });
  });

  it("starts the draft from the newest publication's version when there is none, whatever became of it", async () => {
    serveVerification();
    // Version 2 is live; version 3 failed, and its changes must not vanish.
    serveSites(api, [fakeSite({ status: "live", currentPublishedVersion: 2 })]);
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: {
        bundles: [bundleOf("failed", { number: 3, configVersionNumber: 3 })],
      },
    });
    api.on("GET /sites/:siteId/versions/:number", (request) => ({
      status: request.params.number === "3" ? 200 : 404,
      body: { ...versionOf(configWithout, 3), status: "published" },
    }));
    api.on("POST /sites/:siteId/draft", (request) => ({
      status: 201,
      body: versionOf((request.body as { config: unknown }).config, 3),
    }));
    const result = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--category",
      "marketing",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      added: true,
      service: { category: "marketing" },
      draft: { number: 3 },
    });
    expect(writes().map((r) => `${r.method} ${r.path}`)).toEqual([
      "POST /sites/site_1/draft",
    ]);
    expect(requestLines()).toContain("GET /sites/site_1/versions/3");
  });

  it("exits 2 with the approval link, writes nothing, and does it on the next run", async () => {
    serveVerification();
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(configWithout),
    });
    api.on(
      "PUT /sites/:siteId/draft",
      apiError(409, "approval_required", "An owner has to approve", {
        approvalId: "apr_1",
        kind: "uncertain-classification",
        approvalUrl: "https://app.test/approvals/apr_1",
      }),
    );
    const waiting = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(waiting.code).toBe(2);
    expect(waiting.json).toMatchObject({
      error: { code: "approval_required", details: { approvalId: "apr_1" } },
    });

    api.on("PUT /sites/:siteId/draft", (request) => ({
      status: 200,
      body: versionOf((request.body as { config: unknown }).config),
    }));
    expect(
      (await cli(["service", "add", "--tracker", TRACKER.id, "--json"])).code,
    ).toBe(0);
  });

  it("writes the draft only while it has the content that was read, and reads it again once when it changed", async () => {
    serveVerification();
    let reads = 0;
    api.on("GET /sites/:siteId/draft", () => {
      reads += 1;
      return {
        status: 200,
        body: versionOf(configWithout),
        headers: { etag: `"read-${reads}"` },
      };
    });
    let puts = 0;
    api.on("PUT /sites/:siteId/draft", (request) => {
      puts += 1;
      return puts === 1
        ? apiError(412, "precondition_failed", "The draft changed", {
            etag: '"read-2"',
          })
        : {
            status: 200,
            body: versionOf((request.body as { config: unknown }).config),
          };
    });
    const result = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ added: true });
    expect(writes().map((request) => request.headers["if-match"])).toEqual([
      '"read-1"',
      '"read-2"',
    ]);
  });

  it("stops with the conflict when the draft changed again", async () => {
    serveVerification();
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(configWithout),
      headers: { etag: '"read"' },
    });
    api.on(
      "PUT /sites/:siteId/draft",
      apiError(412, "precondition_failed", "The draft changed"),
    );
    const result = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: { code: "precondition_failed" },
    });
    expect(writes()).toHaveLength(2);
  });

  it("refuses a tracker that is only suspected and writes nothing; verify does not offer it", async () => {
    const suspected = {
      ...TRACKER,
      id: "tracker:maybe.test",
      confidence: "suspected",
    };
    serveVerification([TRACKER, suspected]);
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(configWithout),
    });
    const refused = await cli([
      "service",
      "add",
      "--tracker",
      suspected.id,
      "--json",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.json).toMatchObject({
      error: { code: "suspected_tracker" },
    });
    expect(writes()).toEqual([]);

    // The candidates named for an unknown id are the ones it would add.
    const unknown = await cli([
      "service",
      "add",
      "--tracker",
      "tracker:nope.test",
      "--json",
    ]);
    expect(unknown.json).toMatchObject({
      error: { code: "unknown_tracker", details: { trackers: [TRACKER.id] } },
    });

    serveScan("verification");
    api.on("GET /sites/:siteId/scans/:scanId/result", {
      status: 200,
      body: {
        scanId: "scan_1",
        result: {
          version: 1,
          findingsReport: { notes: NOTES },
          trackers: [TRACKER, suspected],
        },
      },
    });
    const verified = await cli(["verify", "--json"]);
    expect(
      (verified.json.trackers as { id: string }[]).map((tracker) => tracker.id),
    ).toEqual([TRACKER.id]);
  });

  it("changes nothing when the draft already blocks the tracker", async () => {
    serveVerification();
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(staticConfig),
    });
    const result = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      added: false,
      service: { id: "first-party-tracker" },
    });
    expect(writes()).toEqual([]);
  });

  it("changes nothing when the draft blocks a tracker on a host a hosted platform shares by a folder there", async () => {
    const onShared = {
      ...TRACKER,
      id: "tracker:platform.test",
      domain: "platform.test",
      origins: ["https://cdn.platform.test"],
      cookies: [],
    };
    const { config: heldByFolder } = addTrackerService(configWithout, {
      ...onShared,
      prefixes: ["https://cdn.platform.test/extensions/*"],
    } as Parameters<typeof addTrackerService>[1]);
    api.on("GET /sites/:siteId/scans", {
      status: 200,
      body: { scans: [scanOf("verification", "done")] },
    });
    api.on("GET /sites/:siteId/scans/:scanId/result", {
      status: 200,
      body: {
        scanId: "scan_1",
        result: { version: 1, trackers: [onShared] },
        sharedHosts: ["cdn.platform.test"],
        // What the latest scan's item holds it by there.
        sharedHostPatterns: {
          "cdn.platform.test": ["https://cdn.platform.test/extensions/*"],
        },
      },
    });
    api.on("GET /sites/:siteId/draft", {
      status: 200,
      body: versionOf(heldByFolder),
    });
    const result = await cli([
      "service",
      "add",
      "--tracker",
      onShared.id,
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      added: false,
      service: { id: "platform-test" },
    });
    // The published output, whole.
    expect(result.json).toMatchSnapshot();
    expect(writes()).toEqual([]);
  });

  it("names the trackers the verification did find when the id is unknown, and asks for a verification when there is none", async () => {
    serveVerification();
    const unknown = await cli([
      "service",
      "add",
      "--tracker",
      "tracker:nope.test",
      "--json",
    ]);
    expect(unknown.code).toBe(1);
    expect(unknown.json).toMatchObject({
      error: { code: "unknown_tracker", details: { trackers: [TRACKER.id] } },
    });

    api.on("GET /sites/:siteId/scans", { status: 200, body: { scans: [] } });
    const none = await cli([
      "service",
      "add",
      "--tracker",
      TRACKER.id,
      "--json",
    ]);
    expect(none.json).toMatchObject({ error: { code: "no_verification" } });
  });
});

describe("the command line", () => {
  it("prints help and exits 0, or 1 without a command", async () => {
    expect((await cli(["--help"])).code).toBe(0);
    expect((await cli(["scan", "--help"])).code).toBe(0);
    expect((await cli([])).code).toBe(1);
  });

  it("rejects unknown commands and options with exit 1, in JSON too", async () => {
    const unknown = await cli(["bogus", "--json"]);
    expect(unknown.code).toBe(1);
    expect(unknown.json).toMatchObject({
      ok: false,
      error: { code: "usage_error" },
    });

    const option = await cli(["status", "--bogus", "--json"]);
    expect(option.code).toBe(1);
    expect(option.json).toMatchObject({ error: { code: "usage_error" } });
  });

  it("asks for a login when there are no credentials", async () => {
    const result = await cli(["status", "--json"], {
      env: {
        OKCONSENT_API_KEY: undefined,
        OKCONSENT_ORGANIZATION: undefined,
      },
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchSnapshot();
  });

  it("needs a site", async () => {
    const empty = await makeTempDir();
    serveEmptySite();
    const result = await cli(["status", "--json"], { cwd: empty });
    expect(result.json).toMatchObject({ error: { code: "no_site" } });
    expect(
      (await cli(["status", "--site", "site_1", "--json"], { cwd: empty }))
        .code,
    ).toBe(0);
  });

  it("finds the project file in a parent directory", async () => {
    const nested = join(cwd, "src", "deep");
    await mkdir(nested, { recursive: true });
    serveEmptySite();
    expect((await cli(["status"], { cwd: nested })).code).toBe(0);
  });

  it("reports API errors with their code", async () => {
    api.on("GET /sites/:siteId", apiError(404, "not_found", "Site not found"));
    const result = await cli(["status", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: { code: "not_found", message: "Site not found" },
    });
  });
});

describe("`--api-url` is not part of the public command line: not in the help, the docs or the published contract; our own tests reach a local server through an environment variable that is in neither the help nor the docs.", () => {
  const HIDDEN = ["--api-url", "OKCONSENT_API_URL"];
  const COMMANDS = [
    "login",
    "init",
    "scan",
    "verify",
    "service",
    "status",
    "publish",
    "api",
    "legal",
  ];

  it("refuses --api-url as an unknown option on every command, before sending anything", async () => {
    for (const command of COMMANDS) {
      api.requests.length = 0;
      const result = await cli([
        command,
        "--api-url",
        "http://127.0.0.1:1",
        "--json",
      ]);
      expect(result.code).toBe(1);
      expect(result.json).toMatchObject({
        ok: false,
        command,
        error: {
          code: "usage_error",
          message: expect.stringContaining("Unknown option '--api-url'"),
        },
      });
      expect(api.requests).toEqual([]);
    }
  });

  it("leaves --api-url and its variable out of the help", async () => {
    for (const argv of [["--help"], ...COMMANDS.map((c) => [c, "--help"])]) {
      const help = await cli(argv);
      expect(help.code).toBe(0);
      for (const hidden of HIDDEN) expect(help.stdout).not.toContain(hidden);
    }
  });

  it("never puts --api-url into the command publish prints to run next", () => {
    const next = retryCommand(
      {
        positionals: [],
        values: { "api-url": "https://api.test", organization: "org_1" },
      },
      "site_1",
      3,
    );
    expect(next).toBe(
      "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --organization org_1",
    );
  });

  it("reaches a local server through OKCONSENT_API_URL", async () => {
    serveEmptySite();
    const reached = await cli(["status", "--json"], {
      env: { OKCONSENT_API_URL: api.url },
    });
    expect(reached.code).toBe(0);
    expect(requestLines()).toContain("GET /sites/site_1");

    const unreachable = await cli(["status", "--json"], {
      env: { OKCONSENT_API_URL: "http://127.0.0.1:1" },
    });
    expect(unreachable.code).toBe(1);
    expect(unreachable.json).toMatchObject({
      error: {
        code: "network_error",
        message: expect.stringContaining(
          "Cannot reach the API at http://127.0.0.1:1",
        ),
      },
    });
  });

  describe("`--cdn-url` and `--dashboard-url` go out of the public command line too, for the same reason as `--api-url` (rule 3 covers all three); our tests set them through environment variables that are in neither the help nor the docs.", () => {
    const FLAGS = ["--cdn-url", "--dashboard-url"];
    const ALSO_HIDDEN = [
      ...FLAGS,
      "OKCONSENT_CDN_URL",
      "OKCONSENT_DASHBOARD_URL",
    ];

    it("refuses --cdn-url and --dashboard-url as unknown options on every command, before sending anything", async () => {
      for (const option of FLAGS) {
        for (const command of COMMANDS) {
          api.requests.length = 0;
          const result = await cli([
            command,
            option,
            "https://elsewhere.test",
            "--json",
          ]);
          expect(result.code).toBe(1);
          expect(result.json).toMatchObject({
            command,
            error: {
              code: "usage_error",
              message: expect.stringContaining(`Unknown option '${option}'`),
            },
          });
          expect(api.requests).toEqual([]);
        }
      }
    });

    it("leaves them and their variables out of the help", async () => {
      for (const argv of [["--help"], ...COMMANDS.map((c) => [c, "--help"])]) {
        const help = await cli(argv);
        for (const hidden of ALSO_HIDDEN) {
          expect(help.stdout).not.toContain(hidden);
        }
      }
    });

    it("never puts them into the command publish prints to run next", () => {
      const next = retryCommand(
        {
          positionals: [],
          values: {
            "cdn-url": "https://cdn.test",
            "dashboard-url": "https://app.test",
          },
        },
        "site_1",
        3,
      );
      expect(next).toBe(
        "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent",
      );
    });

    it("takes the script's and the approval link's addresses from OKCONSENT_CDN_URL and OKCONSENT_DASHBOARD_URL", async () => {
      serveEmptySite();
      api.on("GET /approvals", {
        status: 200,
        body: {
          approvals: [
            {
              id: "apr_1",
              siteId: "site_1",
              kind: "publish-live",
              status: "pending",
              createdAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        },
      });
      const result = await cli(["status"], {
        env: {
          OKCONSENT_CDN_URL: "https://cdn.elsewhere.test",
          OKCONSENT_DASHBOARD_URL: "https://app.elsewhere.test",
        },
      });
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(
        "Script: https://cdn.elsewhere.test/s/site_1.js",
      );
      expect(result.stdout).toContain(
        `https://app.elsewhere.test/organizations/${ORGANIZATION}/approvals/apr_1`,
      );
    });
  });
});

describe("a stored key is never sent to an API address other than the one it was collected at", () => {
  it("answers not_logged_in and sends nothing when OKCONSENT_API_URL points elsewhere", async () => {
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({
        apiKey: "okc_collected_at_the_mock",
        organizationId: ORGANIZATION,
        apiUrl: api.url,
      }),
    );
    const sent: string[] = [];
    const recording: typeof fetch = (input) => {
      sent.push(String(input));
      return Promise.reject(new TypeError("fetch failed"));
    };
    for (const argv of [
      ["api", "GET", "/v1/api-key"],
      ["status", "--site", "site_1"],
    ]) {
      const result = await cli([...argv, "--json"], {
        env: {
          OKCONSENT_API_KEY: undefined,
          OKCONSENT_API_URL: "https://elsewhere.test",
        },
        fetch: recording,
      });
      expect(result.code).toBe(1);
      expect(result.json).toMatchObject({ error: { code: "not_logged_in" } });
    }
    expect(sent).toEqual([]);
  });
});
