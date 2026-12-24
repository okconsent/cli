import { describe, expect, it } from "vitest";
import {
  CONSENT_TOOL_GLOBALS,
  CONSENT_TOOLS,
  type ConsentToolControlAction,
  type ConsentToolSignalType,
  consentToolById,
  consentToolName,
  consentToolSignals,
  TCF_APIS,
} from "./index";

/** Every action a control may have: the type makes this list complete. */
const CONTROL_ACTIONS = {
  opens: true,
  accepts: true,
  rejects: true,
  saves: true,
  withdraws: true,
  closes: true,
  widget: true,
  policy: true,
  "vendor-list": true,
  form: true,
  embed: true,
  content: true,
} satisfies Record<ConsentToolControlAction, true>;
/** The elements the runtime holds (its blocker's `kindOf`). */
const HELD_ELEMENTS = ["script", "iframe", "img", "source", "link"];

/** The consent tools that `init` and the scanner recognise, in their order. */
const RECOGNISED_TOOLS = [
  "vanilla-cookieconsent",
  "cookiebot",
  "usercentrics",
  "consentmanager",
  "complianz",
  "borlabs-cookie",
  "cookieyes",
  "iubenda",
  "onetrust",
  "klaro",
  "osano",
  "termly",
  "pandectes",
  "consentmo",
  "google-cmp",
];

/** Examples from each vendor's public documentation, by what they are. */
const SAMPLES: Record<
  string,
  Partial<Record<ConsentToolSignalType, string[]>>
