import { ApiClient } from "../api";
import { ENV, PRODUCT } from "../defaults";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  readStoredConfig,
  resolveSettings,
  type StoredConfig,
  writeStoredConfig,
} from "../settings";
import { type Args, settingFlags } from "./shared";

/**
 * Stores an API key and the organization it belongs to. The key comes from
 * `--api-key`, the environment or a prompt; the API says which organization
 * it acts for, so `--organization` is only a check. The API has no browser
 * sign-in flow for the CLI yet, so keys are created by an owner in the
 * dashboard.
 */
export async function login(runtime: Runtime, args: Args): Promise<Outcome> {
  const flags = settingFlags(args);
  const settings = await resolveSettings(runtime, flags);

  const apiKey = (
    flags["api-key"] ||
    runtime.env[ENV.apiKey] ||
    (await runtime.prompt("API key: ", { secret: true }))
  )?.trim();
  if (!apiKey) {
    throw new CliError(
      "missing_input",
      `Pass --api-key, or set ${ENV.apiKey}.`,
    );
  }

  const identity = await new ApiClient(
    settings,
    { apiKey },
    runtime,
  ).identity();
  // The key decides; an organization given on purpose must agree with it.
  const explicit = flags.organization ?? runtime.env[ENV.organization];
  if (explicit && explicit !== identity.organizationId) {
    throw new CliError(
      "organization_mismatch",
      `This API key belongs to organization ${identity.organizationId}, not ${explicit}.`,
      { organizationId: identity.organizationId },
    );
  }
  const organization = await new ApiClient(
    settings,
    { apiKey, organizationId: identity.organizationId },
    runtime,
  ).get<{ id: string; name?: string }>("");

  const stored = await readStoredConfig(runtime);
  const next: StoredConfig = {
    ...stored,
    apiKey,
    organizationId: identity.organizationId,
  };
  // Addresses are only kept when given on purpose, never copied from defaults.
  if (flags["api-url"]) next.apiUrl = flags["api-url"];
  if (flags["cdn-url"]) next.cdnUrl = flags["cdn-url"];
  if (flags["dashboard-url"]) next.dashboardUrl = flags["dashboard-url"];
  const path = await writeStoredConfig(runtime, next);

  const name = organization.name ?? organization.id;
  return {
    data: {
      organization: { id: organization.id, name: organization.name ?? null },
      apiKey: identity.apiKey,
      configPath: path,
      apiUrl: settings.apiUrl,
    },
    text: [
      `Logged in to ${name} (${organization.id}) with the key "${identity.apiKey.name ?? identity.apiKey.id}".`,
      `Credentials saved to ${path} (readable by you only).`,
      `${ENV.apiKey} overrides the stored key; run \`${PRODUCT} init\` in a project next.`,
    ].join("\n"),
  };
}
