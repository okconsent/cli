import { ApiClient } from "../api";
import { PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import { requireApiKey, resolveSettings } from "../settings";
import { type Args, settingFlags } from "./shared";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const USAGE = `${PRODUCT} api <METHOD> <path> [--data <json>]`;

/** One request as the command line gave it, checked before anything is sent. */
interface ApiRequest {
  method: (typeof METHODS)[number];
  path: string;
  body?: unknown;
}

const usage = (message: string) => new CliError("usage_error", message);

/**
 * Checks a request before it is sent: a method the API uses, a path of the
 * API's own under `/v1/` (never an address, so the key goes nowhere else), and
 * a body that is JSON. Nothing else: the API decides what goes through.
 */
export function apiRequest(
  apiUrl: string,
  positionals: string[],
  data: string | undefined,
): ApiRequest {
  const [given, path, ...rest] = positionals;
  if (given === undefined || path === undefined || rest.length > 0) {
    throw usage(
      `Run \`${USAGE}\`, for example \`${PRODUCT} api GET /v1/api-key\`.`,
    );
  }
  const method = METHODS.find((known) => known === given.toUpperCase());
  if (!method) {
    throw usage(
      `Unknown method "${given}". Use GET, POST, PUT, PATCH or DELETE.`,
    );
  }
  const root = apiUrl.replace(/\/+$/, "");
  const own = new URL(`${root}/v1/`);
  // Resolved as fetch will resolve it: `..`, `%2e%2e` and `\` cannot leave `/v1/`.
  const resolved = path.startsWith("/v1/")
    ? new URL(`${root}${path}`)
    : undefined;
  if (
    !resolved ||
    resolved.origin !== own.origin ||
    !resolved.pathname.startsWith(own.pathname)
  ) {
    throw usage(
      `Give a path of the API that starts with /v1/, such as /v1/api-key; ${path} is not one. The key is only ever sent to the API.`,
    );
  }
  if (data === undefined) return { method, path };
  if (method === "GET") throw usage("GET sends no body: leave out --data.");
  try {
    return { method, path, body: JSON.parse(data) };
  } catch (error) {
    throw usage(
      `--data is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The answer's text as JSON where it is JSON, else as it came; `null` for none. */
function bodyOf(answer: string): unknown {
  if (answer === "") return null;
  try {
    return JSON.parse(answer);
  } catch {
    return answer;
  }
}

/**
 * `okconsent api <METHOD> <path> [--data <json>]`: sends one request to the
 * API with the key the other commands use and prints the answer as it came. A
 * refused answer ends as for every other command (exit 1, `approval_required`
 * exit 2). It never shows the key.
 */
export async function api(runtime: Runtime, args: Args): Promise<Outcome> {
  const settings = await resolveSettings(runtime, settingFlags(args));
  const data = args.values.data;
  const request = apiRequest(
    settings.apiUrl,
    args.positionals,
    typeof data === "string" ? data : undefined,
  );
  const apiKey = requireApiKey(settings);
  const client = new ApiClient(
    settings,
    {
      apiKey,
      ...(settings.organizationId
        ? { organizationId: settings.organizationId }
        : {}),
    },
    runtime,
  );
  const answer = await client.send(request.method, request.path, request.body);
  return {
    data: { status: answer.status, body: bodyOf(answer.text) },
    text: answer.text,
  };
}
