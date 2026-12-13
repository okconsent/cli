import { readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
  INSTALL_SOURCES,
  type InstallSource,
  isInstallSource,
  scriptTagFor,
  withInstallSource,
} from "@okconsent/schema/install-source";
import type { ApiClient, ConfigVersion, Site } from "../api";
import { PRODUCT, PROJECT_FILE, scriptUrl } from "../defaults";
import {
  type FileConversion,
  planProject,
  type SkippedFiles,
  type TagService,
  tagServices,
  writeConversions,
} from "../init/convert";
import { detectProject } from "../init/frameworks";
import { type FileResult, installScript } from "../init/install";
import {
  type NextGatePlan,
  planNextGate,
  writeNextGate,
} from "../init/next-gate";
import { detectConsentTools, toolLines } from "../init/tools";
import { projectFilePath, readProjectLink, writeProjectLink } from "../project";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  connect,
  flag,
  footerLinkLines,
  getSite,
  sitePath,
  text,
} from "./shared";

const SUPPORTED =
  "Next.js, Nuxt, SvelteKit, Astro, Remix, Vite, plain HTML and server templates (ERB, PHP, Blade, Twig, Jinja, Handlebars, EJS, Liquid)";

async function listSites(client: ApiClient): Promise<Site[]> {
  const sites: Site[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await client.get<{ sites: Site[] }>("/sites", {
      limit: 100,
      offset,
    });
    sites.push(...page.sites);
    if (page.sites.length < 100) return sites;
  }
}

