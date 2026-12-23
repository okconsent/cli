import { writeFile } from "node:fs/promises";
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
  apiError,
  type MockApi,
  ORGANIZATION,
  serveSites,
  startMockApi,
} from "../testing/mock-api";
import { cleanupTempDirs, makeTempDir, runCli } from "../testing/run";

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
  api.requests.length = 0;
  serveSites(api, []);
  // The key `login` stored for this API address; none in the environment.
  await writeFile(
    join(configDir, "config.json"),
    JSON.stringify({
      apiKey: STORED_KEY,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    }),
  );
});
afterEach(cleanupTempDirs);

const STORED_KEY = "okc_stored_secret_key";
const DRAFT_PATH = `/v1/organizations/${ORGANIZATION}/sites/site_1/draft`;
const DRAFT = { number: 3, status: "draft", revision: 2, config: { a: 1 } };

/** Every request the CLI sends anywhere: none leaves the machine. */
function recordingFetch() {
  const sent: string[] = [];
  const recording: typeof fetch = (input, init) => {
    sent.push(String(input));
    return String(input).startsWith(`${api.url}/`)
      ? fetch(input, init)
      : Promise.reject(new TypeError("fetch failed"));
  };
  return { sent, fetch: recording };
}

const cli = (
  argv: string[],
  extra: Partial<Parameters<typeof runCli>[1]> = {},
) =>
  runCli(argv, {
    api,
    cwd,
    configDir,
    env: { OKCONSENT_API_KEY: undefined, OKCONSENT_ORGANIZATION: undefined },
    ...extra,
  });

