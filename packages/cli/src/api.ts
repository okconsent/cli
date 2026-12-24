import { approvalUrl, ENV, PRODUCT } from "./defaults";
import { CliError, type Runtime } from "./runtime";
import type { Credentials, Settings } from "./settings";

/** `POST /v1/agent-sign-in`: a sign-in request for the owner to allow, with what the API stored for it. */
export interface AgentSignInStart {
  requestId: string;
  code: string;
  url: string;
  expiresAt: string;
  interval: number;
  /** The organization the request is for; `null`: the owner chooses one when allowing it. */
  organizationId: string | null;
  /** The API address the request belongs to: it is collected there, and its key used there. */
  apiUrl: string;
}

/** `POST /v1/agent-sign-in/collect` once the owner allowed: the key, shown once. */
export interface AgentSignInKey {
  key: string;
  name: string;
  organizationId: string;
  expiresAt: string;
}

export interface Site {
  id: string;
  name: string;
  domains: string[];
  status: "draft" | "live";
  /** Paused after a downgrade: its script is no longer served, although its `status` does not change. */
  paused?: boolean;
  currentPublishedVersion: number | null;
  /** Verified once the service itself found the site's own script on a host of its domains. */
  domainVerification?: {
    status: "verified" | "unverified";
    verifiedAt: string | null;
    hosts: { host: string; verifiedAt: string }[];
  };
  /** Whether scheduled scans run; `message` says why not. */
  scheduledScans?: {
    status: "active" | "paused";
    reason: "not_published" | "domain_unverified" | "not_in_plan" | null;
    message: string | null;
  };
}

export interface Scan {
  id: string;
  siteId: string;
  type: "discovery" | "verification";
  status: "queued" | "running" | "done" | "failed";
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** A finding of the scanner's report: a technical fact or a non-binding legal assessment. */
export interface Finding {
  id?: string;
  rule?: string;
  kind: "technical" | "legal-assessment";
  severity: "info" | "warning" | "problem";
  title: string;
  detail: string;
  recommendation?: string;
  /** Ids of the legal requirements a legal assessment cites. */
  requirements?: string[];
}

export type SiteState =
  | "paused"
  | "read-only"
  | "scanning"
  | "handed-off"
  | "almost"
  | "owner-needed"
  | "ready"
  | "attention"
  | "done";

export type SiteActor =
  | "owner"
  | "web-developer"
  | "ai-agent"
  | "okconsent"
  | "nobody";

/** `GET …/site-overview`: one point a site has open, as the API decides it. */
export interface SiteStatusPoint {
  kind: string;
  subject: string | null;
  actor: SiteActor;
  stage: "setup" | "attention" | "can-wait";
  missing?: string[];
  closesWith?: string;
}

/** The one status every screen, email and the CLI shows. */
export interface SiteStatus {
  state: SiteState;
  checkSaid:
    | "checking"
    | "recheck"
    | "failed"
    | "versionUnchecked"
    | "domainUnconfirmed"
    | null;
  checked: "passed" | "problems" | "not-found" | null;
  checkedAt: string | null;
  points: SiteStatusPoint[];
  counts: {
    total: number;
    byKind: Record<string, number>;
    setup: number;
    besidesCode: number;
    decide: number;
    attention: number;
    canWait: number;
    ownerDecisions: number;
  };
  actor: SiteActor;
  handoffStand: Record<string, unknown> | null;
  claims: { bannerShown: boolean; nothingLoadsEarly: boolean };
}

/** `GET …/scans/{scanId}/findings` */
export interface ScanFindings {
  findings: Finding[];
  unheld?: string[];
  /** Where the site's services have notes: the line that points the owner to them on the site's overview. */
  serviceNotesLine?: string;
}

export interface Bundle {
  id: string;
  number: number;
  kind: "publish" | "rollback";
  status: "pending" | "live" | "superseded" | "failed";
  configVersionNumber: number;
  revision: number;
  path: string | null;
  error: string | null;
  warning: string | null;
  createdAt: string;
  liveAt: string | null;
}

interface Identity {
  organizationId: string;
  apiKey: { id: string; name: string | null; start: string | null };
}

interface ComplianceWarning {
  code: string;
  path: string;
  message: string;
  subject?: string;
}

export interface ConfigVersion {
  number: number;
  status: string;
  revision: number;
  config?: Record<string, unknown>;
  complianceWarnings?: ComplianceWarning[];
  /** Where its banner shows no floating button: the footer link the site needs, said for the owner. */
  footerLinkWarning?: string;
}

/** `GET …/sites/{siteId}/waiting` and `409 owner_decisions_pending` details. */
export interface OwnerWaits {
  siteId?: string;
  language: "de" | "en";
  waiting: boolean;
  items: { id: string; name: string; sentence: string; url: string }[];
  approvals: {
    id: string;
    kind: string;
    createdAt: string;
    sentence: string;
    url: string;
  }[];
  details: { sentence: string; url: string } | null;
  /** Whether the owner also makes the banner available after saving the details. */
  publishAfterDetails: boolean;
  publish: { sentence: string; url: string } | null;
  held: { id: string; name: string; category: string; url: string }[];
  state: {
    draft: number | null;
    liveVersion: number | null;
    publication: { version: number; status: Bundle["status"] } | null;
    next: "owner" | "publish" | "draft" | "none";
    publishGoesLive: boolean;
  };
  overviewUrl: string;
}

export interface Approval {
  id: string;
  siteId: string;
  kind: string;
  status: string;
  createdAt: string;
  approvalUrl?: string;
}

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** The REST API as the CLI uses it: one organization, one API key, nothing else. */
export class ApiClient {
  private readonly root: string;
  private readonly base: string;

