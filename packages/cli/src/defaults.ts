/**
 * The one place for the product's names and addresses. Everything else reads
 * them from here. No address has a flag: only our own tests' variables (below)
 * change them.
 */

/** Used for the binary, the config directory and the project file. */
export const PRODUCT = "okconsent";

export const DEFAULT_API_URL = "https://api.okconsent.com";
export const DEFAULT_CDN_URL = "https://cdn.okconsent.com";
export const DEFAULT_DASHBOARD_URL = "https://app.okconsent.com";

/** The setup guides: where to add the script and how to change a site's tags, per platform. */
export const SETUP_GUIDES_URL = "https://okconsent.com/docs/";

/** Environment variables, all prefixed. */
export const ENV = {
  apiKey: "OKCONSENT_API_KEY",
  organization: "OKCONSENT_ORGANIZATION",
  /**
   * The three addresses are not in the help or the docs: our own tests and
   * benchmarks point the CLI at a local stack through them.
   */
  apiUrl: "OKCONSENT_API_URL",
  cdnUrl: "OKCONSENT_CDN_URL",
  dashboardUrl: "OKCONSENT_DASHBOARD_URL",
  configDir: "OKCONSENT_CONFIG_DIR",
} as const;

/** Link between a project directory and its site; committed with the project. */
export const PROJECT_FILE = `.${PRODUCT}.json`;

/** Where the site script lives on the CDN (a stable path). */
export const scriptUrl = (cdnUrl: string, siteId: string) =>
  `${cdnUrl.replace(/\/+$/, "")}/s/${siteId}.js`;

/**
 * Where an owner decides an approval. The API sends the link itself
 * (`details.approvalUrl`); this is the same shape for the case it does not.
 * Appended to the dashboard address, so a path in it is kept.
 */
export const approvalUrl = (
  dashboardUrl: string,
  organizationId: string,
  approvalId: string,
) =>
  `${dashboardUrl.replace(/\/+$/, "")}/organizations/${encodeURIComponent(organizationId)}/approvals/${encodeURIComponent(approvalId)}`;
