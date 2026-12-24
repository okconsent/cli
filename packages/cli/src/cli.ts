import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { api } from "./commands/api";
import { init } from "./commands/init";
import { legal } from "./commands/legal";
import { login } from "./commands/login";
import { publish } from "./commands/publish";
import { scan } from "./commands/scan";
import { service } from "./commands/service";
import { type Args, flag } from "./commands/shared";
import { status } from "./commands/status";
import { verify } from "./commands/verify";
import { ENV, PRODUCT } from "./defaults";
import { CliError, type Outcome, type Runtime } from "./runtime";

type Options = NonNullable<Parameters<typeof parseArgs>[0]>["options"];

const COMMON: NonNullable<Options> = {
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  organization: { type: "string" },
};

interface Command {
  summary: string;
  usage: string;
  options: NonNullable<Options>;
  positionals: boolean;
  run: (runtime: Runtime, args: Args) => Promise<Outcome>;
}

const SITE: NonNullable<Options> = { site: { type: "string" } };
const TIMEOUT: NonNullable<Options> = { timeout: { type: "string" } };

const COMMANDS: Record<string, Command> = {
  login: {
    summary:
      "Sign in through the browser, or store an API key and organization",
    usage: "login [--api-key <key>] [--organization <id>] [--new]",
    options: {
      "api-key": { type: "string" },
      new: { type: "boolean" },
    },
    positionals: false,
    run: login,
  },
  init: {
    summary:
      "Create or link the site and print the script tag to add first in <head>",
    usage: "init [path] [--domain <hostname>] [--site <id>] [--source <id>]",
    options: {
      ...SITE,
      domain: { type: "string" },
      // Accepted for scripts written for 0.2.0 and earlier; a new site is named by its first domain.
      name: { type: "string" },
      // Accepted for scripts written for 0.1.0; `init` never changes the site's files.
      "no-install": { type: "boolean" },
      source: { type: "string" },
    },
    positionals: true,
    run: init,
  },
  scan: {
    summary: "Run a discovery scan and print findings",
    usage:
      "scan [--url <page>] [--max-pages <n>] [--create-draft] [--no-wait] [--timeout <s>]",
    options: {
      ...SITE,
      ...TIMEOUT,
      url: { type: "string" },
      "max-pages": { type: "string" },
      "create-draft": { type: "boolean" },
      "no-wait": { type: "boolean" },
    },
    positionals: false,
    run: scan,
  },
  verify: {
    summary: "Run the verification scan against a page and print the report",
    usage: "verify [--url <page>] [--timeout <s>]",
    options: { ...SITE, ...TIMEOUT, url: { type: "string" } },
    positionals: false,
    run: verify,
  },
  service: {
    summary:
      "Add an unknown tracker that verify found as a custom service, blocked until consent",
    usage: "service add --tracker <id> [--category <category>]",
    options: {
      ...SITE,
      tracker: { type: "string" },
      category: { type: "string" },
    },
    positionals: true,
    run: service,
  },
  status: {
    summary: "Site, published version, approvals, findings, and its one status",
    usage: "status",
    options: SITE,
    positionals: false,
    run: status,
  },
  publish: {
    summary:
      "Publish the current draft and wait until its bundle is live (an owner has to approve)",
    usage: "publish [--version <n>] [--no-wait] [--timeout <s>] [--links-sent]",
    options: {
      ...SITE,
      ...TIMEOUT,
      version: { type: "string" },
      "no-wait": { type: "boolean" },
      "links-sent": { type: "boolean" },
    },
    positionals: false,
    run: publish,
  },
  api: {
    summary:
      "Send one request to the API with your key and print its answer as it comes",
    usage: "api <METHOD> <path> [--data <json>]",
    options: { data: { type: "string" } },
    positionals: true,
    run: api,
  },
  legal: {
    summary:
      "Show the legal texts, or export a published one as Markdown or HTML",
    usage:
      "legal [privacy-policy|cookie-disclosure|impressum --lang de|en] [--format md|html|page] [--out <file>]",
    options: {
      ...SITE,
      lang: { type: "string" },
      format: { type: "string" },
      out: { type: "string" },
    },
    positionals: true,
    run: legal,
  },
};