  /** Without an organization only `identity()` works; it tells which one the key acts for. */
  constructor(
    private readonly settings: Settings,
    private readonly credentials: Partial<Credentials>,
    private readonly runtime: Pick<Runtime, "fetch">,
  ) {
    this.root = settings.apiUrl.replace(/\/+$/, "");
    this.base = `${this.root}/v1/organizations/${encodeURIComponent(credentials.organizationId ?? "")}`;
  }

  /** The organization of the API key and the key's metadata. */
  identity(signal?: AbortSignal) {
    return this.get<Identity>("/v1/api-key", undefined, signal);
  }

  /**
   * Start a browser sign-in for an agent (public route, no key), for the
   * organization asked for; the API stores it, and only its owners can allow it.
   */
  startAgentSignIn(organizationId?: string, signal?: AbortSignal) {
    return this.request<AgentSignInStart>("POST", "/v1/agent-sign-in", {
      body: organizationId ? { organizationId } : undefined,
      ...(signal ? { signal } : {}),
    });
  }

  /** Collect the key of a sign-in once an owner allowed it (public route, no key); the API knows its organization. */
  collectAgentSignIn(requestId: string, signal?: AbortSignal) {
    return this.request<AgentSignInKey>("POST", "/v1/agent-sign-in/collect", {
      body: { requestId },
      ...(signal ? { signal } : {}),
    });
  }

  get<T>(path: string, query?: RequestOptions["query"], signal?: AbortSignal) {
    return this.request<T>("GET", path, {
      ...(query ? { query } : {}),
      ...(signal ? { signal } : {}),
    });
  }

  post<T>(path: string, body: unknown, headers?: Record<string, string>) {
    return this.request<T>("POST", path, {
      body,
      ...(headers ? { headers } : {}),
    });
  }

  /** Like `get`, but a 404 is `null` (for "no draft yet"). */
  async getOptional<T>(path: string): Promise<T | null> {
    try {
      return await this.get<T>(path);
    } catch (error) {
      if (error instanceof CliError && error.code === "not_found") return null;
      throw error;
    }
  }

