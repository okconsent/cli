import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
  INSTALL_SOURCES,
  type InstallSource,
  isInstallSource,
  scriptTagFor,
  withInstallSource,
} from "@okconsent/schema/install-source";
import type { ApiClient, Site } from "../api";
import {
  PRODUCT,
  PROJECT_FILE,
  SETUP_GUIDES_URL,
  scriptUrl,
} from "../defaults";
import { projectFilePath, readProjectLink, writeProjectLink } from "../project";
import { CliError, type Outcome, type Runtime } from "../runtime";
import {
  type Args,
  connect,
  footerLinkLines,
  getSite,
  sitePath,
  text,
} from "./shared";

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
  const site = await client.post<Site>("/sites", {
    name: text(args, "name") ?? basename(root),
    domains: [domain],
    source,
  });
  return { site, created: true };
}

/**
 * Creates or links the site, records the link in the project file and prints
 * the script tag to add as the first element of `<head>`. It reads and changes
 * none of the site's files: the agent or the developer adds the script and
 * changes the site's tags, as the setup guides describe. Safe to repeat.
 * `--no-install` is accepted and changes nothing: this is all `init` does.
 */
export async function init(runtime: Runtime, args: Args): Promise<Outcome> {
  const root = resolve(runtime.cwd, args.positionals[0] ?? ".");
  const source = installSource(args);
  if (!(await stat(root).catch(() => null))?.isDirectory()) {
    // Before anything is created: the project file has nowhere to go.
    throw new CliError("path_not_found", `${root} is not a directory.`, {
      path: root,
    });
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
  // Before the project file is written: a site paused after a downgrade is not
  // served, so the API gives no install code (`site_paused`). The answer also
  // says whether its banner needs the footer link.
  const installAnswer = created
    ? undefined
    : await client.get<{ footerLinkWarning?: string }>(
        `${sitePath(site.id)}/install`,
        { source },
      );
  const footerLink = footerLinkLines(installAnswer?.footerLinkWarning);

  const url = scriptUrl(settings.cdnUrl, site.id);
  // What goes into the pages carries the install source; `scriptUrl` stays the stable address.
  const snippet = scriptTagFor(withInstallSource(url, source));
  const projectFile = await writeProjectLink(root, {
    organizationId: credentials.organizationId,
    siteId: site.id,
  });
  const changed = created || projectFile !== "unchanged";
  const lines = [
    `${created ? "Created" : "Linked"} site "${site.name}" (${site.id}).`,
    `${projectFile.padEnd(9)} ${PROJECT_FILE}`,
    `Add ${snippet} as the first element of <head> on every page, without async or defer.`,
    `The script is served from ${url} after the site is published (\`${PRODUCT} publish\`; an owner has to approve).`,
    ...footerLink.lines,
    `Where to add it, and how to change the tags of services that need consent: ${SETUP_GUIDES_URL}`,
  ];

  return {
    data: {
      framework: null,
      site: {
        id: site.id,
        name: site.name,
        domains: site.domains,
        status: site.status,
        created,
      },
      scriptUrl: url,
      snippet,
      files: [],
      projectFile: { path: PROJECT_FILE, action: projectFile },
      tags: null,
      changed,
      consentTools: [],
      ...footerLink.data,
    },
    text: lines.join("\n"),
  };
}