describe("`okconsent api <METHOD> <path> [--data <json>]` sends one request to the API with the stored key and prints the API's answer as it comes; it never shows the key and adds no rights or logic of its own: the server's permissions and the owner's approvals decide what goes through, exactly as for any other client.", () => {
  it("reads the site's draft with the stored key and prints the answer as it comes", async () => {
    api.on("GET /sites/:siteId/draft", { status: 200, body: DRAFT });
    const text = await cli(["api", "GET", DRAFT_PATH]);
    expect(text.code).toBe(0);
    expect(text.stdout).toBe(`${JSON.stringify(DRAFT)}\n`);
    expect(text.stderr).toBe("");
    expect(api.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /sites/site_1/draft",
    ]);
    expect(api.requests[0]?.headers.authorization).toBe(`Bearer ${STORED_KEY}`);

    const json = await cli(["api", "GET", DRAFT_PATH, "--json"]);
    expect(json.code).toBe(0);
    expect(json.json).toEqual({
      ok: true,
      command: "api",
      status: 200,
      body: DRAFT,
    });
  });

  it("writes with --data, sending the JSON as the body, and prints the answer", async () => {
    api.on("PUT /sites/:siteId/draft", (request) => ({
      status: 200,
      body: { ...DRAFT, config: request.body },
    }));
    const result = await cli([
      "api",
      "put",
      DRAFT_PATH,
      "--data",
      '{"config": {"b": [1, 2]}}',
      "--json",
    ]);
    expect(result.code).toBe(0);
    const [request] = api.requests;
    expect(request?.method).toBe("PUT");
    expect(request?.headers["content-type"]).toBe("application/json");
    expect(request?.body).toEqual({ config: { b: [1, 2] } });
    expect(result.json).toEqual({
      ok: true,
      command: "api",
      status: 200,
      body: { ...DRAFT, config: { config: { b: [1, 2] } } },
    });
  });

  it("prints a refused answer as it comes, with the exit code the CLI uses for it elsewhere", async () => {
    const refusals = [
      {
        answer: apiError(401, "unauthenticated", "Invalid API key"),
        exit: 1,
        error: {
          code: "unauthenticated",
          message:
            "No access to OKConsent. The API rejected the stored key. Run `okconsent login` and send the owner the link it prints.",
          details: null,
        },
      },
      {
        answer: apiError(
          403,
          "forbidden",
          "Only organization owners can do this",
        ),
        exit: 1,
        error: {
          code: "forbidden",
          message: "Only organization owners can do this",
          details: null,
        },
      },
      {
        answer: apiError(404, "not_found", "Site not found"),
        exit: 1,
        error: { code: "not_found", message: "Site not found", details: null },
      },
      {
        answer: apiError(409, "approval_required", "An owner has to approve", {
          approvalId: "apr_1",
          kind: "publish-live",
          approvalUrl: "https://app.test/approvals/apr_1",
        }),
        exit: 2,
        error: {
          code: "approval_required",
          message:
            "An owner has to approve this first (publish-live): https://app.test/approvals/apr_1",
          details: {
            approvalId: "apr_1",
            kind: "publish-live",
            approvalUrl: "https://app.test/approvals/apr_1",
          },
        },
      },
    ];
    for (const refusal of refusals) {
      api.on("POST /sites/:siteId/publish", refusal.answer);
      const result = await cli([
        "api",
        "POST",
        `/v1/organizations/${ORGANIZATION}/sites/site_1/publish`,
        "--data",
        '{"version": 3}',
        "--json",
      ]);
      expect(result.code).toBe(refusal.exit);
      expect(result.json).toEqual({
        ok: false,
        command: "api",
        error: refusal.error,
      });
    }
  });

  it("says not_logged_in without a key, before sending anything", async () => {
    await writeFile(join(configDir, "config.json"), "{}");
    const { sent, fetch: recording } = recordingFetch();
    const result = await cli(["api", "GET", DRAFT_PATH, "--json"], {
      fetch: recording,
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      command: "api",
      error: { code: "not_logged_in" },
    });
    expect(sent).toEqual([]);
  });

  it("refuses --data that is not JSON, or a body for GET, before sending anything", async () => {
    const { sent, fetch: recording } = recordingFetch();
    const notJson = await cli(
      ["api", "POST", DRAFT_PATH, "--data", "{config: 1}", "--json"],
      { fetch: recording },
    );
    expect(notJson.code).toBe(1);
    expect(notJson.json).toMatchObject({
      error: {
        code: "usage_error",
        message: expect.stringMatching(/^--data is not valid JSON: /),
      },
    });
    const bodyForGet = await cli(
      ["api", "GET", DRAFT_PATH, "--data", "{}", "--json"],
      { fetch: recording },
    );
    expect(bodyForGet.code).toBe(1);
    expect(bodyForGet.json).toMatchObject({
      error: {
        code: "usage_error",
        message: "GET sends no body: leave out --data.",
      },
    });
    expect(sent).toEqual([]);
  });

  it("refuses an unknown method before sending anything", async () => {
    const { sent, fetch: recording } = recordingFetch();
    const result = await cli(["api", "FETCH", DRAFT_PATH, "--json"], {
      fetch: recording,
    });
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: {
        code: "usage_error",
        message: 'Unknown method "FETCH". Use GET, POST, PUT, PATCH or DELETE.',
      },
    });
    expect(sent).toEqual([]);
  });

  it("refuses a path that is not the API's own before sending, so the key goes nowhere else", async () => {
    const { sent, fetch: recording } = recordingFetch();
    for (const path of [
      "https://elsewhere.test/v1/api-key",
      `${api.url}/v1/api-key`,
      "//elsewhere.test/v1/api-key",
      "v1/api-key",
      "/v2/api-key",
      "/health",
      "/v1/../health",
      "/v1/%2e%2e/health",
      "/v1\\..\\health",
    ]) {
      const result = await cli(["api", "GET", path, "--json"], {
        fetch: recording,
      });
      expect(result.code).toBe(1);
      expect(result.json).toMatchObject({
        error: {
          code: "usage_error",
          message: `Give a path of the API that starts with /v1/, such as /v1/api-key; ${path} is not one. The key is only ever sent to the API.`,
        },
      });
    }
    expect(sent).toEqual([]);
  });

  it("never shows the key, also under --json and in a refused answer", async () => {
    api.on("GET /sites/:siteId/draft", { status: 200, body: DRAFT });
    api.on(
      "DELETE /sites/:siteId",
      apiError(403, "forbidden", "Only organization owners can do this"),
    );
    const outputs = [
      await cli(["api", "GET", DRAFT_PATH]),
      await cli(["api", "GET", DRAFT_PATH, "--json"]),
      await cli([
        "api",
        "DELETE",
        `/v1/organizations/${ORGANIZATION}/sites/site_1`,
      ]),
      await cli([
        "api",
        "DELETE",
        `/v1/organizations/${ORGANIZATION}/sites/site_1`,
        "--json",
      ]),
    ];
    expect(outputs.map((output) => output.code)).toEqual([0, 0, 1, 1]);
    for (const output of outputs) {
      expect(output.stdout + output.stderr).not.toContain(STORED_KEY);
    }
  });
});