async function packageName(root: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(
      await readFile(resolve(root, "package.json"), "utf8"),
    ) as { name?: unknown };
    return typeof manifest.name === "string" ? manifest.name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The install source of this run: `cli`, or what `--source` names (the agent
 * skill passes `skill`). It goes with a new site and into the script's address.
 */
function installSource(args: Args): InstallSource {
  const value = text(args, "source") ?? "cli";
  if (isInstallSource(value)) return value;
  throw new CliError(
    "usage_error",
    `--source must be one of ${INSTALL_SOURCES.join(", ")}.`,
    { source: value },
  );
}

/** Creates or links the site: by id, by the project file, by domain, else a new one. */
async function resolveSite(
  client: ApiClient,
  args: Args,
  root: string,
  linkedSiteId: string | undefined,
  source: InstallSource,
): Promise<{ site: Site; created: boolean }> {
  const siteId = text(args, "site") ?? linkedSiteId;
  if (siteId) {
    try {
      const site = await getSite(client, siteId);
      // A site chosen by id or by the project file wins over `--domain`; it
      // must then be the site of that domain, or the script would go to the
      // wrong site without a word.
      const domain = text(args, "domain")?.toLowerCase();
      if (domain && !site.domains.includes(domain)) {
        const origin =
          text(args, "site") === undefined
            ? `${projectFilePath(root)} links site`
            : "--site names site";
        throw new CliError(
          "domain_mismatch",
          `${origin} ${site.id} ("${site.name}"), whose domains are ${site.domains.join(", ") || "none"}, not ${domain}. Use --site <id> of the site for ${domain}, or delete ${projectFilePath(root)} to look it up by domain.`,
          { siteId: site.id, domain, domains: site.domains },
        );
      }
      return { site, created: false };
    } catch (error) {
      if (error instanceof CliError && error.code === "not_found") {
        throw new CliError(
          "site_not_found",
          `Site ${siteId} does not exist in this organization. Pass --domain to create or link one, or delete ${projectFilePath(root)}.`,
          { siteId },
        );
      }
      throw error;
    }
  }

  const domain = text(args, "domain")?.toLowerCase();
  if (!domain) {
    throw new CliError(
      "domain_required",
      "Pass --domain <hostname> (for example example.com) to create or link the site, or --site <id> to link an existing one.",
    );
  }
  const existing = (await listSites(client)).find((site) =>
    site.domains.includes(domain),
  );
  if (existing) return { site: existing, created: false };
  const name =
    text(args, "name") ?? (await packageName(root)) ?? basename(root);
  const site = await client.post<Site>("/sites", {
    name,
    domains: [domain],
    source,
  });
  return { site, created: true };
}

/** Where the services that need consent come from: the draft, else the published version. */
async function siteServices(
  client: ApiClient,
  site: Site,
): Promise<{ source: "draft" | "published" | "none"; services: TagService[] }> {
  const draft = await client.getOptional<ConfigVersion>(
    `${sitePath(site.id)}/draft`,
  );
  const fromDraft = tagServices(draft?.config);
  if (fromDraft.length > 0) return { source: "draft", services: fromDraft };
  if (site.currentPublishedVersion !== null) {
    const published = await client.getOptional<ConfigVersion>(
      `${sitePath(site.id)}/versions/${site.currentPublishedVersion}`,
    );
    const services = tagServices(published?.config);
    if (services.length > 0) return { source: "published", services };
  }
  return { source: "none", services: [] };
}

/** The files the conversions changed and the gate generated, as `files` lists them. */
function withConversions(
  files: FileResult[],
  conversions: FileConversion[],
  generated: NextGatePlan["generated"] = [],
): FileResult[] {
  const merged = files.map((file) => ({ ...file }));
  for (const { path, converted } of conversions) {
    if (converted.length === 0) continue;
    const known = merged.find((file) => file.path === path);
    if (!known) merged.push({ path, action: "edited" });
    else if (known.action === "unchanged") known.action = "edited";
  }
  for (const { path } of generated) merged.push({ path, action: "created" });
  return merged;
}

const ELEMENTS = {
  script: "<script>",
  iframe: "<iframe>",
  img: "<img>",
  stylesheet: '<link rel="stylesheet">',
  Script: "<Script> in a <ConsentGate>",
  GoogleTagManager: "<GoogleTagManager> in a <ConsentGate>",
  GoogleAnalytics: "<GoogleAnalytics> in a <ConsentGate>",
} as const;

const SKIPPED = {
  "third-party": "third-party code (WordPress plugins)",
  minified: "minified bundles",
  test: "tests and fixtures",
} as const;

const NOTHING_SKIPPED: SkippedFiles = {
  "third-party": 0,
  minified: 0,
  test: 0,
};

/** Converted tags load only once a published runtime knows their services. */
const deployAfterPublish = (
  source: "draft" | "published" | "none",
  conversions: FileConversion[],
) =>
  source === "draft" && conversions.some((file) => file.converted.length > 0);

function tagLines(
  source: "draft" | "published" | "none",
  conversions: FileConversion[],
  skipped: SkippedFiles,
): string[] {
  const converted = conversions.flatMap((file) => file.converted);
  const left = conversions.flatMap((file) => file.notConverted);
  const lines: string[] = [];
  if (source === "none") {
    lines.push(
      `Tags of services that need consent were not converted: the site has no configuration yet. Create the draft (\`${PRODUCT} scan --create-draft\`) and run \`${PRODUCT} init\` again; it repeats nothing it did.`,
    );
  }
  if (converted.length > 0) {
    lines.push(
      "Converted to explicit markup, so the browser requests nothing from these services before consent:",
      ...converted.map(
        (tag) =>
          `  ${tag.file}:${tag.line}  ${ELEMENTS[tag.element]} ${tag.url}  (${tag.services.join(", ")})`,
      ),
    );
  }
  if (deployAfterPublish(source, conversions)) {
    lines.push(
      `These services come from the draft. The converted tags load only once a published runtime knows them, so deploy these changes only once the publish is live (\`${PRODUCT} publish\`; an owner has to approve). Deployed earlier, the converted tags stay blocked.`,
    );
  }
  if (left.length > 0) {
    lines.push(
      "Tags of services that need consent left as they are (the browser requests them before consent until they are fixed; see the skill step for tags init cannot reach):",
      ...left.map(
        (tag) =>
          `  ${tag.file}:${tag.line}  <${tag.element}> ${tag.url}${tag.services.length > 0 ? `  (${tag.services.join(", ")})` : ""}: ${tag.detail}`,
      ),
    );
  }
  const skippedNote = (Object.keys(SKIPPED) as Array<keyof SkippedFiles>)
    .filter((reason) => skipped[reason] > 0)
    .map((reason) => `${skipped[reason]} of ${SKIPPED[reason]}`);
  if (skippedNote.length > 0) {
    lines.push(`Files not read: ${skippedNote.join(", ")}.`);
  }
  return lines;
}

/**
 * Detects the framework, creates or links the site, records the link in the
 * project file and puts the site script first in `<head>`. It also turns the
 * tags of services that need consent (those of the site's draft, else its
 * published configuration) into explicit markup, which the browser does not
 * request before consent; tags it is unsure about are listed, not changed.
 * Safe to repeat.
 * With `--no-install` it stops after the link: no page is read or edited
 * (`package.json` is read for the default site name), so it also works for
 * hosted platforms and before the placement is chosen.
 */
export async function init(runtime: Runtime, args: Args): Promise<Outcome> {
  const root = resolve(runtime.cwd, args.positionals[0] ?? ".");
  const install = !flag(args, "no-install");
  const source = installSource(args);
  if (!install && !(await stat(root).catch(() => null))?.isDirectory()) {
    // Before anything is created: the project file has nowhere to go.
    throw new CliError("path_not_found", `${root} is not a directory.`, {
      path: root,
    });
  }
  const detection = install ? await detectProject(root) : null;
  if (install && !detection) {
    throw new CliError(
      "unsupported_project",
      `Found no page with a <head> in ${root}. Supported: ${SUPPORTED}. For anything else, add the script as the first element of <head> yourself, or run \`${PRODUCT} init --no-install\` to create or link the site only.`,
    );
  }

  const { client, settings, credentials } = await connect(runtime, args);
  const link = await readProjectLink(root);
  if (link && link.organizationId !== credentials.organizationId) {
    throw new CliError(
      "organization_mismatch",
      `${projectFilePath(root)} is linked to organization ${link.organizationId}, but you are logged in to ${credentials.organizationId}.`,
    );
  }
  const { site, created } = await resolveSite(
    client,
    args,
    root,
    link?.siteId,
    source,
  );
  // Before any file is written: a site paused after a downgrade is not served,
  // so the API gives no install code (`site_paused`) and nothing goes on its
  // pages. The answer also says whether its banner needs the footer link.
  const installAnswer = created
    ? undefined
    : await client.get<{ footerLinkWarning?: string }>(
        `${sitePath(site.id)}/install`,
        { source },
      );
  const footerLink = footerLinkLines(installAnswer?.footerLinkWarning);

  const url = scriptUrl(settings.cdnUrl, site.id);
  // What goes into the pages carries the install source; `scriptUrl` stays the stable address.
  const tagUrl = withInstallSource(url, source);
  const projectFile = await writeProjectLink(root, {
    organizationId: credentials.organizationId,
    siteId: site.id,
  });
  const installed = detection
    ? await installScript(root, detection, site.id, tagUrl)
    : [];
  const configuration = detection
    ? await siteServices(client, site)
    : { source: "none" as const, services: [] };
  // The Next.js gate first: its wrapped tags are then not "left" by the conversion.
  const gate = detection
    ? await planNextGate(root, detection, configuration.services)
    : null;
  if (gate) await writeNextGate(root, gate);
  const project = detection
    ? await planProject(root, configuration.services, {
        // The gate wraps or lists every next/script `<Script>`; not twice.
        scriptComponents:
          detection?.framework === "next-app" ? "skip" : "report",
      })
    : null;
  const skipped = project?.skipped ?? NOTHING_SKIPPED;
  const conversions = [...(gate?.edits ?? []), ...(project?.files ?? [])];
  await writeConversions(root, conversions);
  const files = withConversions(installed, conversions, gate?.generated);
  const consentTools = detection ? await detectConsentTools(root) : [];

  const changed =
    created ||
    projectFile !== "unchanged" ||
    files.some((file) => file.action !== "unchanged");
  const lines = [
    detection ? `Detected ${detection.label}.` : "",
    `${created ? "Created" : "Linked"} site "${site.name}" (${site.id}).`,
    ...files.map((file) => `${file.action.padEnd(9)} ${file.path}`),
    `${projectFile.padEnd(9)} ${PROJECT_FILE}`,
    ...(detection ? tagLines(configuration.source, conversions, skipped) : []),
    detection
      ? ""
      : `Script not inserted (--no-install). Add <script src="${tagUrl}"></script> as the first element of <head>, without async or defer.`,
    detection && !changed
      ? "Nothing to change: the script is already installed."
      : "",
    `The script is served from ${url} after the site is published (\`${PRODUCT} publish\`; an owner has to approve).`,
    ...footerLink.lines,
  ].filter((line) => line !== "");
  if (consentTools.length > 0) {
    lines.push(
      "Existing consent tools found; remove them so visitors never see two banners. Nothing was removed:",
      ...toolLines(consentTools),
      `\`${PRODUCT} remove-tools\` applies the automatic edits once an owner approved; the guide has the steps for WordPress and Google Tag Manager.`,
    );
  }

  return {
    data: {
      framework: detection?.framework ?? null,
      site: {
        id: site.id,
        name: site.name,
        domains: site.domains,
        status: site.status,
        created,
      },
      scriptUrl: url,
      snippet: scriptTagFor(tagUrl),
      files,
      projectFile: { path: PROJECT_FILE, action: projectFile },
      tags: detection
        ? {
            configuration: configuration.source,
            converted: conversions.flatMap((file) => file.converted),
            notConverted: conversions.flatMap((file) => file.notConverted),
            deployAfterPublish: deployAfterPublish(
              configuration.source,
              conversions,
            ),
            skipped,
          }
        : null,
      changed,
      consentTools,
      ...footerLink.data,
    },
    text: lines.join("\n"),
  };
}
