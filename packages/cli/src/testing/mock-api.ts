import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Site, SiteStatus } from "../api";

export const ORGANIZATION = "org_1";
const BASE = `/v1/organizations/${ORGANIZATION}`;

interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  params: Record<string, string>;
}

export interface MockResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Responder = MockResponse | ((request: RecordedRequest) => MockResponse);

/**
 * A local HTTP server that plays the API. Routes are `METHOD path` below the
 * organization, with `:name` segments for parameters.
 */
export interface MockApi {
  url: string;
  requests: RecordedRequest[];
  on(route: string, respond: Responder): void;
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

export const apiError = (
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> | null = null,
): MockResponse => ({ status, body: { error: { code, message, details } } });

interface Route {
  method: string;
  pattern: RegExp;
  names: string[];
  respond: Responder;
}

function compile(route: string, respond: Responder): Route {
  const [method = "GET", path = "/"] = route.split(" ");
  const names: string[] = [];
  const source = path
    .split("/")
    .map((segment) => {
      if (!segment.startsWith(":")) {
        return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
      names.push(segment.slice(1));
      return "([^/]+)";
    })
    .join("/");
  return { method, pattern: new RegExp(`^${source}$`), names, respond };
}

export async function startMockApi(): Promise<MockApi> {
  const routes: Route[] = [];
  const requests: RecordedRequest[] = [];

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://mock");
    const relative = url.pathname.startsWith(BASE)
      ? url.pathname.slice(BASE.length) || "/"
      : url.pathname;
    const method = request.method ?? "GET";
    let params: Record<string, string> = {};
    const route = routes.find((candidate) => {
      const match = candidate.pattern.exec(relative);
      if (candidate.method !== method || !match) return false;
      params = Object.fromEntries(
        candidate.names.map((name, index) => [
          name,
          decodeURIComponent(match[index + 1] ?? ""),
        ]),
      );
      return true;
    });
    const recorded: RecordedRequest = {
      method,
      path: relative,
      query: Object.fromEntries(url.searchParams),
      headers: request.headers,
      body: await readBody(request),
      params,
    };
    requests.push(recorded);
    const answer: MockResponse = route
      ? typeof route.respond === "function"
        ? route.respond(recorded)
        : route.respond
      : apiError(404, "not_found", `No mock for ${method} ${relative}`);
    response.writeHead(answer.status, {
      "content-type": "application/json",
      ...answer.headers,
    });
    response.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    on: (route, respond) => {
      routes.unshift(compile(route, respond));
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface FakeSite {
  id: string;
  name: string;
  domains: string[];
  status: "draft" | "live";
  paused: boolean;
  currentPublishedVersion: number | null;
  domainVerification: Site["domainVerification"];
  scheduledScans: Site["scheduledScans"];
  createdAt: string;
  updatedAt: string;
}

/** A site as the API shows it before its domain is verified. */
const UNVERIFIED: Pick<FakeSite, "domainVerification" | "scheduledScans"> = {
  domainVerification: { status: "unverified", verifiedAt: null, hosts: [] },
  scheduledScans: {
    status: "paused",
    reason: "domain_unverified",
    message:
      "Scheduled scans are paused because the domain is not verified. Scans you request stay available.",
  },
};

export const fakeSite = (overrides: Partial<FakeSite> = {}): FakeSite => ({
  id: "site_1",
  name: "Test site",
  domains: ["example.com"],
  status: "draft",
  paused: false,
  currentPublishedVersion: null,
  ...UNVERIFIED,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

/** A site status as the API's `site-overview` answer carries it. */
export const fakeStatus = (
  overrides: Partial<SiteStatus> = {},
): SiteStatus => ({
  state: "done",
  checkSaid: null,
  checked: "passed",
  checkedAt: "2026-01-01T00:01:00.000Z",
  points: [],
  counts: {
    total: 0,
    byKind: {},
    setup: 0,
    besidesCode: 0,
    decide: 0,
    attention: 0,
    canWait: 0,
    ownerDecisions: 0,
  },
  actor: "nobody",
  handoffStand: null,
  claims: { bannerShown: true, nothingLoadsEarly: true },
  ...overrides,
});

/** The site status endpoint, for the status a command should read. */
export function serveStatus(
  api: MockApi,
  status: SiteStatus = fakeStatus(),
  site: FakeSite = fakeSite(),
): void {
  api.on("GET /site-overview", (request) => ({
    status: 200,
    body: {
      sites: [
        { site: { ...site, id: request.query.siteId ?? site.id }, status },
      ],
    },
  }));
}

/** Organization and sites endpoints backed by memory: list, create, get. */
export function serveSites(api: MockApi, sites: FakeSite[] = []): FakeSite[] {
  api.on("GET /v1/api-key", {
    status: 200,
    body: {
      organizationId: ORGANIZATION,
      apiKey: { id: "key_1", name: "agent", start: "okc_test" },
    },
  });
  api.on("GET /", {
    status: 200,
    body: { id: ORGANIZATION, name: "Test organization", slug: "test" },
  });
  api.on("GET /sites", () => ({ status: 200, body: { sites } }));
  api.on("POST /sites", (request) => {
    const body = request.body as { name?: string; domains: string[] };
    const site = fakeSite({
      id: `site_${sites.length + 1}`,
      name: body.name || (body.domains[0] as string),
      domains: body.domains,
    });
    sites.push(site);
    return { status: 201, body: site };
  });
  api.on("GET /sites/:siteId", (request) => {
    const site = sites.find(
      (candidate) => candidate.id === request.params.siteId,
    );
    return site
      ? { status: 200, body: site }
      : apiError(404, "not_found", "Site not found");
  });
  api.on("GET /site-overview", (request) => {
    const site = sites.find(
      (candidate) => candidate.id === request.query.siteId,
    );
    return {
      status: 200,
      body: {
        sites: site ? [{ site, status: fakeStatus() }] : [],
      },
    };
  });
  api.on("GET /sites/:siteId/install", (request) => {
    const site = sites.find(
      (candidate) => candidate.id === request.params.siteId,
    );
    return site
      ? {
          status: 200,
          body: {
            siteId: site.id,
            scriptUrl: `https://cdn.mock.test/s/${site.id}.js`,
            snippet: `<script src="https://cdn.mock.test/s/${site.id}.js?src=${request.query.source ?? "api"}"></script>`,
            published: site.status === "live",
          },
        }
      : apiError(404, "not_found", "Site not found");
  });
  return sites;
}