> = {
  "vanilla-cookieconsent": {
    url: [
      "https://cdn.jsdelivr.net/gh/orestbida/cookieconsent@3.1.0/dist/cookieconsent.umd.js",
      "https://cdn.jsdelivr.net/gh/orestbida/cookieconsent@3.1.0/dist/cookieconsent.css",
      "/assets/cookieconsent.umd.js?v=3",
    ],
    global: ["CookieConsent.run", "initCookieConsent"],
    cookie: ["cc_cookie"],
    package: ["vanilla-cookieconsent"],
    snippet: ["CookieConsent.run({"],
  },
  cookiebot: {
    url: [
      "https://consent.cookiebot.com/uc.js",
      "https://consentcdn.cookiebot.com/consentconfig/x/state.js",
    ],
    global: ["Cookiebot"],
    cookie: ["CookieConsent", "CookieConsentBulkTicket"],
    "wordpress-plugin": ["cookiebot"],
    snippet: ['src="https://consent.cookiebot.com/uc.js"'],
  },
  usercentrics: {
    url: [
      "https://app.usercentrics.eu/browser-ui/latest/loader.js",
      "https://web.cmp.usercentrics.eu/ui/loader.js",
    ],
    global: ["UC_UI", "__ucCmp"],
    "storage-key": ["uc_settings", "uc_user_interaction"],
    package: ["@usercentrics/cmp-browser-sdk"],
    snippet: ["UC_UI.showSecondLayer()"],
  },
  consentmanager: {
    url: ["https://cdn.consentmanager.net/delivery/autoblocking/1.js"],
    // Its stub code ("Adjusting the stub code") and its debugger console.
    global: ["cmp_host", "cmp_id", "cmp_setStub", "cmp_loadconsole"],
    cookie: ["__cmpconsentx12345", "__cmpccx12345"],
    "wordpress-plugin": ["consent-manager"],
    snippet: ["//delivery.consentmanager.net/delivery/cmp.php"],
  },
  complianz: {
    url: [
      "https://shop.test/wp-content/plugins/complianz-gdpr/cookiebanner/js/complianz.min.js?ver=7",
      "/wp-content/plugins/complianz-gdpr-premium/assets/x.css",
    ],
    global: ["complianz"],
    cookie: ["cmplz_banner-status", "cmplz_consented_services"],
    "wordpress-plugin": ["complianz-gdpr", "complianz-gdpr-premium"],
    snippet: ['var complianz = {"prefix":"cmplz_"};'],
  },
  "borlabs-cookie": {
    url: [
      "https://shop.test/wp-content/plugins/borlabs-cookie/assets/javascript/borlabs-cookie.min.js",
      "https://shop.test/wp-content/cache/borlabs-cookie/1/borlabs-cookie-1-en.css",
    ],
    global: ["BorlabsCookie", "borlabsCookieConfig"],
    cookie: ["borlabs-cookie"],
    "wordpress-plugin": ["borlabs-cookie"],
  },
  cookieyes: {
    url: [
      "https://cdn-cookieyes.com/client_data/e5ee5d26e0341217ffb7eccd/script.js",
      "https://shop.test/wp-content/plugins/cookie-law-info/lite/frontend/js/script.min.js",
    ],
    global: ["getCkyConsent"],
    cookie: ["cookieyes-consent", "viewed_cookie_policy"],
    "wordpress-plugin": ["cookie-law-info"],
    snippet: ["https://cdn-cookieyes.com/client_data/x/script.js"],
  },
  iubenda: {
    url: [
      "https://cdn.iubenda.com/cs/iubenda_cs.js",
      "//cdn.iubenda.com/cs/tcf/stub-v2.js",
    ],
    global: ["_iub.csConfiguration", "_iub.cs"],
    cookie: ["_iub_cs-12345678"],
    "wordpress-plugin": ["iubenda-cookie-law-solution"],
    snippet: ["var _iub = _iub || []; _iub.csConfiguration = {"],
  },
  onetrust: {
    url: [
      "https://cdn.cookielaw.org/scripttemplates/otSDKStub.js",
      "https://cdn.cookielaw.org/consent/x/OtAutoBlock.js",
    ],
    global: ["OneTrust", "Optanon", "OptanonWrapper"],
    cookie: ["OptanonConsent", "OptanonAlertBoxClosed"],
    snippet: ["function OptanonWrapper() {}"],
  },
  klaro: {
    url: ["https://cdn.kiprotect.com/klaro/v0.7/klaro.js", "/js/klaro.js"],
    global: ["klaro", "klaroConfig"],
    cookie: ["klaro"],
    "storage-key": ["klaro"],
    package: ["klaro"],
    snippet: ["var klaroConfig = {"],
  },
  osano: {
    url: [
      "https://cmp.osano.com/16A0DbT9yDNIaQkvZ/x/osano.js",
      "https://cdn.jsdelivr.net/npm/cookieconsent@3/build/cookieconsent.min.js",
    ],
    global: ["Osano", "cookieconsent.initialise"],
    cookie: ["osano_consentmanager", "cookieconsent_status"],
    package: ["cookieconsent"],
    snippet: ["window.cookieconsent.initialise({"],
  },
  termly: {
    url: [
      "https://app.termly.io/resource-blocker/x?autoBlock=on",
      "https://app.termly.io/embed.min.js",
    ],
    global: ["Termly"],
    cookie: ["TERMLY_API_CACHE"],
    "wordpress-plugin": ["uk-cookie-consent"],
    snippet: ['<script src="https://app.termly.io/embed.min.js">'],
  },
  pandectes: {
    url: [
      "https://cdn.shopify.com/extensions/6110e6e6-11de-41ee-8f29-ae62507bc73b/pandectes-gdpr-compliance-96/assets/pandectes-core.js",
      "https://cdn.shopify.com/proxy/5f9815de638bdd6ff91a0e4ac91dc8c78b381461559c9c78b08728f8f3dcff24/s.pandect.es/scripts/pandectes-core.js?shop=pandectes.myshopify.com&sp-cache-control=cHVibGljLCBtYXgtYWdlPTkwMA",
      "https://s.pandect.es/scripts/pandectes-core.js?shop=pandectes.myshopify.com",
      "https://shop.test/cdn/shop/files/pandectes-rules.js",
      "/assets/pandectes-rules.min.js",
    ],
    global: ["Pandectes"],
    cookie: ["_pandectes_gdpr"],
    snippet: [
      "<script src=\"{{ 'pandectes-rules.js' | file_url }}\"></script>",
      '{% render "pandectes-rules" %}',
    ],
  },
  consentmo: {
    url: [
      "https://cdn.shopify.com/extensions/01a1f83d-c0f1-7a45-a3cd-db93a182bf90/gdpr-backpack-971/assets/consentmo_cookie_consent.js",
      "https://cdn.shopify.com/extensions/01a1f83d-c0f1-7a45-a3cd-db93a182bf90/gdpr-backpack-971/assets/layout-cookie-bar.consentmo.js",
      "https://app.consentmo.com/users/getCookieConsentSettings?shop=shop.myshopify.com",
      "https://gdpr.apps.isenselabs.com/",
      "https://consentmo-geo.com/users/checkIp",
    ],
    cookie: ["cookieconsent_preferences_disabled"],
    "storage-key": ["csmConsentIdentifier"],
    package: ["@consentmo/consentmo-hydrogen"],
  },
  "google-cmp": {
    url: [
      "https://fundingchoicesmessages.google.com/i/pub-1234567890123456?ers=2",
    ],
    cookie: ["FCCDCF", "FCNEC"],
  },
};