function helpText(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((name) => name.length));
  return [
    `${PRODUCT} ${pkg.version}`,
    "",
    `Usage: ${PRODUCT} <command> [options]`,
    "",
    "Commands:",
    ...Object.entries(COMMANDS).map(
      ([name, command]) => `  ${name.padEnd(width)}  ${command.summary}`,
    ),
    "",
    "Options for every command:",
    "  --json                 Print one JSON object instead of text",
    `  --organization <id>    Organization (${ENV.organization})`,
    "  -h, --help             Show help; with a command, its usage",
    "",
    `The API key is read from ${ENV.apiKey} or the file saved by \`login\`.`,
    "Exit codes: 0 success, 1 failure, 2 approval required or sign-in waiting.",
  ].join("\n");
}

function parse(command: Command, argv: string[]): Args {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { ...COMMON, ...command.options },
    allowPositionals: command.positionals,
    strict: true,
  });
  return { values: values as Args["values"], positionals };
}

/** The result of a run in the shape `--json` prints. */
function toJson(name: string, outcome: Outcome | CliError) {
  if (outcome instanceof CliError) {
    return {
      ok: false,
      command: name,
      error: {
        code: outcome.code,
        message: outcome.message,
        details: outcome.details,
      },
    };
  }
  return { ok: (outcome.exitCode ?? 0) === 0, command: name, ...outcome.data };
}

/** "45 seconds", "12 minutes", "3 hours". */
function waitText(seconds: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (seconds < 120) return unit(Math.ceil(seconds), "second");
  if (seconds < 2 * 3600) return unit(Math.ceil(seconds / 60), "minute");
  return unit(Math.ceil(seconds / 3600), "hour");
}

function errorText(error: CliError): string {
  const issues = error.details?.issues;
  const lines = [`Error (${error.code}): ${error.message}`];
  // A limit that clears with time says when to try again (the API's Retry-After).
  const retryAfter = error.details?.retryAfterSeconds;
  if (typeof retryAfter === "number") {
    lines.push(`Try again in ${waitText(retryAfter)}.`);
  }
  if (Array.isArray(issues)) {
    for (const issue of issues as { path?: string; message?: string }[]) {
      lines.push(`  ${issue.path ?? ""}: ${issue.message ?? ""}`);
    }
  }
  return lines.join("\n");
}

/** Runs the CLI and returns the exit code: 0 success, 1 failure, 2 approval required. */
export async function run(argv: string[], runtime: Runtime): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "--help" || name === "-h") {
    runtime.stdout(`${helpText()}\n`);
    return name === undefined ? 1 : 0;
  }
  if (name === "--version" || name === "-v") {
    runtime.stdout(`${pkg.version}\n`);
    return 0;
  }

  const command = COMMANDS[name];
  const json = rest.includes("--json");
  const fail = (error: CliError): number => {
    if (json) {
      runtime.stdout(`${JSON.stringify(toJson(name, error), null, 2)}\n`);
    } else if (error.exitCode === 2 && error.code === "sign_in_pending") {
      runtime.stdout(`${error.message}\n`);
    } else if (error.exitCode === 2) {
      runtime.stdout(
        `Approval required.\n${error.message}\nWhen the owner has decided, run the same command again.\n`,
      );
    } else {
      runtime.stderr(`${errorText(error)}\n`);
    }
    return error.exitCode;
  };

  if (!command) {
    return fail(
      new CliError(
        "usage_error",
        `Unknown command "${name}". Run \`${PRODUCT} --help\`.`,
      ),
    );
  }

  try {
    const args = parse(command, rest);
    if (flag(args, "help")) {
      runtime.stdout(
        `Usage: ${PRODUCT} ${command.usage}\n${command.summary}\n`,
      );
      return 0;
    }
    const outcome = await command.run(runtime, args);
    runtime.stdout(
      json
        ? `${JSON.stringify(toJson(name, outcome), null, 2)}\n`
        : `${outcome.text}\n`,
    );
    return outcome.exitCode ?? 0;
  } catch (error) {
    if (error instanceof CliError) return fail(error);
    if (error instanceof TypeError && "code" in error) {
      // parseArgs: unknown option, missing value
      return fail(
        new CliError(
          "usage_error",
          `${error.message} Run \`${PRODUCT} ${name} --help\`.`,
        ),
      );
    }
    return fail(
      new CliError(
        "internal_error",
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
}
