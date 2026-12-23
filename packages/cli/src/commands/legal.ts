import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { CliError, type Outcome, type Runtime } from "../runtime";
import { type Args, connect, resolveSiteId, sitePath, text } from "./shared";

const TYPES = ["privacy-policy", "cookie-disclosure", "impressum"] as const;
const LANGUAGES = ["de", "en"] as const;
/** The command's format names and the API's. */
const FORMATS = { md: "markdown", html: "html", page: "html-page" } as const;

interface Hosting {
  urls: { de: string; en: string };
  hostedAt: string | null;
  error: string | null;
}

interface LegalList {
  siteId: string;
  reviewNotice: { de: string; en: string };
  readiness: { ready: boolean; reasons: { code: string }[] };
  documents: {
    type: (typeof TYPES)[number];
    freshness: string;
    published: {
      version: number;
      publishedAt: string | null;
      documentDate: string;
      hosting: Hosting | null;
    } | null;
    draft: { version: number } | null;
  }[];
}

interface LegalExport {
  type: string;
  language: string;
  format: string;
  version: number;
  contentHash: string;
  documentDate: string;
  publishedAt: string | null;
  reviewStatus: string;
  reviewNotice: { de: string; en: string } | null;
  contentType: string;
  fileName: string;
  hosting: Hosting | null;
  body: string;
}

function oneOf<T extends string>(
  name: string,
  value: string,
  allowed: readonly T[],
): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new CliError(
      "usage_error",
      `${name} takes ${allowed.join(", ")}, not "${value}".`,
    );
  }
  return value as T;
}

const hostingLine = (hosting: Hosting | null) =>
  hosting
    ? `hosted at ${hosting.urls.de} and ${hosting.urls.en} (${
        hosting.hostedAt ? "live" : "pending"
      }${hosting.error ? `; ${hosting.error}` : ""})`
    : "not hosted";

/**
 * Shows the site's legal texts, or exports one published text in one language
 * as Markdown or HTML to stdout or a file. Only the owner-approved, published
 * version is exported, never a draft. Read-only: nothing is generated or
 * published here.
 */
export async function legal(runtime: Runtime, args: Args): Promise<Outcome> {
  const [typeArg, extra] = args.positionals;
  if (extra !== undefined) {
    throw new CliError("usage_error", "legal takes at most one text type.");
  }
  const type =
    typeArg === undefined ? undefined : oneOf("The text type", typeArg, TYPES);
  const langArg = text(args, "lang");
  const formatArg = text(args, "format");
  const out = text(args, "out");
  if (type === undefined) {
    if (langArg || formatArg || out) {
      throw new CliError(
        "usage_error",
        `--lang, --format and --out export one text: name its type (${TYPES.join(", ")}).`,
      );
    }
  } else if (!langArg) {
    throw new CliError(
      "usage_error",
      "Pass --lang de or --lang en: the texts exist in both languages and none is a default.",
    );
  }

  const { client, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);

  if (type === undefined) {
    const list = await client.get<LegalList>(
      `${sitePath(siteId)}/legal-documents`,
    );
    const lines = [
      `Legal texts of ${siteId}. ${list.reviewNotice.en}`,
      ...list.documents.map(({ type: name, published, draft }) => {
        const state = published
          ? `published version ${published.version}, ${hostingLine(published.hosting)}`
          : "not published";
        const waiting = draft
          ? `; draft version ${draft.version} waits for the owner`
          : "";
        return `${name}: ${state}${waiting}`;
      }),
      `Export one: legal <type> --lang de|en [--format ${Object.keys(FORMATS).join("|")}] [--out <file>]`,
    ];
    return {
      data: {
        siteId: list.siteId,
        reviewNotice: list.reviewNotice,
        // The API also reports per-text readiness (`types`); the CLI's
        // published JSON keeps readiness as `{ ready, reasons }`.
        readiness: {
          ready: list.readiness.ready,
          reasons: list.readiness.reasons,
        },
        documents: list.documents.map((document) => ({
          type: document.type,
          freshness: document.freshness,
          published: document.published
            ? {
                version: document.published.version,
                publishedAt: document.published.publishedAt,
                documentDate: document.published.documentDate,
                hosting: document.published.hosting,
              }
            : null,
          draft: document.draft ? { version: document.draft.version } : null,
        })),
      },
      text: lines.join("\n"),
    };
  }

  const language = oneOf("--lang", langArg as string, LANGUAGES);
  const format = oneOf(
    "--format",
    formatArg ?? "md",
    Object.keys(FORMATS) as (keyof typeof FORMATS)[],
  );
  const exported = await client.get<LegalExport>(
    `${sitePath(siteId)}/legal-documents/${type}/export`,
    { language, format: FORMATS[format] },
  );
  const { body, ...meta } = exported;

  if (out === undefined) {
    return {
      data: { export: meta, body },
      // The text itself, so it can be piped; the command adds one line break.
      text: body.replace(/\n$/, ""),
    };
  }
  const file = resolve(runtime.cwd, out);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  } catch (error) {
    throw new CliError(
      "write_failed",
      `Cannot write ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return {
    data: { export: meta, file },
    text: [
      `Wrote ${file} (${type}, ${language}, ${FORMATS[format]}, version ${meta.version}).`,
      meta.reviewNotice?.en ?? "The text is no substitute for legal advice.",
      `Hosted pages: ${hostingLine(meta.hosting)}`,
    ].join("\n"),
  };
}
