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
import type { ApiClient } from "../api";
import { CliError, type Runtime } from "../runtime";
import {
  apiError,
  type MockApi,
  ORGANIZATION,
  serveSites,
  startMockApi,
} from "../testing/mock-api";
import { cleanupTempDirs, makeTempDir, runCli } from "../testing/run";
import { waitForSignIn } from "./sign-in";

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
});
afterEach(cleanupTempDirs);

const withoutEnv = {
  OKCONSENT_API_KEY: undefined,
  OKCONSENT_ORGANIZATION: undefined,
};

const cli = (
  argv: string[],
  extra: Partial<Parameters<typeof runCli>[1]> = {},
) =>
  runCli(argv, {
    api,
    cwd,
    configDir,
    env: withoutEnv,
    ...extra,
  });

const requestLines = () =>
  api.requests.map((request) => `${request.method} ${request.path}`);

/** JSON with the mock API's address replaced, so snapshots do not change with its port. */
const withApiPlaceholder = (value: unknown) =>
  JSON.parse(JSON.stringify(value).split(api.url).join("<api>"));

const START = {
  requestId: "req_secret_1",
  code: "WDJB-MJHT",
  url: "https://app.test/connect?code=WDJB-MJHT",
  expiresAt: "2026-12-21T15:57:00.000Z",
  interval: 5,
};

/** A waiting sign-in in the earlier local form, with this computer's address and organization. */
const earlierRecord = (extra: Record<string, unknown> = {}) => ({
  ...START,
  apiUrl: api.url,
  ...extra,
});

/**
 * The start's answer as the API gives it, with what it stored: the
 * organization (`null` when none was asked for) and its own address. The
 * config file keeps a waiting sign-in as exactly this.
 */
const startAnswer = (extra: Record<string, unknown> = {}) => ({
  ...START,
  organizationId: null,
  apiUrl: api.url,
  ...extra,
});

/**
 * Records every request with its key; one to another host than the mock (or
 * the addresses given) fails without leaving the machine.
 */
function recordingFetch(...reachable: string[]) {
  const sent: { url: string; authorization: string | null }[] = [];
  const hosts = reachable.length > 0 ? reachable : [api.url];
  const recording: typeof fetch = (input, init) => {
    const url = String(input);
    sent.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return hosts.some((host) => url.startsWith(`${host}/`))
      ? fetch(input, init)
      : Promise.reject(new TypeError("fetch failed"));
  };
  return { sent, fetch: recording };
}

/** A start route that answers like the API: the organization asked for, or `null`. */
const startEchoing = (apiUrl?: string) => (request: { body: unknown }) => ({
  status: 201,
  body: startAnswer({
    organizationId:
      (request.body as { organizationId?: string } | undefined)
        ?.organizationId ?? null,
    ...(apiUrl ? { apiUrl } : {}),
  }),
});

const KEY = {
  key: "okc_collected_secret",
  name: "AI agent (connected on 21 Dec)",
  organizationId: ORGANIZATION,
  expiresAt: "2027-03-21T00:00:00.000Z",
};

const seedConfig = (config: Record<string, unknown>) =>
  writeFile(join(configDir, "config.json"), JSON.stringify(config));

const readConfig = async () =>
  JSON.parse(await readFile(join(configDir, "config.json"), "utf8"));

const pendingError = (
  code: string,
  message: string,
  details: Record<string, unknown>,
) => apiError(409, code, message, details);

