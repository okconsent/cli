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
import type { OwnerWaits } from "../api";
import {
  apiError,
  fakeSite,
  type MockApi,
  ORGANIZATION,
  serveSites,
  startMockApi,
} from "../testing/mock-api";
import { cleanupTempDirs, makeTempDir, runCli } from "../testing/run";
import { retryCommand } from "./owner-wait";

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
  api.on("GET /sites/:siteId/draft", {
    status: 200,
    body: { number: 3, status: "draft", revision: 4 },
  });
});
afterEach(cleanupTempDirs);

const cli = (
  argv: string[],
  extra: Partial<Parameters<typeof runCli>[1]> = {},
) => runCli(argv, { api, cwd, configDir, ...extra });

const requestLines = () =>
  api.requests.map((request) => `${request.method} ${request.path}`);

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

const OWNER_ITEM = {
  id: "item_tracker",
  name: "tracker.example",
  sentence: "Decide whether tracker.example waits for consent.",
  url: "https://app.test/organizations/org_1/sites/site_1?task=item%3Ahost%3Atracker.example#next",
};
const OWNER_APPROVAL = {
  id: "apr_1",
  kind: "remove-tool",
  createdAt: "2026-01-01T00:00:00.000Z",
  sentence: "Approve or decline removing your old cookie banner.",
  url: "https://app.test/organizations/org_1/approvals/apr_1",
};
const OWNER_DETAILS = {
  sentence:
    "Under “Details for your banner”, fill in what your banner still lacks.",
  url: "https://app.test/organizations/org_1/sites/site_1?task=details#next",
};
const OWNER_PUBLISH = {
  sentence: "Choose “Make the banner available” on your site's overview.",
  url: "https://app.test/organizations/org_1/sites/site_1",
};

function ownerWaits(
  overrides: Partial<Omit<OwnerWaits, "state">> & {
    state?: Partial<OwnerWaits["state"]>;
  } = {},
): OwnerWaits {
  const { state, ...rest } = overrides;
  const base = {
    siteId: "site_1",
    language: "en" as const,
    waiting: true,
    items: [OWNER_ITEM],
    approvals: [],
    details: null,
    publish: null,
    held: [],
    state: {
      draft: 3,
      liveVersion: null,
      publication: null,
      next: "owner" as const,
      publishGoesLive: false,
      ...state,
    },
    overviewUrl: "https://app.test/organizations/org_1/sites/site_1",
    ...rest,
  };
  return {
    ...base,
    publishAfterDetails:
      rest.publishAfterDetails ??
      (base.details !== null &&
        (base.items.length > 0 || base.approvals.length > 0)),
  };
}

const waitingForDecision = (overrides: Partial<OwnerWaits> = {}) =>
  ownerWaits(overrides);

const waitingForDetails = () =>
  ownerWaits({ items: [], approvals: [], details: OWNER_DETAILS });

const waitingForDetailsThenPublish = () =>
  ownerWaits({
    items: [],
    approvals: [],
    details: OWNER_DETAILS,
    publishAfterDetails: true,
  });

function nothingWaits(state: Partial<OwnerWaits["state"]> = {}): OwnerWaits {
  return ownerWaits({
    waiting: false,
    items: [],
    approvals: [],
    details: null,
    publish: null,
    state: {
      draft: null,
      liveVersion: null,
      publication: null,
      next: "none",
      publishGoesLive: true,
      ...state,
    },
  });
}

const ownerPending = (waits: OwnerWaits) =>
  apiError(409, "owner_decisions_pending", "The owner has to decide", {
    ...waits,
  } as unknown as Record<string, unknown>);

const EXPECTED_DECISION_MESSAGE =
  "The owner has to decide in the dashboard, then make the banner available once. Send them each link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after their last answer.";

