/**
 * The IAB frameworks' APIs a consent tool may provide on `window`: TCF v1
 * (`__cmp`), TCF v2 (`__tcfapi`), the US Privacy API (`__uspapi`) and GPP
 * (`__gpp`).
 */
export const TCF_APIS = ["__cmp", "__tcfapi", "__uspapi", "__gpp"] as const;
export type TcfApi = (typeof TCF_APIS)[number];

/** What a control that the site wires to a consent tool does while the tool runs. */
export type ConsentToolControlAction =
  /** Opens the tool's cookie settings or its banner again. */
  | "opens"
  | "accepts"
  | "rejects"
  /** Saves the choices made in the tool's settings. */
  | "saves"
  | "withdraws"
  /** Closes the tool's banner or settings. */
  | "closes"
  /** Shows or hides the tool's floating button. */
  | "widget"
  /** Shows the tool's cookie policy, cookie declaration or notice. */
  | "policy"
  /** Shows the TCF vendor list. */
  | "vendor-list"
  /** Opens a request form (data subject request, whistleblowing). */
  | "form"
  /** A placeholder the tool fills with its own content (a policy, a service list). */
  | "embed"
  /** Content only the tool renders (a WordPress shortcode's output). */
  | "content";

/**
 * How the site's markup wires a control to the tool, by the tool's own
 * documentation: an attribute with a value (`data-cc="show-preferencesModal"`),
 * a class (`cky-banner-element`), a link's address (`#reopenBanner` as the
 * fragment of any address, `?cmpscreen` as the whole query of any address, a
 * value ending in `=` as the start of the query), an element's id, or a
 * WordPress shortcode (`[cookie_settings]`, matched by what follows `[`).
 */
export type ConsentToolControl = { does: ConsentToolControlAction } & (
  | { attribute: string; value: string }
  | { className: string }
  | { href: string }
  | { id: string }
  | { shortcode: string }
);

/**
 * The markup with which the tool's documentation tells owners to hold a
 * script or embed back until consent (`<script type="text/plain"
 * data-cookieconsent="…">`). Once the tool is gone, nothing runs or loads
 * it. An element carries the marker when it is one of `tags`, has
 * `type="text/plain"` where `textPlain` says so, has every attribute in
 * `attributes`, and has the class `className` or a class that starts with
 * `classPrefix`.
 */
export interface ConsentToolMarker {
  tags: string[];
  textPlain?: boolean;
  attributes?: string[];
  className?: string;
  classPrefix?: string;
}

/**
 * How to recognise another consent tool. Plain data from public knowledge
 * (script hosts and paths, global names, cookie names, plugin slugs, package
 * names), shared by the scanner and the CLI. Review it against each vendor's
 * public documentation when a tool changes its hosting.
 */