  /** Like `getOptional`, with the `ETag` of the answer (to send back as `If-Match`). */
  async getOptionalWithEtag<T>(
    path: string,
  ): Promise<{ body: T; etag: string | null } | null> {
    try {
      return await this.exchange<T>("GET", path, {});
    } catch (error) {
      if (error instanceof CliError && error.code === "not_found") return null;
      throw error;
    }
  }

  async request<T>(
    method: string,
    path: string,
    options: RequestOptions,
  ): Promise<T> {
    return (await this.exchange<T>(method, path, options)).body;
  }

  /**
   * One request as given and its answer as it came: the status and the text.
   * A refused answer throws as for every other call.
   */
  async send(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    const { response, text } = await this.answer(
      method,
      path,
      body === undefined ? {} : { body },
    );
    return { status: response.status, text };
  }

  private async exchange<T>(
    method: string,
    path: string,
    options: RequestOptions,
  ): Promise<{ body: T; etag: string | null }> {
    const { response, text } = await this.answer(method, path, options);
    return {
      body: (text ? JSON.parse(text) : null) as T,
      etag: response.headers.get("etag"),
    };
  }

  /** Sends the request; an answer that is not OK throws the CLI's error for it. */
  private async answer(
    method: string,
    path: string,
    options: RequestOptions,
  ): Promise<{ response: Response; text: string }> {
    // Paths below the organization are relative; `/v1/…` is absolute.
    const url = new URL(
      path.startsWith("/v1/") ? `${this.root}${path}` : `${this.base}${path}`,
    );
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    let response: Response;
    try {
      response = await this.runtime.fetch(url, {
        method,
        headers: {
          ...(this.credentials.apiKey
            ? { authorization: `Bearer ${this.credentials.apiKey}` }
            : {}),
          accept: "application/json",
          ...(options.body !== undefined
            ? { "content-type": "application/json" }
            : {}),
          ...options.headers,
        },
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      throw new CliError(
        "network_error",
        `Cannot reach the API at ${this.settings.apiUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const text = await response.text();
    if (response.ok) return { response, text };
    throw this.toError(response.status, text);
  }

  private toError(status: number, text: string): CliError {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    const error = (body as { error?: Record<string, unknown> } | undefined)
      ?.error;
    const code =
      typeof error?.code === "string" ? error.code : `http_${status}`;
    const message =
      typeof error?.message === "string"
        ? error.message
        : `The API answered ${status}`;
    const details =
      error?.details && typeof error.details === "object"
        ? (error.details as Record<string, unknown>)
        : null;

    if (status === 409 && code === "approval_required") {
      const approvalId = String(details?.approvalId ?? "");
      const url =
        typeof details?.approvalUrl === "string"
          ? details.approvalUrl
          : approvalUrl(
              this.settings.dashboardUrl,
              this.credentials.organizationId ?? "",
              approvalId,
            );
      return new CliError(
        "approval_required",
        `An owner has to approve this first (${String(details?.kind ?? "approval")}): ${url}`,
        { approvalId, kind: details?.kind ?? null, approvalUrl: url },
        2,
      );
    }
    if (status === 401) {
      return new CliError(
        "unauthenticated",
        this.unauthenticatedMessage(),
        details,
      );
    }
    return new CliError(code, message, details);
  }

  /** Where the refused key came from, and what to do about it. */
  private unauthenticatedMessage(): string {
    const login = `Run \`${PRODUCT} login\` and send the owner the link it prints.`;
    switch (this.settings.apiKeySource) {
      case "env":
        return `No access to OKConsent. The API rejected the key in ${ENV.apiKey}. Fix or unset that variable before running \`${PRODUCT} login\`, then send the owner the link it prints.`;
      case "flag":
        return `No access to OKConsent. The API rejected the key passed with --api-key. Check it, or ${login.charAt(0).toLowerCase()}${login.slice(1)}`;
      case "stored":
        return `No access to OKConsent. The API rejected the stored key. ${login}`;
      default:
        return `No access to OKConsent. ${login}`;
    }
  }
}