describe("login waits for a browser sign-in", () => {
  it("prints the link and code in a terminal, waits, and stores the key without printing it", async () => {
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    let collects = 0;
    api.on("POST /v1/agent-sign-in/collect", () => {
      collects += 1;
      return collects === 1
        ? pendingError(
            "authorization_pending",
            "The owner has not allowed this sign-in yet; keep polling",
            { interval: 5, expiresAt: START.expiresAt },
          )
        : { status: 200, body: KEY };
    });
    const sleeps: number[] = [];
    const result = await cli(["login"], { terminal: true, sleeps });
    expect(result.code).toBe(0);
    expect(sleeps).toEqual([5000]);
    expect(collects).toBe(2);
    expect(result.stdout).toBe(
      `Signed in to Test organization (org_1) as "${KEY.name}".\nCredentials saved to ${join(configDir, "config.json")} (readable by you only).\nThe key works until ${KEY.expiresAt}. Run \`okconsent init\` in a project next.\n`,
    );
    expect(result.stdout).not.toContain(KEY.key);
    expect(result.stdout).not.toContain(START.requestId);
    expect(result.stderr).toBe(
      `${[
        "Open this link in the browser and choose Allow if it shows this confirmation code:",
        `  ${START.url}`,
        `  Confirmation code: ${START.code}`,
        `The link works until ${START.expiresAt}.`,
        "Waiting for the owner, up to 90 s.",
      ].join("\n")}\n`,
    );
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
    expect((await stat(join(configDir, "config.json"))).mode & 0o777).toBe(
      0o600,
    );
    expect(requestLines()).not.toContain("GET /v1/api-key");
  });

  it("resumes a stored request and polls until the owner allows, honouring interval and slow_down", async () => {
    await seedConfig({ signIn: startAnswer() });
    let calls = 0;
    api.on("POST /v1/agent-sign-in/collect", () => {
      calls += 1;
      switch (calls) {
        case 1:
          return pendingError(
            "authorization_pending",
            "The owner has not allowed this sign-in yet; keep polling",
            { interval: 5, expiresAt: START.expiresAt },
          );
        case 2:
          return apiError(
            429,
            "slow_down",
            "Polling too fast; wait 10 seconds",
            {
              interval: 10,
              retryAfterSeconds: 10,
            },
          );
        case 3:
          return pendingError(
            "authorization_pending",
            "The owner has not allowed this sign-in yet; keep polling",
            { interval: 10, expiresAt: START.expiresAt },
          );
        default:
          return { status: 200, body: KEY };
      }
    });
    const sleeps: number[] = [];
    const result = await cli(["login", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(sleeps).toEqual([5000, 10000, 10000]);
    expect(result.stdout).not.toContain(KEY.key);
    expect(result.stderr).toBe("Waiting for the owner, up to 90 s.\n");
    expect(result.json).toMatchObject({
      ok: true,
      command: "login",
      organization: { id: ORGANIZATION, name: "Test organization" },
      apiKey: { name: KEY.name, expiresAt: KEY.expiresAt },
      configPath: join(configDir, "config.json"),
      apiUrl: api.url,
    });
    expect(requestLines()).not.toContain("POST /v1/agent-sign-in");
    expect(
      requestLines().filter(
        (line) => line === "POST /v1/agent-sign-in/collect",
      ),
    ).toHaveLength(4);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("ends at 90 s with exit 2 sign_in_pending and keeps the request to resume", async () => {
    await seedConfig({ signIn: startAnswer() });
    api.on(
      "POST /v1/agent-sign-in/collect",
      pendingError(
        "authorization_pending",
        "The owner has not allowed this sign-in yet; keep polling",
        { interval: 5, expiresAt: START.expiresAt },
      ),
    );
    const sleeps: number[] = [];
    const result = await cli(["login", "--json"], { sleeps });
    expect(result.code).toBe(2);
    expect(withApiPlaceholder(result.json)).toMatchSnapshot();
    expect(sleeps).toEqual(Array(18).fill(5000));
    expect(result.stderr).toBe(
      "Waiting for the owner, up to 90 s.\nStill waiting for the owner (30 s).\nStill waiting for the owner (60 s).\n",
    );
    expect(result.json).toMatchObject({
      ok: false,
      command: "login",
      error: {
        code: "sign_in_pending",
        message: expect.stringContaining(
          "Still waiting for the owner after 90 s.",
        ),
        details: {
          url: START.url,
          code: START.code,
          expiresAt: START.expiresAt,
          next: "okconsent login",
        },
      },
    });
    expect((result.json.error as { message: string }).message).toMatch(
      /^Still waiting for the owner after 90 s\. /,
    );
    expect(await readConfig()).toEqual({
      signIn: startAnswer({
        nextPollAt: new Date(Date.UTC(2026, 0, 1) + 90_000).toISOString(),
      }),
    });
  });

  it("reports a refusal as sign_in_refused, clears the request and asks to run login again", async () => {
    await seedConfig({
      signIn: startAnswer(),
      cdnUrl: "https://cdn.test",
    });
    api.on(
      "POST /v1/agent-sign-in/collect",
      apiError(403, "access_denied", "The owner declined this sign-in"),
    );
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(1);
    expect(withApiPlaceholder(result.json)).toMatchSnapshot();
    expect(result.json).toMatchObject({
      error: {
        code: "sign_in_refused",
        message: expect.stringContaining("Run `okconsent login` again"),
      },
    });
    expect(await readConfig()).toEqual({ cdnUrl: "https://cdn.test" });
  });

  it("reports an expired or used request as sign_in_expired, clears it and asks to run login again", async () => {
    api.on(
      "POST /v1/agent-sign-in/collect",
      apiError(
        409,
        "expired_token",
        "This sign-in request has expired; start a new sign-in",
      ),
    );
    await seedConfig({ signIn: startAnswer() });
    const expired = await cli(["login", "--json"]);
    expect(expired.code).toBe(1);
    expect(withApiPlaceholder(expired.json)).toMatchSnapshot();
    expect(expired.json).toMatchObject({
      error: {
        code: "sign_in_expired",
        message: expect.stringContaining("Run `okconsent login` again"),
      },
    });
    expect(await readConfig()).toEqual({});

    api.on(
      "POST /v1/agent-sign-in/collect",
      apiError(
        409,
        "used",
        "This sign-in request was already used to collect its key",
      ),
    );
    await seedConfig({ signIn: startAnswer() });
    const used = await cli(["login", "--json"]);
    expect(used.code).toBe(1);
    expect(used.json).toMatchObject({
      error: {
        code: "sign_in_expired",
        message: expect.stringContaining("already used"),
      },
    });
    expect(await readConfig()).toEqual({});
  });

  it("resumes a waiting request without checking the stored key, and replaces that key", async () => {
    await seedConfig({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: api.url,
      signIn: startAnswer(),
    });
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      organization: { id: ORGANIZATION, name: "Test organization" },
      apiKey: { name: KEY.name, expiresAt: KEY.expiresAt },
    });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in/collect", "GET /"]);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("resumes a pending --new sign-in although the stored key works", async () => {
    await seedConfig({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      signIn: startAnswer(),
    });
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const result = await cli(["login", "--new", "--json"]);
    expect(result.code).toBe(0);
    expect(requestLines()).not.toContain("GET /v1/api-key");
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("keeps the active address until collection succeeds, then replaces it with the key", async () => {
    await seedConfig({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: "https://old-api.test",
    });
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    // The API address comes from the tests' variable, set to the mock.
    const started = await cli(["login", "--new", "--json"]);
    expect(started.code).toBe(2);
    expect(await readConfig()).toEqual({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: "https://old-api.test",
      signIn: startAnswer(),
    });

    api.on(
      "POST /v1/agent-sign-in/collect",
      apiError(403, "access_denied", "The owner declined this sign-in"),
    );
    const refused = await cli(["login", "--json"]);
    expect(refused.code).toBe(1);
    expect(refused.json.error).toMatchObject({ code: "sign_in_refused" });
    expect(await readConfig()).toEqual({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: "https://old-api.test",
    });

    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const startedAgain = await cli(["login", "--new", "--json"]);
    expect(startedAgain.code).toBe(2);
    expect(await readConfig()).toEqual({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: "https://old-api.test",
      signIn: startAnswer(),
    });
    const collected = await cli(["login", "--json"]);
    expect(collected.code).toBe(0);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("ends within 90 s with a fake clock and slow responses, counting HTTP time", async () => {
    await seedConfig({ signIn: startAnswer() });
    const start = Date.UTC(2026, 0, 1);
    const clock = { now: start };
    let collects = 0;
    api.on("POST /v1/agent-sign-in/collect", () => {
      collects += 1;
      return pendingError(
        "authorization_pending",
        "The owner has not allowed this sign-in yet; keep polling",
        { interval: 5, expiresAt: START.expiresAt },
      );
    });
    const slowFetch: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/v1/agent-sign-in/collect")) {
        clock.now += 40_000;
      }
      return fetch(input, init);
    };
    const sleeps: number[] = [];
    const result = await cli(["login", "--json"], {
      now: () => clock.now,
      fetch: slowFetch,
      sleeps,
      onSleep: (ms) => {
        clock.now += ms;
      },
    });
    expect(result.code).toBe(2);
    expect(collects).toBe(2);
    expect(sleeps).toEqual([5000, 5000]);
    expect(clock.now - start).toBe(90_000);
    expect(result.stderr).toBe(
      "Waiting for the owner, up to 90 s.\nStill waiting for the owner (30 s).\nStill waiting for the owner (60 s).\n",
    );
    expect(await readConfig()).toEqual({
      signIn: startAnswer({
        nextPollAt: new Date(start + 90_000).toISOString(),
      }),
    });
  });

  it("persists the next allowed poll time so consecutive runs do not raise the server's interval", async () => {
    await seedConfig({ signIn: startAnswer() });
    const start = Date.UTC(2026, 0, 1);
    const clock = { now: start };
    let lastPolledAt: number | undefined;
    let serverInterval = 5;
    let slowDowns = 0;
    const pollTimes: number[] = [];
    api.on("POST /v1/agent-sign-in/collect", () => {
      const arrived = clock.now;
      pollTimes.push(arrived);
      if (
        lastPolledAt !== undefined &&
        arrived - lastPolledAt < serverInterval * 1000
      ) {
        slowDowns += 1;
        serverInterval += 5;
        lastPolledAt = arrived;
        return apiError(
          429,
          "slow_down",
          `Polling too fast; wait ${serverInterval} seconds`,
          { interval: serverInterval, retryAfterSeconds: serverInterval },
        );
      }
      lastPolledAt = arrived;
      return pollTimes.length === 1
        ? pendingError(
            "authorization_pending",
            "The owner has not allowed this sign-in yet; keep polling",
            { interval: serverInterval, expiresAt: START.expiresAt },
          )
        : { status: 200, body: KEY };
    });
    let slowBeforeFetchMs = 88_000;
    const slowFetch: typeof fetch = async (input, init) => {
      if (
        String(input).endsWith("/v1/agent-sign-in/collect") &&
        slowBeforeFetchMs > 0
      ) {
        clock.now += slowBeforeFetchMs;
        slowBeforeFetchMs = 0;
      }
      return fetch(input, init);
    };
    const firstSleeps: number[] = [];
    const first = await cli(["login", "--json"], {
      now: () => clock.now,
      fetch: slowFetch,
      sleeps: firstSleeps,
      onSleep: (ms) => {
        clock.now += ms;
      },
    });
    expect(first.code).toBe(2);
    expect(first.json.error).toMatchObject({ code: "sign_in_pending" });
    expect(slowDowns).toBe(0);
    expect(pollTimes).toEqual([start + 88_000]);
    expect(firstSleeps).toEqual([2000]);
    expect(clock.now - start).toBe(90_000);
    expect(await readConfig()).toEqual({
      signIn: startAnswer({
        nextPollAt: new Date(start + 93_000).toISOString(),
      }),
    });

    const secondSleeps: number[] = [];
    const second = await cli(["login", "--json"], {
      now: () => clock.now,
      fetch: slowFetch,
      sleeps: secondSleeps,
      onSleep: (ms) => {
        clock.now += ms;
      },
    });
    expect(second.code).toBe(0);
    expect(slowDowns).toBe(0);
    expect(pollTimes).toEqual([start + 88_000, start + 93_000]);
    expect(secondSleeps).toEqual([3000]);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("never sends a stored key to another API address", async () => {
    await seedConfig({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: "https://old-api.test",
    });
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json.error).toMatchObject({ code: "sign_in_pending" });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(api.requests.some((request) => request.headers.authorization)).toBe(
      false,
    );
  });

  it("stores the pending request's address together with its collected key", async () => {
    await seedConfig({
      apiUrl: "https://old-api.test",
      signIn: startAnswer(),
    });
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(0);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("sends no organizationId with the collection when none was asked for", async () => {
    await seedConfig({ signIn: startAnswer() });
    const bodies: unknown[] = [];
    api.on("POST /v1/agent-sign-in/collect", (request) => {
      bodies.push(request.body);
      return { status: 200, body: KEY };
    });
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(0);
    expect(bodies).toEqual([{ requestId: START.requestId }]);
  });

  it("keeps one 90 s deadline for the whole login command, including the stored-key check", async () => {
    await seedConfig({
      apiKey: "okc_old",
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
    api.on(
      "GET /v1/api-key",
      apiError(401, "unauthenticated", "Invalid API key"),
    );
    api.on("POST /v1/agent-sign-in", { status: 201, body: startAnswer() });
    api.on(
      "POST /v1/agent-sign-in/collect",
      pendingError(
        "authorization_pending",
        "The owner has not allowed this sign-in yet; keep polling",
        { interval: 5, expiresAt: START.expiresAt },
      ),
    );
    const start = Date.UTC(2026, 0, 1);
    const clock = { now: start };
    const slowFetch: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/v1/api-key")) {
        clock.now += 10_000;
      }
      return fetch(input, init);
    };
    // In a terminal the run that starts the sign-in also waits for it.
    const result = await cli(["login"], {
      terminal: true,
      now: () => clock.now,
      fetch: slowFetch,
      onSleep: (ms) => {
        clock.now += ms;
      },
    });
    expect(result.code).toBe(2);
    expect(result.stdout).toMatch(/^Still waiting for the owner after 90 s\. /);
    expect(clock.now - start).toBe(90_000);
  });

  it("passes the remaining deadline to the identity and organization-name calls", async () => {
    await seedConfig({
      apiKey: "okc_stored",
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
    const signals: Record<string, AbortSignal | undefined> = {};
    const recordingFetch: typeof fetch = (input, init) => {
      const path =
        new URL(String(input)).pathname.replace(
          /^\/v1\/organizations\/[^/]+/,
          "",
        ) || "/";
      signals[path] = init?.signal ?? undefined;
      return fetch(input, init);
    };
    const stored = await cli(["login", "--json"], { fetch: recordingFetch });
    expect(stored.code).toBe(0);
    expect(signals["/v1/api-key"]).toBeInstanceOf(AbortSignal);
    expect(signals["/"]).toBeInstanceOf(AbortSignal);

    delete signals["/v1/api-key"];
    delete signals["/"];
    const explicit = await cli(["login", "--api-key", "okc_flag", "--json"], {
      env: withoutEnv,
      fetch: recordingFetch,
    });
    expect(explicit.code).toBe(0);
    expect(signals["/v1/api-key"]).toBeInstanceOf(AbortSignal);
    expect(signals["/"]).toBeInstanceOf(AbortSignal);
  });

  it("prints the organization id when its name cannot be read within the deadline", async () => {
    await seedConfig({ signIn: startAnswer() });
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const start = Date.UTC(2026, 0, 1);
    const clock = { now: start };
    const slowFetch: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/v1/agent-sign-in/collect")) {
        clock.now += 90_000;
      }
      return fetch(input, init);
    };
    const result = await cli(["login"], {
      now: () => clock.now,
      fetch: slowFetch,
    });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      `Signed in to ${ORGANIZATION} (${ORGANIZATION}) as "${KEY.name}".`,
    );
    expect(result.stdout).not.toContain("Test organization");
    expect(requestLines()).not.toContain("GET /");
  });
});

describe("A pending sign-in resumes only for the organisation and at the address the server stored when it started; if this computer now names another organisation or address, `okconsent login` refuses with one message and changes nothing.", () => {
  const ELSEWHERE = "https://elsewhere.test";
  const carryOn = (pronoun: "it" | "them") =>
    `Run \`okconsent login\` without ${pronoun} to carry on with this sign-in, or \`okconsent login --new\` to start a new one.`;

  /**
   * Seeds a stored key beside the waiting sign-in, runs `login --json`, and
   * expects the one refusal: no request leaves, no byte of the file changes.
   */
  async function expectRefusal(
    signIn: Record<string, unknown>,
    argv: string[],
    env: Record<string, string | undefined>,
    message: string,
  ) {
    const seeded = JSON.stringify({
      apiKey: "okc_stored",
      organizationId: "org_stored",
      apiUrl: api.url,
      cdnUrl: "https://cdn.test",
      signIn,
    });
    await writeFile(join(configDir, "config.json"), seeded);
    const { sent, fetch: recording } = recordingFetch();
    const result = await cli(["login", ...argv, "--json"], {
      env: { ...withoutEnv, ...env },
      fetch: recording,
    });
    expect(result.code).toBe(1);
    expect(result.json).toEqual({
      ok: false,
      command: "login",
      error: {
        code: "sign_in_mismatch",
        message,
        details: {
          organizationId: signIn.organizationId,
          apiUrl: signIn.apiUrl,
        },
      },
    });
    expect(sent).toEqual([]);
    expect(await readFile(join(configDir, "config.json"), "utf8")).toBe(seeded);
  }

  it("resumes with the same organisation and address, named by flag or environment", async () => {
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    for (const named of [
      { argv: ["--organization", ORGANIZATION], env: {} },
      { argv: [], env: { OKCONSENT_ORGANIZATION: ORGANIZATION } },
    ]) {
      api.requests.length = 0;
      await seedConfig({
        signIn: startAnswer({ organizationId: ORGANIZATION }),
      });
      const result = await cli(["login", ...named.argv, "--json"], {
        env: { ...withoutEnv, OKCONSENT_API_URL: api.url, ...named.env },
      });
      expect(result.code).toBe(0);
      expect(requestLines()).toEqual([
        "POST /v1/agent-sign-in/collect",
        "GET /",
      ]);
      expect(await readConfig()).toEqual({
        apiKey: KEY.key,
        organizationId: ORGANIZATION,
        apiUrl: api.url,
      });
    }
  });

  it("refuses another --organization, for a request with or without an organisation", async () => {
    await expectRefusal(
      startAnswer({ organizationId: ORGANIZATION }),
      ["--organization", "org_other"],
      {},
      `This sign-in was started for organization ${ORGANIZATION}, but --organization names org_other. ${carryOn("it")}`,
    );
    await expectRefusal(
      startAnswer(),
      ["--organization", "org_other"],
      {},
      `This sign-in was started without an organization (the owner chooses one when allowing it), but --organization names org_other. ${carryOn("it")}`,
    );
  });

  it("refuses another OKCONSENT_ORGANIZATION", async () => {
    await expectRefusal(
      startAnswer({ organizationId: ORGANIZATION }),
      [],
      { OKCONSENT_ORGANIZATION: "org_other" },
      `This sign-in was started for organization ${ORGANIZATION}, but OKCONSENT_ORGANIZATION names org_other. ${carryOn("it")}`,
    );
  });

  it("refuses another address through the environment, and both at once with one message", async () => {
    await expectRefusal(
      startAnswer({ organizationId: ORGANIZATION }),
      [],
      { OKCONSENT_API_URL: ELSEWHERE },
      `This sign-in was started at ${api.url}, but this computer now uses the API address ${ELSEWHERE}. ${carryOn("it")}`,
    );
    await expectRefusal(
      startAnswer({ organizationId: ORGANIZATION }),
      [],
      { OKCONSENT_API_URL: ELSEWHERE, OKCONSENT_ORGANIZATION: "org_other" },
      `This sign-in was started for organization ${ORGANIZATION} at ${api.url}, but OKCONSENT_ORGANIZATION names org_other and this computer now uses the API address ${ELSEWHERE}. ${carryOn("them")}`,
    );
  });

  it("says the refusal as one line on stderr without --json", async () => {
    await seedConfig({ signIn: startAnswer({ organizationId: ORGANIZATION }) });
    const result = await cli(["login", "--organization", "org_other"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      `Error (sign_in_mismatch): This sign-in was started for organization ${ORGANIZATION}, but --organization names org_other. ${carryOn("it")}\n`,
    );
    expect(requestLines()).toEqual([]);
  });

  it("resumes at the stored address when the stored key was collected at another, and sends that key nowhere", async () => {
    await seedConfig({
      apiKey: "okc_stored",
      organizationId: "org_stored",
      apiUrl: "https://old-api.test",
      signIn: startAnswer(),
    });
    api.on("POST /v1/agent-sign-in/collect", { status: 200, body: KEY });
    const { sent, fetch: recording } = recordingFetch();
    const result = await cli(["login", "--json"], {
      env: { ...withoutEnv, OKCONSENT_API_URL: undefined },
      fetch: recording,
    });
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({ apiUrl: api.url });
    expect(sent).toEqual([
      { url: `${api.url}/v1/agent-sign-in/collect`, authorization: null },
      {
        url: `${api.url}/v1/organizations/${ORGANIZATION}`,
        authorization: `Bearer ${KEY.key}`,
      },
    ]);
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: ORGANIZATION,
      apiUrl: api.url,
    });
  });

  it("starts a new sign-in when none waits and keeps what the API answered", async () => {
    const answer = startAnswer();
    api.on("POST /v1/agent-sign-in", { status: 201, body: answer });
    const result = await cli([
      "login",
      "--organization",
      "org_other",
      "--json",
    ]);
    expect(result.code).toBe(2);
    expect(result.json.error).toMatchObject({ code: "sign_in_pending" });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(await readConfig()).toEqual({ signIn: answer });
  });

  it("never resumes a waiting request of the earlier local format and starts a new sign-in instead", async () => {
    await seedConfig({
      pendingSignIn: earlierRecord({
        requestId: "req_earlier",
        organizationId: "org_other",
      }),
    });
    const answer = startAnswer();
    api.on("POST /v1/agent-sign-in", { status: 201, body: answer });
    const result = await cli(["login", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json.error).toMatchObject({ code: "sign_in_pending" });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(await readConfig()).toEqual({ signIn: answer });
  });

  it("clears a refused, expired or used request and keeps everything else", async () => {
    for (const [answer, code] of [
      [
        apiError(403, "access_denied", "The owner declined this sign-in"),
        "sign_in_refused",
      ],
      [
        apiError(409, "expired_token", "This sign-in request has expired"),
        "sign_in_expired",
      ],
      [
        apiError(409, "used", "This sign-in was already used"),
        "sign_in_expired",
      ],
    ] as const) {
      api.requests.length = 0;
      await seedConfig({
        cdnUrl: "https://cdn.test",
        signIn: startAnswer({ organizationId: ORGANIZATION }),
      });
      api.on("POST /v1/agent-sign-in/collect", answer);
      const result = await cli(["login", "--json"]);
      expect(result.code).toBe(1);
      expect(result.json.error).toMatchObject({ code });
      expect(requestLines()).toEqual(["POST /v1/agent-sign-in/collect"]);
      expect(await readConfig()).toEqual({ cdnUrl: "https://cdn.test" });
    }
  });

  it("starts a new sign-in with --new instead of one this computer no longer names", async () => {
    await seedConfig({
      signIn: startAnswer({
        requestId: "req_before",
        organizationId: ORGANIZATION,
      }),
    });
    const answer = startAnswer();
    api.on("POST /v1/agent-sign-in", { status: 201, body: answer });
    const result = await cli([
      "login",
      "--new",
      "--organization",
      "org_other",
      "--json",
    ]);
    expect(result.code).toBe(2);
    expect(result.json.error).toMatchObject({ code: "sign_in_pending" });
    expect(requestLines()).toEqual(["POST /v1/agent-sign-in"]);
    expect(await readConfig()).toEqual({ signIn: answer });
  });
});

describe("The start sends the organisation the agent asks for, and for the rest of the sign-in the command line keeps only what the server answered.", () => {
  const startRequests = () =>
    api.requests.filter(
      (request) =>
        request.method === "POST" && request.path === "/v1/agent-sign-in",
    );

  it("sends the organisation asked for with --organization or OKCONSENT_ORGANIZATION, keeps the API's answer and spells out nothing in next", async () => {
    api.on("POST /v1/agent-sign-in", startEchoing());
    for (const asked of [
      { argv: ["--organization", "org_other"], env: {} },
      { argv: [], env: { OKCONSENT_ORGANIZATION: "org_other" } },
    ]) {
      api.requests.length = 0;
      await seedConfig({});
      const result = await cli(["login", ...asked.argv, "--json"], {
        env: { ...withoutEnv, ...asked.env },
      });
      expect(result.code).toBe(2);
      expect(startRequests().map((request) => request.body)).toEqual([
        { organizationId: "org_other" },
      ]);
      expect(await readConfig()).toEqual({
        signIn: startAnswer({ organizationId: "org_other" }),
      });
      expect(result.json.error).toMatchObject({
        code: "sign_in_pending",
        details: { next: "okconsent login" },
      });
    }
  });

  it("sends no organisation when none is asked for, and next spells out nothing, after --new too", async () => {
    api.on("POST /v1/agent-sign-in", startEchoing());
    for (const argv of [[], ["--new"]]) {
      api.requests.length = 0;
      await seedConfig({
        apiKey: "okc_stored",
        organizationId: ORGANIZATION,
        apiUrl: "https://old-api.test",
      });
      const result = await cli(["login", ...argv, "--json"]);
      expect(result.code).toBe(2);
      const [start] = startRequests();
      expect(start?.body).toBeUndefined();
      expect(start?.headers["content-type"]).toBeUndefined();
      expect((await readConfig()).signIn).toEqual(startAnswer());
      expect(result.json.error).toMatchObject({
        code: "sign_in_pending",
        details: { next: "okconsent login" },
      });
    }
  });

  it("keeps the organisation and the address the API answered, and resumes there with nothing given", async () => {
    const answering = await startMockApi();
    try {
      serveSites(answering, []);
      api.on("POST /v1/agent-sign-in", startEchoing(answering.url));
      const started = await cli([
        "login",
        "--organization",
        ORGANIZATION,
        "--json",
      ]);
      expect(started.code).toBe(2);
      expect(await readConfig()).toEqual({
        signIn: startAnswer({
          organizationId: ORGANIZATION,
          apiUrl: answering.url,
        }),
      });
      expect(started.json.error).toMatchObject({
        details: { next: "okconsent login" },
      });

      answering.on("POST /v1/agent-sign-in/collect", {
        status: 200,
        body: KEY,
      });
      const { sent, fetch: recording } = recordingFetch(answering.url);
      const collected = await cli(["login", "--json"], {
        env: { ...withoutEnv, OKCONSENT_API_URL: undefined },
        fetch: recording,
      });
      expect(collected.code).toBe(0);
      expect(collected.json).toMatchObject({ apiUrl: answering.url });
      expect(sent.map((request) => request.url)).toEqual([
        `${answering.url}/v1/agent-sign-in/collect`,
        `${answering.url}/v1/organizations/${ORGANIZATION}`,
      ]);
      expect(answering.requests[0]?.body).toEqual({
        requestId: START.requestId,
      });
      expect(await readConfig()).toEqual({
        apiKey: KEY.key,
        organizationId: ORGANIZATION,
        apiUrl: answering.url,
      });
    } finally {
      await answering.close();
    }
  });

  it("resumes with nothing given: collects with the request id alone and keeps the organisation the API answered", async () => {
    await seedConfig({
      apiKey: "okc_stored",
      organizationId: ORGANIZATION,
      apiUrl: api.url,
      signIn: startAnswer({ organizationId: "org_other" }),
    });
    api.on("POST /v1/agent-sign-in/collect", {
      status: 200,
      body: { ...KEY, organizationId: "org_other" },
    });
    const result = await cli(["login", "--json"], {
      env: { ...withoutEnv, OKCONSENT_API_URL: undefined },
    });
    expect(result.code).toBe(0);
    expect(requestLines()[0]).toBe("POST /v1/agent-sign-in/collect");
    expect(api.requests[0]?.body).toEqual({ requestId: START.requestId });
    expect(await readConfig()).toEqual({
      apiKey: KEY.key,
      organizationId: "org_other",
      apiUrl: api.url,
    });
  });

  it("after a refusal names the command that starts again, with --new only where a stored key would stop it", async () => {
    api.on(
      "POST /v1/agent-sign-in/collect",
      apiError(403, "access_denied", "The owner declined this sign-in"),
    );
    for (const [stored, command] of [
      [{}, "okconsent login"],
      [
        { apiKey: "okc_stored", organizationId: ORGANIZATION },
        "okconsent login --new",
      ],
    ] as const) {
      await seedConfig({ ...stored, signIn: startAnswer() });
      const result = await cli(["login", "--json"]);
      expect(result.json.error).toEqual({
        code: "sign_in_refused",
        message: `The owner refused this sign-in. You cannot continue without access. Run \`${command}\` again to start a new one.`,
        details: null,
      });
    }
  });
});

describe("the sign-in wait's HTTP bound", () => {
  it("aborts a hanging collect at the deadline and ends with sign_in_pending", async () => {
    const runtime: Runtime = {
      env: {},
      cwd,
      fetch,
      sleep: async () => {},
      pollIntervalMs: 1,
      stdout: () => {},
      stderr: () => {},
      now: () => Date.now(),
    };
    const hanging = {
      collectAgentSignIn: (_requestId: string, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () =>
            reject(new CliError("network_error", "The operation timed out")),
          );
        }),
    } as unknown as ApiClient;
    const started = Date.now();
    await expect(
      waitForSignIn(runtime, hanging, startAnswer(), 0.05, "okconsent login"),
    ).rejects.toMatchObject({ code: "sign_in_pending" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