export interface ConsentToolSignature {
  /** Stable id; also the anchor of the removal guide. */
  id: string;
  name: string;
  /** The tool's name in a language where it is not its English `name`. */
  names?: { de: string };
  /**
   * The site owner decides whether the tool's messages stay, not the
   * developer or agent who sets the site up: the scan reports
   * `consent-tool-owner-decides` (info) instead of `consent-tool-installed`,
   * and no install path says to remove it. Its texts fill in the company
   * whose messages the tool shows (`provider`) and where the owner switches
   * them off (`switchOff`).
   */
  ownerDecides?: {
    /** The company whose messages the tool shows. */
    provider: string;
    /** Where the owner switches the messages off, in English and German. */
    switchOff: { en: string; de: string };
  };
  /**
   * URL patterns (`*` wildcard, whole value) for the scripts, stylesheets and
   * requests the tool loads. A pattern that starts with `*` also matches a
   * relative reference such as `/js/cookieconsent.umd.js`. Files of a plugin in
   * `wordpressPlugins` match without being listed here.
   */
  urls: string[];
  /** Names or dotted paths the tool puts on `window`; the scanner looks them up. */
  globals: string[];
  /** Cookie name patterns. */
  cookies: string[];
  /** `localStorage` and `sessionStorage` key patterns. */
  storageKeys: string[];
  /** Plugin folders under `wp-content/plugins` (the WordPress.org slug or the vendor's folder). */
  wordpressPlugins: string[];
  /** npm package names. */
  packages: string[];
  /** Text that initialises or loads the tool in page or application code (substring). */
  snippets: string[];
  /**
   * The IAB APIs the tool provides, by its own documentation; absent where
   * its documentation was not checked. Every TCF tool provides some of them,
   * so they do not identify it and are not among its globals.
   */
  tcf?: TcfApi[];
  /**
   * The controls the tool's documentation tells site owners to put in their
   * markup (links and buttons that open its settings, accept or reject,
   * placeholders it fills, WordPress shortcodes). They stop working once the
   * tool is removed. Used by the CLI only.
   */
  controls?: ConsentToolControl[];
  /**
   * The calls the tool's documentation puts in a link's or button's handler
   * to open its settings (`klaro.show()`); a handler that holds exactly one
   * of them can open OKConsent's settings instead. Used by the CLI only.
   */
  openCalls?: string[];
  /**
   * Names the tool's documentation calls that are not among its `globals`,
   * because they do not identify it on a page (`showPreferences`). The CLI
   * looks for calls to them only while it removes the tool; the scanner never
   * looks them up.
   */
  calls?: string[];
  /**
   * The markup that holds the site's scripts and embeds back for the tool
   * (`ConsentToolMarker`). Used by the CLI only.
   */
  markers?: ConsentToolMarker[];
  /**
   * The elements of the tool's banner on a site's page, its backdrop
   * included, as CSS selectors the tool's own documentation or code names.
   * The scanner hides them for the start page's screenshots, pressing nothing
   * (`CONSENT_BANNER_SELECTORS`). Absent where they were not checked.
   */
  banner?: string[];
}

type Signature = Omit<ConsentToolSignature, keyof Defaults> & Partial<Defaults>;
type Defaults = Pick<
  ConsentToolSignature,
  | "urls"
  | "globals"
  | "cookies"
  | "storageKeys"
  | "wordpressPlugins"
  | "packages"
  | "snippets"
>;

const tool = (signature: Signature): ConsentToolSignature => ({
  urls: [],
  globals: [],
  cookies: [],
  storageKeys: [],
  wordpressPlugins: [],
  packages: [],
  snippets: [],
  ...signature,
});