describe("publish waits for the owner", () => {
  it("writes the owner's links before the first sleep and reports their live publication", async () => {
    const pending = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(pending));
    let polls = 0;
    api.on("GET /sites/:siteId/waiting", () => {
      polls += 1;
      return {
        status: 200,
        body:
          polls === 1
            ? pending
            : nothingWaits({
                liveVersion: 3,
                publication: { version: 3, status: "live" },
              }),
      };
    });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("live")] },
    });
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    siteOnVersion(3);
    const sleeps: number[] = [];
    let stderrBeforeFirstSleep = "";
    const result = await cli(["publish", "--json"], {
      sleeps,
      onSleep: (_ms, output) => {
        if (sleeps.length === 1) stderrBeforeFirstSleep = output.stderr;
      },
    });
    expect(result.code).toBe(0);
    expect(result.json).toMatchSnapshot();
    expect(sleeps).toEqual([10000, 10000]);
    expect(stderrBeforeFirstSleep).toBe(
      `${EXPECTED_DECISION_MESSAGE} This command now waits until they have published, up to 90 s, and ends with exit 0 when the banner is live.\n- Decide whether tracker.example waits for consent. ${OWNER_ITEM.url}\n`,
    );
    expect(stderrBeforeFirstSleep).not.toContain("npx");
    expect(result.stderr).toBe(stderrBeforeFirstSleep);
  });

  it("ends with exit 1 after 90 s of waiting, with the command to run again", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    api.on("GET /sites/:siteId/waiting", { status: 200, body: waits });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(1);
    expect(result.json).toMatchSnapshot();
    expect(sleeps).toEqual(Array(9).fill(10000));
    const error = result.json.error as {
      code: string;
      message: string;
      details: Record<string, unknown>;
    };
    expect(error.details).toEqual({
      ...waits,
      next: "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json",
    });
    expect(error.message).toMatch(/^Still waiting for the owner after 90 s\. /);
    expect(result.stderr).toBe(
      `${EXPECTED_DECISION_MESSAGE} This command now waits until they have published, up to 90 s, and ends with exit 0 when the banner is live.\n- Decide whether tracker.example waits for consent. ${OWNER_ITEM.url}\nStill waiting for the owner (30 s).\nStill waiting for the owner (60 s).\n`,
    );
    expect(result.stderr).not.toContain("npx");
  });

  it("limits the owner wait with --timeout", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    api.on("GET /sites/:siteId/waiting", { status: 200, body: waits });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json", "--timeout", "30"], {
      sleeps,
    });
    expect(result.code).toBe(1);
    expect(sleeps).toEqual([10000, 10000, 10000]);
    expect(result.json).toMatchObject({
      error: {
        code: "owner_decisions_pending",
        message: expect.stringContaining(
          "Still waiting for the owner after 30 s.",
        ),
        details: {
          next: "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json --timeout 30",
        },
      },
    });
  });

  it("does not ask again to send links with --links-sent, and names that flag in the command to run again", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    api.on("GET /sites/:siteId/waiting", { status: 200, body: waits });
    const sleeps: number[] = [];
    let stderrBeforeFirstSleep = "";
    const result = await cli(["publish", "--json", "--links-sent"], {
      sleeps,
      onSleep: (_ms, output) => {
        if (sleeps.length === 1) stderrBeforeFirstSleep = output.stderr;
      },
    });
    expect(result.code).toBe(1);
    expect(sleeps).toEqual(Array(9).fill(10000));
    expect(stderrBeforeFirstSleep).toBe(
      "Still waiting for the owner, up to 90 s. You sent them the links already: do not write to them again.\n",
    );
    expect(result.stderr).not.toContain("Send them");
    expect(result.stderr).not.toContain(OWNER_ITEM.url);
    const error = result.json.error as {
      message: string;
      details: { next: string };
    };
    expect(error.message).toBe(
      "Still waiting for the owner after 90 s. You sent them the links already: do not write to them again. Run `npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json` again right away, for up to about 30 minutes in all; then tell the owner you carry on once they say so.",
    );
    expect(error.message).not.toContain("Send them");
    expect(error.message).not.toContain(OWNER_ITEM.url);
    expect(error.details.next).toBe(
      "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json",
    );
  });

  it("answers at once with --no-wait, the CLI's message and the command without --no-wait", async () => {
    const waits = waitingForDecision({
      approvals: [OWNER_APPROVAL],
      details: OWNER_DETAILS,
    });
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    const sleeps: number[] = [];
    const result = await cli(["publish", "--no-wait", "--json"], { sleeps });
    expect(result.code).toBe(1);
    expect(result.json).toMatchSnapshot();
    expect(sleeps).toEqual([]);
    expect(requestLines()).toEqual([
      "GET /sites/site_1/draft",
      "POST /sites/site_1/publish",
    ]);
    expect(result.stderr).toBe("");
    const next =
      "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json";
    expect((result.json.error as { message: string }).message).toBe(
      `${EXPECTED_DECISION_MESSAGE} Then run \`${next}\`: it waits until they have published and ends with exit 0 when the banner is live.\n- ${OWNER_ITEM.sentence} ${OWNER_ITEM.url}\n- ${OWNER_APPROVAL.sentence} ${OWNER_APPROVAL.url}\n- ${OWNER_DETAILS.sentence} ${OWNER_DETAILS.url}`,
    );
    const error = result.json.error as { details: Record<string, unknown> };
    expect(error.details.next).toBe(next);
  });

  it("names the publish link when only the owner has to make the banner available", async () => {
    const waits = waitingForDecision({
      items: [],
      publish: OWNER_PUBLISH,
    });
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    const result = await cli(["publish", "--no-wait", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      error: {
        code: "owner_decisions_pending",
        details: { publish: OWNER_PUBLISH },
      },
    });
    expect((result.json.error as { message: string }).message).toContain(
      `\n- ${OWNER_PUBLISH.sentence} ${OWNER_PUBLISH.url}`,
    );
  });

  it("waits for the owner's publication after saving the details when an earlier decision still waits", async () => {
    const waits = waitingForDetailsThenPublish();
    let posts = 0;
    api.on("POST /sites/:siteId/publish", () => {
      posts += 1;
      return posts === 1
        ? ownerPending(waits)
        : { status: 200, body: published };
    });
    let polls = 0;
    api.on("GET /sites/:siteId/waiting", () => {
      polls += 1;
      return {
        status: 200,
        body:
          polls === 1
            ? ownerWaits({
                items: [],
                approvals: [],
                details: null,
                publish: OWNER_PUBLISH,
              })
            : nothingWaits({
                liveVersion: 3,
                publication: { version: 3, status: "live" },
              }),
      };
    });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("live")] },
    });
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    siteOnVersion(3);
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(posts).toBe(1);
    expect(sleeps).toEqual([10000, 10000]);
    expect(result.stderr).toContain(
      "The owner has to fill in what the banner still lacks in the dashboard and save it, then make the banner available once. Send them the link below once, with its sentence, and tell them to choose „Banner bereitstellen“ (“Make the banner available”) on the overview after saving it.",
    );
    expect(result.stderr).toContain(
      `\n- ${OWNER_DETAILS.sentence} ${OWNER_DETAILS.url}\n`,
    );
    expect(result.stderr).toContain(`\nOverview: ${waits.overviewUrl}`);
    expect(result.stderr).not.toContain("saving it completes their part");
  });

  it("names the owner's details link and banner-available step in the error with --no-wait", async () => {
    const waits = waitingForDetailsThenPublish();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    const result = await cli(["publish", "--no-wait", "--json"]);
    expect(result.code).toBe(1);
    const message = (result.json.error as { message: string }).message;
    expect(message).toContain(
      "The owner has to fill in what the banner still lacks in the dashboard and save it, then make the banner available once.",
    );
    expect(message).toContain("on the overview after saving it.");
    expect(message).toContain(
      "- Under “Details for your banner”, fill in what your banner still lacks.",
    );
    expect(message).not.toContain("saving it completes their part");
    expect(result.json).toMatchObject({
      error: {
        details: { publishAfterDetails: true, publish: null },
      },
    });
  });

  it("publishes again when only the details waited and the owner saved them", async () => {
    const detailsWait = waitingForDetails();
    let posts = 0;
    api.on("POST /sites/:siteId/publish", () => {
      posts += 1;
      return posts === 1
        ? ownerPending(detailsWait)
        : { status: 200, body: published };
    });
    let polls = 0;
    api.on("GET /sites/:siteId/waiting", () => {
      polls += 1;
      return {
        status: 200,
        body:
          polls === 1
            ? detailsWait
            : nothingWaits({
                draft: 3,
                next: "publish",
              }),
      };
    });
    serveBundles(bundleOf("live"));
    siteOnVersion(3);
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { publishedVersion: 3 },
      version: { number: 3 },
      bundle: { status: "live" },
    });
    expect(posts).toBe(2);
    expect(
      api.requests
        .filter((request) => request.method === "POST")
        .map((request) => request.body),
    ).toEqual([{ version: 3 }, { version: 3 }]);
    expect(sleeps).toEqual([10000, 10000, 1000, 1000]);
    expect(result.stderr).toContain(
      "This command now waits until they have saved, publishes then, and ends with exit 0 when the banner is live.",
    );
    expect(result.stderr).toContain(
      `\n- ${OWNER_DETAILS.sentence} ${OWNER_DETAILS.url}\n`,
    );
    expect(result.stderr).not.toContain("npx");
  });

  it("runs the suggested command after the setup ended and reports the live publication", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    const first = await cli(["publish", "--no-wait", "--json"]);
    expect(first.code).toBe(1);
    const next = (first.json.error as { details: { next: string } }).details
      .next;
    expect(next).toBe(
      "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json",
    );

    // The setup has ended, there is no draft, and repeating the publish of
    // the newest publication answers it unchanged.
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        liveVersion: 3,
        publication: { version: 3, status: "live" },
        publishGoesLive: false,
      }),
    });
    api.on("POST /sites/:siteId/publish", {
      status: 200,
      body: {
        site: fakeSite({ status: "live", currentPublishedVersion: 3 }),
        version: { number: 3, status: "published", revision: 4 },
        bundle: bundleOf("live"),
      },
    });
    api.requests.length = 0;
    const argv = next.replace(/^npx --yes @okconsent\/cli /, "").split(" ");
    const result = await cli(argv);
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { status: "live", publishedVersion: 3 },
      version: { number: 3 },
      bundle: { status: "live" },
    });
    expect(requestLines()).toEqual(["POST /sites/site_1/publish"]);
    expect(api.requests[0]?.body).toEqual({ version: 3 });
  });

  it("waits for the bundle when the owner's publication is pending on the last owner poll", async () => {
    const pending = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(pending));
    let polls = 0;
    api.on("GET /sites/:siteId/waiting", () => {
      polls += 1;
      // The ninth poll comes at 90 s, the end of the owner's budget.
      return {
        status: 200,
        body:
          polls < 9
            ? pending
            : nothingWaits({
                publication: { version: 3, status: "pending" },
              }),
      };
    });
    serveBundles(bundleOf("live"));
    siteOnVersion(3);
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { publishedVersion: 3 },
      bundle: { status: "live" },
    });
    // Nine owner polls, then one wait for the bundle: no owner_decisions_pending.
    expect(sleeps).toEqual([...Array(9).fill(10000), 1000]);
  });

  it("keeps waiting when a publication of another version is live", async () => {
    const pending = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(pending));
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        liveVersion: 2,
        publication: { version: 2, status: "live" },
      }),
    });
    const sleeps: number[] = [];
    const result = await cli(
      ["publish", "--version", "3", "--json", "--timeout", "20"],
      { sleeps },
    );
    expect(result.code).toBe(1);
    expect(sleeps).toEqual([10000, 10000]);
    expect(result.json).toMatchObject({
      error: {
        code: "owner_decisions_pending",
        details: { state: { publication: { version: 2, status: "live" } } },
      },
    });
  });

  it("exits 0 with the owner's live publication when publish runs again without a draft", async () => {
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        liveVersion: 3,
        publication: { version: 3, status: "live" },
      }),
    });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("live")] },
    });
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    siteOnVersion(3);
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(sleeps).toEqual([]);
    expect(result.json).toMatchSnapshot();
    expect(requestLines()).not.toContain("POST /sites/site_1/publish");

    const text = await cli(["publish"]);
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe(
      "The owner's publication of version 3 of site site_1 is live since 2026-01-02T00:00:20.000Z.",
    );
    expect(text.stdout).toContain("Script: https://cdn.test/s/site_1.js");
    expect(text.stdout).toContain(
      "Run `okconsent verify` to check the install.",
    );
  });

  it("waits for the bundle of a pending owner publication when publish runs again without a draft", async () => {
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        publication: { version: 3, status: "pending" },
      }),
    });
    serveBundles(bundleOf("live"));
    siteOnVersion(3);
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json"], { sleeps });
    expect(result.code).toBe(0);
    expect(result.json).toMatchObject({
      site: { publishedVersion: 3 },
      bundle: { status: "live" },
    });
    expect(sleeps).toEqual([1000]);
  });

  it("says a pending owner publication is published with its bundle pending, never live", async () => {
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        publication: { version: 3, status: "pending" },
      }),
    });
    api.on("GET /sites/:siteId/bundles", {
      status: 200,
      body: { bundles: [bundleOf("pending")] },
    });
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    const json = await cli(["publish", "--no-wait", "--json"]);
    expect(json.code).toBe(0);
    expect(json.json).toMatchSnapshot();
    const text = await cli(["publish", "--no-wait"]);
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe(
      "The owner's publication of version 3 of site site_1 is published; its bundle is pending (the worker is building it).",
    );
    expect(text.stdout).not.toContain("is live");
  });

  it("uses the bundle_failed path for a failed owner publication without saying it is live", async () => {
    const pending = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(pending));
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        publication: { version: 3, status: "pending" },
      }),
    });
    serveBundles(bundleOf("failed", { error: "upload failed" }));
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: {
        code: "bundle_failed",
        details: {
          version: { number: 3 },
          bundle: { status: "failed", error: "upload failed" },
        },
      },
    });
    const error = result.json.error as { message: string };
    expect(error.message).toContain(
      "The owner's publication of version 3 of site site_1, but its bundle failed: upload failed.",
    );
    expect(error.message).not.toContain("is live");
  });

  it("uses the bundle_superseded path for a superseded owner publication without saying it is live", async () => {
    const pending = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(pending));
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        publication: { version: 3, status: "pending" },
      }),
    });
    serveBundles(bundleOf("superseded"));
    api.on("GET /sites/:siteId/versions/:number", {
      status: 200,
      body: { number: 3, status: "published", revision: 4 },
    });
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({
      ok: false,
      error: { code: "bundle_superseded" },
    });
    const error = result.json.error as { message: string };
    expect(error.message).toContain(
      "The owner's publication of version 3 of site site_1, but a later publication replaced its bundle before it went live.",
    );
    expect(error.message).not.toContain("is live");
  });

  it("stays no_draft where the site is not a setup the agent runs", async () => {
    api.on(
      "GET /sites/:siteId/draft",
      apiError(404, "not_found", "Draft not found"),
    );
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        liveVersion: 3,
        publication: { version: 3, status: "live" },
        publishGoesLive: false,
      }),
    });
    const result = await cli(["publish", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json).toMatchObject({ error: { code: "no_draft" } });
    expect(requestLines()).not.toContain("GET /sites/site_1/versions/3");
  });

  it("sleeps at most the remaining budget with --timeout 1", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    api.on("GET /sites/:siteId/waiting", { status: 200, body: waits });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json", "--timeout", "1"], {
      sleeps,
    });
    expect(result.code).toBe(1);
    expect(sleeps).toEqual([1000]);
    expect(result.json).toMatchObject({
      error: {
        message: expect.stringContaining(
          "Still waiting for the owner after 1 s.",
        ),
        details: {
          next: "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json --timeout 1",
        },
      },
    });
  });

  it("ends at 25 s with --timeout 25", async () => {
    const waits = waitingForDecision();
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    api.on("GET /sites/:siteId/waiting", { status: 200, body: waits });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json", "--timeout", "25"], {
      sleeps,
    });
    expect(result.code).toBe(1);
    expect(sleeps).toEqual([10000, 10000, 5000]);
    expect(sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(25000);
    expect(result.json).toMatchObject({
      error: {
        message: expect.stringContaining(
          "Still waiting for the owner after 25 s.",
        ),
        details: {
          next: "npx --yes @okconsent/cli publish --site site_1 --version 3 --links-sent --json --timeout 25",
        },
      },
    });
  });

  it("does not publish automatically once the owner budget has run out", async () => {
    const pending = waitingForDecision();
    let posts = 0;
    api.on("POST /sites/:siteId/publish", () => {
      posts += 1;
      return posts === 1
        ? ownerPending(pending)
        : {
            status: 200,
            body: {
              ...published,
              bundle: bundleOf("live"),
            },
          };
    });
    api.on("GET /sites/:siteId/waiting", {
      status: 200,
      body: nothingWaits({
        draft: 3,
        next: "publish",
      }),
    });
    const sleeps: number[] = [];
    const result = await cli(["publish", "--json", "--timeout", "10"], {
      sleeps,
    });
    expect(result.code).toBe(1);
    expect(sleeps).toEqual([10000]);
    expect(posts).toBe(1);
    expect(result.json).toMatchObject({
      error: {
        code: "owner_decisions_pending",
        message: expect.stringContaining(
          "Still waiting for the owner after 10 s.",
        ),
      },
    });
  });

  it("shell-quotes values and omits unsafe URL overrides from the command to run again", () => {
    const command = retryCommand(
      {
        positionals: [],
        values: {
          json: true,
          "no-wait": true,
          "api-key": "secret",
          timeout: "25 s",
          "api-url": "https://api.test/path",
          "cdn-url": "https://user:pass@cdn.test",
          "dashboard-url": "https://app.test/dash?x=1",
          organization: "org one",
        },
      },
      "site 1'x",
      3,
    );
    expect(command).toBe(
      "npx --yes @okconsent/cli publish --site 'site 1'\\''x' --version 3 --links-sent --json --timeout '25 s' --api-url https://api.test/path --organization 'org one'",
    );
    expect(command).not.toContain("--api-key");
    expect(command).not.toContain("secret");
    expect(command).not.toContain("--no-wait");
    expect(command).not.toContain("cdn.test");
    expect(command).not.toContain("app.test/dash");
  });

  it("quotes the site in details.next and leaves unsafe URL overrides out", async () => {
    const siteId = "site 1'x";
    const waits = waitingForDecision({ siteId });
    api.on("POST /sites/:siteId/publish", ownerPending(waits));
    const result = await cli([
      "publish",
      "--no-wait",
      "--json",
      "--site",
      siteId,
      "--organization",
      ORGANIZATION,
      "--api-url",
      api.url,
      "--cdn-url",
      "https://user:pass@cdn.test",
      "--dashboard-url",
      "https://app.test/dash?x=1",
    ]);
    expect(result.code).toBe(1);
    const next = (result.json.error as { details: { next: string } }).details
      .next;
    expect(next).toBe(
      `npx --yes @okconsent/cli publish --site 'site 1'\\''x' --version 3 --links-sent --json --api-url ${api.url} --organization ${ORGANIZATION}`,
    );
    expect(next).not.toContain("--no-wait");
    expect(next).not.toContain("--api-key");
    expect(next).not.toContain("cdn.test");
    expect(next).not.toContain("app.test/dash");
  });
});