const GROUP_TYPES: Record<string, ConsentToolSignalType> = {
  urls: "url",
  globals: "global",
  cookies: "cookie",
  storageKeys: "storage-key",
  wordpressPlugins: "wordpress-plugin",
  packages: "package",
  snippets: "snippet",
};

describe("consent tool signatures", () => {
  it("cover every recognised tool, once", () => {
    expect(CONSENT_TOOLS.map((tool) => tool.id)).toEqual(RECOGNISED_TOOLS);
    expect(consentToolById("cookiebot")?.id).toBe("cookiebot");
    expect(consentToolById("nope")).toBeUndefined();
  });

  it("give every tool at least one script or plugin signature and one more signal", () => {
    for (const tool of CONSENT_TOOLS) {
      const hasLoad = tool.urls.length + tool.wordpressPlugins.length > 0;
      expect(hasLoad, `${tool.id} has no URL or plugin`).toBe(true);
      const signalGroups = Object.keys(GROUP_TYPES).filter(
        (group) => (tool[group as keyof typeof tool] as string[]).length > 0,
      );
      expect(signalGroups.length, tool.id).toBeGreaterThan(1);
    }
  });

  it("names a tool in the requested language, falling back to its English name", () => {
    expect(consentToolName("google-cmp")).toBe("Google Privacy & messaging");
    expect(consentToolName("google-cmp", "en")).toBe(
      "Google Privacy & messaging",
    );
    expect(consentToolName("google-cmp", "de")).toBe(
      "Google Datenschutz und Mitteilungen",
    );
    expect(consentToolName("cookiebot", "de")).toBe("Cookiebot");
    expect(consentToolName("unknown-tool")).toBe("unknown-tool");
  });

  it("gives every tool whose owner decides the facts its texts need", () => {
    expect(consentToolById("google-cmp")?.ownerDecides).toMatchObject({
      provider: "Google",
    });
    for (const tool of CONSENT_TOOLS) {
      if (!tool.ownerDecides) continue;
      expect(tool.ownerDecides.provider.trim(), tool.id).not.toBe("");
      expect(tool.ownerDecides.switchOff.en.trim(), tool.id).not.toBe("");
      expect(tool.ownerDecides.switchOff.de.trim(), tool.id).not.toBe("");
    }
  });

  for (const tool of CONSENT_TOOLS) {
    describe(tool.name, () => {
      const samples = SAMPLES[tool.id] ?? {};

      it("matches its samples, and only itself", () => {
        for (const [type, values] of Object.entries(samples)) {
          for (const value of values ?? []) {
            const hits = consentToolSignals(
              type as ConsentToolSignalType,
              value,
            ).map((signal) => signal.tool);
            expect(hits, `${type} ${value}`).toEqual([tool.id]);
          }
        }
      });
    });
  }

  it("does not mistake neighbours for each other", () => {
    // `CookieConsent` is Cookiebot's cookie, not the vanilla-cookieconsent object.
    expect(
      consentToolSignals("cookie", "CookieConsent").map((s) => s.tool),
    ).toEqual(["cookiebot"]);
    expect(consentToolSignals("global", "CookieConsent")).toEqual([]);
    // iubenda's privacy-policy widgets are not its consent solution.
    expect(
      consentToolSignals("url", "https://cdn.iubenda.com/iubenda.js"),
    ).toEqual([]);
    expect(
      consentToolSignals("url", "https://www.googletagmanager.com/gtm.js"),
    ).toEqual([]);
    expect(consentToolSignals("cookie", "_ga")).toEqual([]);
    // Consentmo sets `cookieconsent_status` too, but that cookie stays the
    // cookieconsent library's (Osano); Shopify's own extension files are
    // nobody's.
    expect(
      consentToolSignals("cookie", "cookieconsent_status").map((s) => s.tool),
    ).toEqual(["osano"]);
    expect(
      consentToolSignals(
        "url",
        "https://cdn.shopify.com/extensions/0199/judgeme-1/assets/loader.js",
      ),
    ).toEqual([]);
    // Google's own consent message is a consent tool, not AdSense.
    expect(
      consentToolSignals(
        "url",
        "https://fundingchoicesmessages.google.com/i/pub-1234567890123456?ers=2",
      ).map((signal) => signal.tool),
    ).toEqual(["google-cmp"]);
  });

  it("matches protocol-relative URLs and ignores fragments", () => {
    expect(
      consentToolSignals("url", "//consent.cookiebot.com/uc.js#x").map(
        (s) => s.tool,
      ),
    ).toEqual(["cookiebot"]);
  });

  it("records the TCF and US Privacy APIs a tool provides by its documentation, and none it does not document", () => {
    expect(
      Object.fromEntries(
        CONSENT_TOOLS.flatMap((tool) =>
          tool.tcf ? [[tool.id, tool.tcf]] : [],
        ),
      ),
    ).toEqual({
      consentmanager: ["__cmp", "__tcfapi", "__uspapi", "__gpp"],
      iubenda: ["__tcfapi"],
      onetrust: ["__tcfapi", "__uspapi"],
    });
    for (const tool of CONSENT_TOOLS) {
      for (const api of tool.tcf ?? []) expect(TCF_APIS).toContain(api);
    }
  });

  it("gives every control an action the CLI knows and a trigger", () => {
    for (const tool of CONSENT_TOOLS) {
      for (const control of tool.controls ?? []) {
        expect(Object.keys(CONTROL_ACTIONS), tool.id).toContain(control.does);
        const { does: _does, ...trigger } = control;
        expect(Object.values(trigger), tool.id).toHaveLength(
          "attribute" in control ? 2 : 1,
        );
        for (const value of Object.values(trigger)) {
          expect(value.trim(), tool.id).not.toBe("");
        }
      }
    }
  });

  it("starts every open call with a name the tool provides", () => {
    for (const tool of CONSENT_TOOLS) {
      const names: string[] = [
        ...tool.globals,
        ...(tool.calls ?? []),
        ...(tool.tcf ?? []),
      ];
      for (const call of tool.openCalls ?? []) {
        expect(names, `${tool.id}: ${call}`).toContain(
          /^[\w$]+/.exec(call)?.[0],
        );
      }
    }
  });

  it("marks only elements OKConsent's markup can hold, each by something of the tool's", () => {
    for (const tool of CONSENT_TOOLS) {
      for (const marker of tool.markers ?? []) {
        for (const tag of marker.tags) {
          expect(HELD_ELEMENTS, tool.id).toContain(tag);
        }
        // Without one, every script of the site would count as held back.
        expect(
          (marker.attributes?.length ?? 0) > 0 ||
            marker.className !== undefined ||
            marker.classPrefix !== undefined,
          tool.id,
        ).toBe(true);
      }
    }
  });

  it("keeps the extra call names out of the globals the scanner looks up", () => {
    for (const tool of CONSENT_TOOLS) {
      for (const name of tool.calls ?? []) {
        expect(CONSENT_TOOL_GLOBALS).not.toContain(name);
      }
    }
  });
});