/** The tools `init` and the scanner recognise. */
export const CONSENT_TOOLS: readonly ConsentToolSignature[] = [
  tool({
    id: "vanilla-cookieconsent",
    name: "vanilla-cookieconsent",
    banner: [
      // v3: https://raw.githubusercontent.com/orestbida/cookieconsent/master/docs/advanced/ui-customization.md
      "#cc-main",
      // v2: https://raw.githubusercontent.com/orestbida/cookieconsent/v2.9.2/src/cookieconsent.js
      "#cc--main",
      "#cm-ov",
      "#cs-ov",
    ],
    urls: [
      "https://cdn.jsdelivr.net/gh/orestbida/cookieconsent@*",
      "https://cdn.jsdelivr.net/npm/vanilla-cookieconsent@*",
      "https://unpkg.com/vanilla-cookieconsent@*",
      "https://cdnjs.cloudflare.com/ajax/libs/vanilla-cookieconsent/*",
      "*/cookieconsent.umd.js*",
    ],
    // `CookieConsent` alone is also a legacy Cookiebot global, so only the
    // function this library adds identifies it.
    globals: ["CookieConsent.run", "initCookieConsent"],
    cookies: ["cc_cookie"],
    packages: ["vanilla-cookieconsent"],
    snippets: ["CookieConsent.run(", "initCookieConsent("],
    controls: [
      // v3: https://cookieconsent.orestbida.com/advanced/custom-attribute.html
      { attribute: "data-cc", value: "show-preferencesModal", does: "opens" },
      { attribute: "data-cc", value: "show-consentModal", does: "opens" },
      { attribute: "data-cc", value: "accept-all", does: "accepts" },
      { attribute: "data-cc", value: "accept-necessary", does: "rejects" },
      { attribute: "data-cc", value: "accept-custom", does: "saves" },
      // v2: https://raw.githubusercontent.com/orestbida/cookieconsent/v2.9.2/Readme.md
      { attribute: "data-cc", value: "c-settings", does: "opens" },
    ],
    markers: [
      // v3: https://raw.githubusercontent.com/orestbida/cookieconsent/master/docs/advanced/manage-scripts.md
      { tags: ["script"], textPlain: true, attributes: ["data-category"] },
      // v2: https://raw.githubusercontent.com/orestbida/cookieconsent/v2.9.2/Readme.md
      {
        tags: ["script"],
        textPlain: true,
        attributes: ["data-cookiecategory"],
      },
    ],
  }),
  tool({
    id: "cookiebot",
    name: "Cookiebot",
    banner: [
      // https://support.cookiebot.com/hc/en-us/articles/360003922714-Overriding-styles-for-the-cookie-banner-with-an-external-stylesheet
      "#CybotCookiebotDialog",
    ],
    urls: ["https://*.cookiebot.com/*", "https://*.cookiebot.eu/*"],
    globals: ["Cookiebot"],
    cookies: ["CookieConsent", "CookieConsentBulkTicket"],
    wordpressPlugins: ["cookiebot"],
    snippets: ["consent.cookiebot.com", "consent.cookiebot.eu"],
    controls: [
      // https://wordpress.org/plugins/cookiebot/
      { shortcode: "cookie_declaration", does: "policy" },
    ],
    openCalls: [
      // https://support.cookiebot.com/hc/en-us/articles/360003798814-Changing-or-withdrawing-consent
      "Cookiebot.renew()",
      // https://support.cookiebot.com/hc/en-us/articles/4406571299346-The-Cookiebot-CMP-Privacy-trigger-Cookiebot-Admin
      "Cookiebot.show()",
    ],
    markers: [
      // https://www.cookiebot.com/en/developer/
      { tags: ["script"], textPlain: true, attributes: ["data-cookieconsent"] },
    ],
  }),
  tool({
    id: "usercentrics",
    name: "Usercentrics",
    urls: ["https://*.usercentrics.eu/*"],
    globals: ["UC_UI", "__ucCmp"],
    storageKeys: ["uc_settings", "uc_user_interaction"],
    packages: ["@usercentrics/cmp-browser-sdk"],
    snippets: ["usercentrics.eu", "UC_UI."],
    controls: [
      // CMP v1 anchors: https://docs.usercentrics.com/anchor-links.md
      { href: "#uc-central-modal-show", does: "opens" },
      { href: "#uc-corner-modal-show", does: "opens" },
      { href: "#uc-corner-modal-hide", does: "closes" },
      { href: "#uc-info-modal-show", does: "opens" },
      { href: "#uc-banner-show", does: "opens" },
      { href: "#uc-banner-hide", does: "closes" },
      { href: "#uc-banner-toggle", does: "opens" },
      { href: "#uc-button-show", does: "widget" },
      { href: "#uc-button-hide", does: "widget" },
      { href: "#uc-button-toggle", does: "widget" },
      { href: "#uc-chip-show", does: "widget" },
      { href: "#uc-chip-hide", does: "widget" },
      { href: "#uc-accept-all-consents", does: "accepts" },
      {
        href: "#uc-accept-all-consents-and-close-initial-view",
        does: "accepts",
      },
      { href: "#uc-deny-all-consents", does: "rejects" },
      {
        href: "#uc-deny-all-consents-and-close-initial-view",
        does: "rejects",
      },
      // Embeddings: https://docs.usercentrics.com/v2-embeddings.md
      { className: "uc-embed", does: "embed" },
      { className: "uc-embed-tcf", does: "embed" },
    ],
    openCalls: [
      // https://support.usercentrics.com/hc/en-us/articles/10911547924508-How-can-I-set-up-a-Privacy-Link
      "UC_UI.showSecondLayer()",
    ],
    markers: [
      // https://docs.usercentrics.com/direct-implementation-guide.md
      { tags: ["script"], textPlain: true, attributes: ["data-usercentrics"] },
      // https://docs.usercentrics.com/smart-data-protector.md
      { tags: ["iframe"], attributes: ["uc-src"] },
    ],
  }),
  tool({
    id: "consentmanager",
    name: "consentmanager",
    banner: [
      // https://www.consentmanager.net/en/help/getting-started/further-customization-of-the-cmp-custom-css/
      "#cmpwrapper",
    ],
    urls: [
      "https://*.consentmanager.net/*",
      "https://cdn.consentmanager.mgr.consensu.org/*",
    ],
    // From its stub code ("Adjusting the stub code") and its debugger console.
    // Not `__cmp`, `__tcfapi` or `__uspapi`: every TCF tool provides those.
    globals: [
      "cmp_id",
      "cmp_params",
      "cmp_host",
      "cmp_cdn",
      "cmp_setlang",
      "cmp_getlang",
      "cmp_addFrame",
      "cmp_rc",
      "cmp_stub",
      "cmp_msghandler",
      "cmp_setStub",
      "cmp_loadconsole",
    ],
    cookies: ["__cmpconsent*", "__cmpcc*"],
    wordpressPlugins: ["consent-manager"],
    snippets: ["consentmanager.net"],
    // Its stub code sets them up ("Adjusting the stub code"); `__gpp` is in
    // its JavaScript API:
    // https://www.consentmanager.net/en/help/developer-reference/javascript-api/
    tcf: ["__cmp", "__tcfapi", "__uspapi", "__gpp"],
    controls: [
      // https://www.consentmanager.net/en/help/integration/manually-opening-resurfaceing-the-consent-layer/
      { href: "?cmpscreen", does: "opens" },
      { href: "#cmpscreen", does: "opens" },
      { href: "?cmpscreencustom", does: "opens" },
      { href: "#cmpscreencustom", does: "opens" },
      { href: "?cmpscreenpolicy", does: "policy" },
      { href: "?cmpscreencookie", does: "policy" },
      { href: "?cmpscreendsar=", does: "form" },
      { href: "?cmpscreenwb=", does: "form" },
    ],
    openCalls: [
      // https://www.consentmanager.net/en/help/developer-reference/javascript-api/
      "__cmp('showScreen')",
      "__cmp('showScreenAdvanced')",
    ],
  }),
  tool({
    id: "complianz",
    name: "Complianz",
    banner: [
      // https://complianz.io/help/wordpress/customization/animate-your-cookie-banner/
      ".cmplz-cookiebanner",
      // https://complianz.io/help/wordpress/customization/css-lesson-22-the-soft-cookiewall-no-scroll-or-blur-effect/
      ".cmplz-soft-cookiewall",
    ],
    globals: ["complianz"],
    cookies: ["cmplz_*"],
    wordpressPlugins: ["complianz-gdpr", "complianz-gdpr-premium"],
    snippets: ["var complianz = "],
    controls: [
      // The vendor's recipe; it works only with the owner's own snippet:
      // https://complianz.io/help/wordpress/customization/add-a-link-to-show-the-cookie-banner/
      { className: "cmplz-show-banner", does: "opens" },
      // https://complianz.io/help/wordpress/configuration/used-shortcodes-by-complianz/
      { shortcode: "cmplz-manage-consent", does: "content" },
      { shortcode: "cmplz-revoke-link", does: "withdraws" },
      { shortcode: "cmplz-accept-link", does: "accepts" },
      { shortcode: "cmplz-document", does: "policy" },
      { shortcode: "cmplz-terms-conditions", does: "policy" },
      { shortcode: "cmplz-data-request", does: "form" },
      { shortcode: "cmplz-dnsmpi-request", does: "form" },
      // https://complianz.io/help/wordpress/configuration/shortcode-for-cookies/
      { shortcode: "cmplz-cookies", does: "policy" },
      // https://complianz.io/help/wordpress/configuration/wrapping-content-in-consent-shortcodes/
      { shortcode: "cmplz-consent-area", does: "content" },
    ],
  }),
  tool({
    id: "borlabs-cookie",
    name: "Borlabs Cookie",
    urls: [
      "*/wp-content/cache/borlabs-cookie/*",
      "*/wp-content/borlabs-cookie/*",
    ],
    globals: ["BorlabsCookie", "borlabsCookieConfig"],
    cookies: ["borlabs-cookie*"],
    wordpressPlugins: ["borlabs-cookie"],
    controls: [
      // https://borlabs.io/docs/javascript-api-v3/
      { className: "borlabs-cookie-open-dialog-preferences", does: "opens" },
      // Version 2 (archived vendor page):
      // http://web.archive.org/web/20240917045906/https://borlabs.io/kb/list-of-all-shortcodes/
      {
        shortcode: 'borlabs-cookie type="btn-cookie-preference"',
        does: "opens",
      },
      {
        shortcode: 'borlabs-cookie type="btn-switch-consent"',
        does: "content",
      },
      { shortcode: 'borlabs-cookie type="cookie-list"', does: "policy" },
      { shortcode: 'borlabs-cookie type="consent-history"', does: "content" },
      { shortcode: 'borlabs-cookie type="uid"', does: "content" },
    ],
  }),
  tool({
    id: "cookieyes",
    name: "CookieYes",
    urls: [
      "https://cdn-cookieyes.com/*",
      "https://app.cookieyes.com/*",
      "https://log.cookieyes.com/*",
    ],
    globals: ["getCkyConsent"],
    cookies: [
      "cookieyes-*",
      "cookielawinfo-checkbox-*",
      "viewed_cookie_policy",
      "CookieLawInfoConsent",
    ],
    wordpressPlugins: ["cookie-law-info"],
    snippets: ["cdn-cookieyes.com"],
    controls: [
      // https://www.cookieyes.com/documentation/add-revisit-consent-button-footer/
      { className: "cky-banner-element", does: "opens" },
      // https://www.cookieyes.com/documentation/cookie-policy-wordpress/
      { id: "cky-auto-cookie-policy", does: "embed" },
      // The legacy plugin (cookie-law-info):
      // https://www.cookieyes.com/documentation/shortcodes-gdpr-cookie-consent-plugin/
      { shortcode: "cookie_settings", does: "opens" },
      { shortcode: "cookie_button", does: "accepts" },
      { shortcode: "cookie_reject", does: "rejects" },
      { shortcode: "cookie_link", does: "policy" },
      { shortcode: "cookie_close", does: "closes" },
      { shortcode: "cookie_audit", does: "policy" },
      { shortcode: "delete_cookies", does: "withdraws" },
      { shortcode: "cookie_after_accept", does: "content" },
    ],
    // https://www.cookieyes.com/documentation/consent-banner-action-api/
    calls: ["performBannerAction"],
  }),
  tool({
    id: "iubenda",
    name: "iubenda",
    banner: [
      // https://www.iubenda.com/en/help/1205/
      "#iubenda-cs-banner",
    ],
    urls: ["https://cdn.iubenda.com/cs/*", "https://cs.iubenda.com/*"],
    globals: ["_iub.csConfiguration", "_iub.cs"],
    cookies: ["_iub_cs-*"],
    wordpressPlugins: ["iubenda-cookie-law-solution"],
    snippets: ["_iub.csConfiguration", "cdn.iubenda.com/cs/"],
    // Its configuration guide enables the TCF (`enableTcf`).
    tcf: ["__tcfapi"],
    controls: [
      // https://www.iubenda.com/en/help/1205/
      { className: "iubenda-cs-preferences-link", does: "opens" },
      { className: "iubenda-cs-uspr-link", does: "policy" },
      { className: "iubenda-advertising-preferences-link", does: "opens" },
      { className: "iubenda-vendor-list-link", does: "vendor-list" },
      { className: "iubenda-cs-close-btn", does: "accepts" },
      { className: "iubenda-cs-cookie-policy-lnk", does: "policy" },
      // https://www.iubenda.com/en/help/1215/
      { shortcode: "iub-cookie-policy", does: "policy" },
    ],
    markers: [
      // https://www.iubenda.com/en/help/1205/
      { tags: ["script"], textPlain: true, className: "_iub_cs_activate" },
    ],
  }),
  tool({
    id: "onetrust",
    name: "OneTrust",
    banner: [
      // https://developer.onetrust.com/onetrust/docs/javascript-api.md
      "#onetrust-consent-sdk",
    ],
    urls: [
      "https://*.cookielaw.org/*",
      "https://*.onetrust.com/*",
      "https://*.cookiepro.com/*",
      "https://optanon.blob.core.windows.net/*",
    ],
    globals: ["OneTrust", "Optanon", "OptanonWrapper"],
    cookies: ["OptanonConsent", "OptanonAlertBoxClosed"],
    snippets: ["OptanonWrapper", "otSDKStub"],
    // Its developer documentation: the IAB TCF developer guide and TCF stub,
    // and the IAB CCPA US Privacy string.
    tcf: ["__tcfapi", "__uspapi"],
    controls: [
      // The settings link the vendor's AMP code looks up:
      // https://developer.onetrust.com/onetrust/docs/cookie-consent-support-for-amp-websites.md
      { className: "ot-sdk-show-settings", does: "opens" },
    ],
    markers: [
      // https://developer.onetrust.com/onetrust/docs/custom-common-html.md
      { tags: ["script"], textPlain: true, classPrefix: "optanon-category-" },
      {
        tags: ["iframe"],
        attributes: ["data-src"],
        classPrefix: "optanon-category-",
      },
    ],
  }),
  tool({
    id: "klaro",
    name: "Klaro",
    banner: [
      // https://klaro.org/docs/integration/annotated-configuration (the default `elementID`)
      "#klaro",
    ],
    urls: [
      "https://cdn.kiprotect.com/klaro/*",
      "*/klaro.js*",
      "*/klaro.min.js*",
      "*/klaro-no-css.js*",
      "*/klaro-no-translations.js*",
    ],
    globals: ["klaro", "klaroConfig"],
    cookies: ["klaro"],
    storageKeys: ["klaro"],
    packages: ["klaro"],
    snippets: ["klaroConfig", "klaro.show(", "klaro.getManager("],
    openCalls: [
      // https://github.com/kiprotect/klaro (README)
      "klaro.show()",
      "klaro.show(undefined, true)",
    ],
    markers: [
      // Its address in data-src, with or without type="text/plain": the
      // README (https://github.com/kiprotect/klaro, "also works for images,
      // stylesheets and other elements") and the contextual-consent tutorial
      // (https://klaro.org/docs/tutorials/contextual_consent). Only elements
      // OKConsent's markup can hold; a div without Klaro just shows.
      {
        tags: ["script", "iframe", "img", "link", "source"],
        attributes: ["data-name", "data-src"],
      },
      // An inline script, or one that keeps its src: type="text/plain" with
      // data-name (https://klaro.org/docs/getting-started).
      { tags: ["script"], textPlain: true, attributes: ["data-name"] },
    ],
  }),
  tool({
    id: "osano",
    name: "Osano",
    banner: [
      // https://docs.osano.com/en-US/osano/article/aelZSY5t-css-for-customizing-styling-osano-cookie-consent
      ".osano-cm-window",
      ".osano-cm-dialog",
      // The earlier library (`cookieconsent.initialise`): https://raw.githubusercontent.com/osano/cookieconsent/master/src/styles/base.css
      ".cc-window",
    ],
    urls: [
      "https://cmp.osano.com/*",
      "https://*.osano.com/*",
      "https://cdn.jsdelivr.net/npm/cookieconsent@*",
      "https://cdnjs.cloudflare.com/ajax/libs/cookieconsent2/*",
    ],
    globals: ["Osano", "cookieconsent.initialise"],
    cookies: [
      "osano_consentmanager",
      "osano_consentmanager_uuid",
      "cookieconsent_status",
    ],
    packages: ["cookieconsent"],
    snippets: ["cookieconsent.initialise(", "cmp.osano.com"],
    openCalls: [
      // https://docs.osano.com/en-US/osano/article/hjPst0mU-opening-the-drawer-storage-preferences
      "Osano.cm.showDrawer('osano-cm-dom-info-dialog-open')",
    ],
  }),
  tool({
    id: "termly",
    name: "Termly",
    banner: [
      // https://support.termly.io/hc/en-us/articles/49692190480785-Styling-the-consent-banner-data-termly-attributes
      '[data-termly-part="consent-banner"]',
    ],
    urls: ["https://*.termly.io/*"],
    globals: ["Termly"],
    cookies: ["TERMLY_API_CACHE"],
    wordpressPlugins: ["uk-cookie-consent"],
    snippets: ["app.termly.io"],
    controls: [
      // https://support.termly.io/hc/en-us/articles/30710537528977-How-can-I-let-my-users-manage-their-cookie-preferences
      { className: "termly-display-preferences", does: "opens" },
    ],
    // https://support.termly.io/hc/en-us/articles/45784875989009-How-to-Add-a-Cookie-Preferences-Button-on-Wix-Built-Website
    openCalls: ["displayPreferenceModal()"],
    calls: ["displayPreferenceModal"],
  }),
  tool({
    // A Shopify app: its files come from the app's theme extension on
    // cdn.shopify.com, from *.pandect.es or from the theme's own files.
    id: "pandectes",
    name: "Pandectes",
    banner: [
      // https://help.pandectes.io/en/article/how-to-fix-the-banner-hiding-behind-theme-elements-new-version-odvoph/
      "pandectes-cmp",
      // The earlier banner: https://help.pandectes.io/en/article/custom-styling-with-css-legacy-banner-1qt8dtl/
      "#pandectes-banner",
    ],
    urls: [
      "https://*.pandect.es/*",
      "*/pandectes-core*.js*",
      "*/pandectes-rules*.js*",
    ],
    globals: ["Pandectes"],
    cookies: ["_pandectes_gdpr"],
    snippets: ["pandectes-rules"],
    controls: [
      // https://help.pandectes.io/en/article/how-to-re-open-the-cookie-banner-with-a-menu-link-new-version-5j2bea/
      { href: "#reopenBanner", does: "opens" },
      // https://help.pandectes.io/en/article/how-to-create-a-cookies-declaration-page-1ks31kd/
      { id: "pandectes-declaration-container", does: "embed" },
    ],
  }),
  tool({
    // A Shopify app (Consentmo GDPR Compliance, by iSenseLabs): its files come
    // from the app's theme extension on cdn.shopify.com, its settings from
    // app.consentmo.com; a Hydrogen store uses its npm package. Its other
    // cookie, `cookieconsent_status`, stays Osano's: the cookieconsent
    // library sets it too.
    id: "consentmo",
    name: "Consentmo",
    banner: [
      // https://support.consentmo.com/en/article/css-for-the-cookie-banner-preferences-4j3jyc
      ".isense-cc-window",
      ".isense-cc-settings-dialog",
    ],
    urls: [
      "https://app.consentmo.com/*",
      "https://gdpr.apps.isenselabs.com/*",
      "https://consentmo-geo.com/*",
      "*/consentmo_cookie_consent*.js*",
      "*.consentmo.js*",
    ],
    cookies: ["cookieconsent_preferences_disabled"],
    storageKeys: ["csmConsentIdentifier"],
    packages: ["@consentmo/consentmo-hydrogen"],
    // No snippets: the custom-code script (`consentmo-customcode-integration`,
    // listeners for `consentmoSignal`) holds the owner's own code, and a
    // snippet would make the CLI remove an inline script that only mentions it.
    openCalls: [
      // https://support.consentmo.com/en/article/change-my-cookies-choice-footer-link-free-users-mhjol/
      "showPreferences(this); event.preventDefault()",
      // https://support.consentmo.com/en/article/consentmo-storefront-javascript-api-j0ef2h/
      "Consentmo.openDialog('preferences')",
    ],
    calls: ["Consentmo", "showPreferences"],
  }),
  tool({
    // Google's own consent message (Privacy & messaging): AdMob's "Sync
    // consent across multiple apps" (https://support.google.com/admob/answer/16472823)
    // names its host as the consent-deletion endpoint
    // `https://fundingchoicesmessages.google.com/csd`; the cookies FCCDCF and
    // FCNEC are at https://business.safety.google/adscookies/. AdSense or
    // Ad Manager's tag deploys the message once the owner published one
    // (https://developers.google.com/funding-choices/fc-api-docs). The owner
    // chooses Google's CMP or a certified third-party CMP and switches the
    // message off under Privacy & messaging
    // (https://support.google.com/adsense/answer/7584263,
    // https://support.google.com/adsense/answer/13554116); OKConsent only
    // holds `adsbygoogle.js`, so the owner decides whether the messages stay.
    id: "google-cmp",
    name: "Google Privacy & messaging",
    names: { de: "Google Datenschutz und Mitteilungen" },
    ownerDecides: {
      provider: "Google",
      switchOff: {
        en: "in AdSense or Ad Manager under Privacy & messaging",
        de: "in AdSense oder Ad Manager unter „Datenschutz und Mitteilungen“",
      },
    },
    urls: ["https://fundingchoicesmessages.google.com/*"],
    cookies: ["FCCDCF", "FCNEC"],
  }),
];

/** Every global the scanner should look up, sorted. */
export const CONSENT_TOOL_GLOBALS: readonly string[] = [
  ...new Set(CONSENT_TOOLS.flatMap((tool) => tool.globals)),
].sort();

/** The elements of every recognised tool's banner (`banner`), sorted. */
export const CONSENT_BANNER_SELECTORS: readonly string[] = [
  ...new Set(CONSENT_TOOLS.flatMap((tool) => tool.banner ?? [])),
].sort();

export function consentToolById(id: string): ConsentToolSignature | undefined {
  return CONSENT_TOOLS.find((tool) => tool.id === id);
}

/** A tool's name in a language, or its id where no signature has it (any more). */
export const consentToolName = (
  id: string,
  language: "en" | "de" = "en",
): string => {
  const tool = consentToolById(id);
  if (!tool) return id;
  return language === "de" ? (tool.names?.de ?? tool.name) : tool.name;
};

/**
 * The removal guide on the website, the page customers open, in English and
 * German. Each tool has a section whose anchor is its id.
 */
export const CONSENT_TOOL_GUIDE_URLS = {
  en: "https://okconsent.com/docs/remove-existing-consent-tool/",
  de: "https://okconsent.com/de/docs/consent-tool-entfernen/",
} as const;

/** The section of a tool in the removal guide on the website. */
export const consentToolGuideUrl = (
  id: string,
  language: keyof typeof CONSENT_TOOL_GUIDE_URLS = "en",
) => `${CONSENT_TOOL_GUIDE_URLS[language]}#${id}`;
