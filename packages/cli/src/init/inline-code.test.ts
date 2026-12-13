import {
  type ConsentToolSignature,
  consentToolById,
} from "@okconsent/schema/consent-tools";
import { describe, expect, it } from "vitest";
import { type ScriptPlan, separateToolCode } from "./inline-code";
import { tcfCallsIn, toolCallsIn } from "./name-uses";

const tool = (id: string): ConsentToolSignature => {
  const found = consentToolById(id);
  if (!found) throw new Error(`Unknown tool ${id}`);
  return found;
};

/** The plan, with each part as the code it covers. */
function plan(script: string, ...ids: string[]) {
  const result: ScriptPlan = separateToolCode(
    script,
    ids.map((id) => tool(id)),
  );
  switch (result.kind) {
    case "parts": {
      // Statements next to each other share one cut.
      const cuts = new Map(
        result.parts.map(({ cut }) => [`${cut.start}-${cut.end}`, cut]),
      );
      let rest = script;
      for (const cut of [...cuts.values()].sort((a, b) => b.start - a.start)) {
        rest = rest.slice(0, cut.start) + rest.slice(cut.end);
      }
      return {
        kind: result.kind,
        cut: result.parts.map((part) => [
          part.tool,
          part.matched,
          script.slice(part.start, part.end),
        ]),
        rest,
      };
    }
    case "manual":
      return {
        kind: result.kind,
        manual: result.parts.map((part) => [
          part.tool,
          part.reason,
          script.slice(part.start, part.end),
        ]),
      };
    default:
      return { kind: result.kind };
  }
}

describe("what of an inline script is the other cookie banner's", () => {
  it("removes the whole script when everything in it is the banner's", () => {
    expect(plan("\n  function OptanonWrapper() { }\n", "onetrust")).toEqual({
      kind: "whole",
    });
    expect(
      plan(
        `
  var _iub = _iub || [];
  _iub.csConfiguration = { siteId: 1, lang: "en" };
`,
        "iubenda",
      ),
    ).toEqual({ kind: "whole" });
    // Two banners' code, nothing else.
    expect(
      plan(
        "var klaroConfig = {};\nCookieConsent.run({});\n",
        "klaro",
        "vanilla-cookieconsent",
      ),
    ).toEqual({ kind: "whole" });
  });

  it("cuts an empty OptanonWrapper out and keeps the site's code around it", () => {
    expect(
      plan(
        `
  function OptanonWrapper() {}
  window.dataLayer = window.dataLayer || [];
  document.documentElement.dataset.ready = "yes";
`,
        "onetrust",
      ),
    ).toEqual({
      kind: "parts",
      cut: [["onetrust", "OptanonWrapper", "function OptanonWrapper() {}"]],
      rest: `
  window.dataLayer = window.dataLayer || [];
  document.documentElement.dataset.ready = "yes";
`,
    });
  });

  it("cuts a statement that shares its line with the site's code, and only that statement", () => {
    expect(plan("UC_UI.showSecondLayer(); start();", "usercentrics")).toEqual({
      kind: "parts",
      cut: [["usercentrics", "UC_UI.", "UC_UI.showSecondLayer();"]],
      rest: "start();",
    });
  });

  it("follows a name the banner's code declares, as in cookieconsent's version 2 set-up", () => {
    expect(
      plan(
        "var cc = initCookieConsent();\ncc.run({ autorun: true });\nstart();\n",
        "vanilla-cookieconsent",
      ),
    ).toEqual({
      kind: "parts",
      cut: [
        [
          "vanilla-cookieconsent",
          "initCookieConsent(",
          "var cc = initCookieConsent();",
        ],
        ["vanilla-cookieconsent", "cc", "cc.run({ autorun: true });"],
      ],
      rest: "start();\n",
    });
  });

  it("takes a script element the code builds for the banner, as it takes a <script src>", () => {
    const loader = `var s = document.createElement("script");
s.src = "https://consent.cookiebot.com/uc.js";
s.async = true;
document.head.appendChild(s);
`;
    expect(plan(loader, "cookiebot")).toEqual({ kind: "whole" });
    expect(plan(`${loader}start();\n`, "cookiebot")).toEqual({
      kind: "parts",
      cut: [
        ["cookiebot", "s", 'var s = document.createElement("script");'],
        [
          "cookiebot",
          "consent.cookiebot.com",
          's.src = "https://consent.cookiebot.com/uc.js";',
        ],
        ["cookiebot", "s", "s.async = true;"],
        ["cookiebot", "s", "document.head.appendChild(s);"],
      ],
      rest: "start();\n",
    });
  });

  it("splits statements without semicolons where JavaScript does", () => {
    expect(
      plan("var klaroConfig = {\n  services: []\n}\nstart()\n", "klaro"),
    ).toMatchObject({
      kind: "parts",
      rest: "start()\n",
    });
    // A line that starts with `(` continues the statement before it, as in
    // JavaScript: one statement, which calls the site's `start`.
    expect(plan("klaro.show()\n(start)()\n", "klaro")).toMatchObject({
      kind: "manual",
    });
  });

  it("reads strings, template literals, regular expressions and comments as JavaScript does", () => {
    const script = `var klaroConfig = { title: "a; b", note: 'c } d' };
const pattern = /[;}]\\/"/g;
const text = \`one \${ { a: "}" }.a } two\`;
/* klaroConfig in a comment */ start(pattern, text); // and here: klaroConfig
`;
    expect(plan(script, "klaro")).toEqual({
      kind: "parts",
      cut: [
        [
          "klaro",
          "klaroConfig",
          `var klaroConfig = { title: "a; b", note: 'c } d' };`,
        ],
      ],
      rest: script.slice(script.indexOf("const pattern")),
    });
  });

  it("finds nothing to remove when the banner is only named in a comment", () => {
    expect(plan("// OptanonWrapper was here\nstart();\n", "onetrust")).toEqual({
      kind: "none",
    });
  });

  it("cuts the import of the banner's package and the code that uses what it imports", () => {
    expect(
      plan(
        'import CookieConsent from "vanilla-cookieconsent";\nimport { start } from "/js/site.js";\nCookieConsent.run({});\nstart();\n',
        "vanilla-cookieconsent",
      ),
    ).toEqual({
      kind: "parts",
      cut: [
        [
          "vanilla-cookieconsent",
          "vanilla-cookieconsent",
          'import CookieConsent from "vanilla-cookieconsent";',
        ],
        [
          "vanilla-cookieconsent",
          "CookieConsent.run(",
          "CookieConsent.run({});",
        ],
      ],
      rest: 'import { start } from "/js/site.js";\nstart();\n',
    });
    // Loaded on demand, with nothing of the site's in it: the banner's.
    expect(
      plan(
        'import("vanilla-cookieconsent").then((module) => module.run({}));\nstart();\n',
        "vanilla-cookieconsent",
      ),
    ).toMatchObject({ kind: "parts", rest: "start();\n" });
    // Loaded on demand by the site's code, which does more: the site's.
    const later =
      'import("vanilla-cookieconsent").then((module) => { module.run({}); startSlider(); });';
    expect(plan(`${later}\nstart();\n`, "vanilla-cookieconsent")).toEqual({
      kind: "manual",
      manual: [["vanilla-cookieconsent", "mixed", later]],
    });
  });

  it("treats a template's output tag as a value", () => {
    expect(
      plan("var complianz = {{ complianz | json }};\nstart();\n", "complianz"),
    ).toMatchObject({ kind: "parts", rest: "start();\n" });
  });
});

describe("what is left to a person, with the script unchanged", () => {
  it("an OptanonWrapper with a body: the body is the site's own code", () => {
    const body = `function OptanonWrapper() {
  dataLayer.push({ event: "OneTrustGroupsUpdated" });
}`;
    expect(plan(`${body}\nstart();\n`, "onetrust")).toEqual({
      kind: "manual",
      manual: [["onetrust", "callback", body]],
    });
  });

  it("a call into the banner inside the site's own function", () => {
    const listener = `document.querySelector("#settings").addEventListener("click", function () {
  UC_UI.showSecondLayer();
});`;
    expect(plan(`${listener}\nstart();\n`, "usercentrics")).toEqual({
      kind: "manual",
      manual: [["usercentrics", "mixed", listener]],
    });
  });

  it("a configuration with a callback of the site's", () => {
    const run = "CookieConsent.run({ onConsent: () => startAnalytics() });";
    expect(plan(`${run}\nstart();\n`, "vanilla-cookieconsent")).toEqual({
      kind: "manual",
      manual: [["vanilla-cookieconsent", "mixed", run]],
    });
  });

  it("the site's code that uses the banner after its own code would be cut", () => {
    expect(
      plan(
        "UC_UI.showSecondLayer();\nif (window.UC_UI) start();\n",
        "usercentrics",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        ["usercentrics", "tool-code", "UC_UI.showSecondLayer();"],
        ["usercentrics", "uses-tool", "if (window.UC_UI) start();"],
      ],
    });
    expect(
      plan(
        "var cc = initCookieConsent();\nbutton.onclick = () => cc.show();\n",
        "vanilla-cookieconsent",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        ["vanilla-cookieconsent", "tool-code", "var cc = initCookieConsent();"],
        [
          "vanilla-cookieconsent",
          "uses-tool",
          "button.onclick = () => cc.show();",
        ],
      ],
    });
  });

  it("a snippet in the site's own code, and the lines that work with what it sets up", () => {
    expect(
      plan(
        `var cfg = {};
cfg.url = "https://consent.cookiebot.com/uc.js";
loadAll(cfg);
start();
`,
        "cookiebot",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        ["cookiebot", "related", "var cfg = {};"],
        [
          "cookiebot",
          "mixed",
          'cfg.url = "https://consent.cookiebot.com/uc.js";',
        ],
        ["cookiebot", "related", "loadAll(cfg);"],
      ],
    });
    // A script element with a callback of the site's when it has loaded.
    expect(
      plan(
        `var s = document.createElement("script");
s.src = "https://consent.cookiebot.com/uc.js";
s.onload = function () { start(); };
document.head.appendChild(s);
`,
        "cookiebot",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        ["cookiebot", "related", 'var s = document.createElement("script");'],
        [
          "cookiebot",
          "mixed",
          's.src = "https://consent.cookiebot.com/uc.js";',
        ],
        ["cookiebot", "related", "s.onload = function () { start(); };"],
        ["cookiebot", "related", "document.head.appendChild(s);"],
      ],
    });
    // A list of the site's scripts that holds the banner's address.
    expect(
      plan(
        'loadScripts(["https://app.termly.io/embed.min.js", "/js/app.js"]);\n',
        "termly",
      ),
    ).toMatchObject({ kind: "manual" });
  });

  it("code it cannot read safely: the lines that name the banner", () => {
    const cases: [string, string][] = [
      [
        'var klaroConfig = { title: "unterminated };\nstart();\n',
        'var klaroConfig = { title: "unterminated };',
      ],
      [
        "{% if klaro %}\nvar klaroConfig = {};\n{% endif %}\nstart();\n",
        "var klaroConfig = {};",
      ],
      [
        "<?php if ($klaro): ?>\nvar klaroConfig = {};\n<?php endif; ?>\nstart();\n",
        "var klaroConfig = {};",
      ],
      ["var klaroConfig = {};\nstart(\n", "var klaroConfig = {};"],
    ];
    for (const [script, line] of cases) {
      expect(plan(script, "klaro"), script).toEqual({
        kind: "manual",
        manual: [["klaro", "unreadable", line]],
      });
    }
  });

  it("a cut that would join the site's statements into one", () => {
    expect(
      plan("start()\nUC_UI.showSecondLayer();\n(more)()\n", "usercentrics"),
    ).toEqual({
      kind: "manual",
      manual: [["usercentrics", "unsafe-cut", "UC_UI.showSecondLayer();"]],
    });
  });
});

describe("the banner's own code in functions", () => {
  const loader = `var s = document.createElement("script");
  s.src = "https://consent.cookiebot.com/uc.js";
  document.head.appendChild(s);`;

  it("takes a function run at once (an IIFE) that only loads the banner", () => {
    expect(plan(`(function () {\n  ${loader}\n})();\n`, "cookiebot")).toEqual({
      kind: "whole",
    });
    expect(
      plan(`(function () {\n  ${loader}\n})();\nstartSlider();\n`, "cookiebot"),
    ).toMatchObject({ kind: "parts", rest: "startSlider();\n" });
  });

  it("leaves an IIFE with the site's code in it", () => {
    const iife = `(function () {\n  ${loader}\n  startSlider();\n})();`;
    expect(plan(`${iife}\n`, "cookiebot")).toEqual({
      kind: "manual",
      manual: [["cookiebot", "mixed", iife]],
    });
  });

  it("takes a listener for the page's load that only sets up the banner", () => {
    expect(
      plan(
        'window.addEventListener("load", function () {\n  window.cookieconsent.initialise({ palette: {} });\n});\n',
        "osano",
      ),
    ).toEqual({ kind: "whole" });
  });

  it("takes a configuration whose callbacks only log, and that reads the page for the banner", () => {
    const run = `window.cookieconsent.initialise({
  container: document.getElementById("content"),
  onStatusChange: function (status) {
    console.log(this.hasConsented() ? "enable cookies" : "disable cookies");
  },
});`;
    expect(plan(`${run}\nstart();\n`, "osano")).toMatchObject({
      kind: "parts",
      rest: "start();\n",
    });
  });

  it("leaves a listener on the site's own element", () => {
    const listener = `document.getElementById("settings").addEventListener("click", function () {
  window.cookieconsent.initialise({});
});`;
    expect(plan(`${listener}\n`, "osano")).toEqual({
      kind: "manual",
      manual: [["osano", "mixed", listener]],
    });
  });

  it("takes consentmanager's functions and the setting only its code reads", () => {
    expect(
      plan(
        `window.gdprAppliesGlobally=false;
window.cmp_id=1;window.cmp_host="delivery.consentmanager.net";
function cmp_getlang(j){var h=window.cmp_setlang||"EN";return h.toUpperCase()}
(function(){var b=document.createElement("script");b.src="https://"+window.cmp_host+"/delivery/cmp.php?id="+window.cmp_id+"&g="+gdprAppliesGlobally;document.body.appendChild(b);window.cmp_rc=function(j){i=document.cookie.indexOf(j);return i};window.__tcfapi=window.__tcfapi||function(){};})();
`,
        "consentmanager",
      ),
    ).toEqual({ kind: "whole" });
  });

  it("keeps the site's setting that its own code reads too", () => {
    expect(
      plan(
        `window.siteLang="de";
window.cmp_host="delivery.consentmanager.net";window.cmp_setlang=siteLang;
document.documentElement.lang=siteLang;
`,
        "consentmanager",
      ),
    ).toMatchObject({
      kind: "parts",
      rest: 'window.siteLang="de";\ndocument.documentElement.lang=siteLang;\n',
    });
  });

  it("takes the import of the banner from its address", () => {
    expect(
      plan(
        "import 'https://cdn.jsdelivr.net/gh/orestbida/cookieconsent@3.2.1/dist/cookieconsent.umd.js';\nCookieConsent.run({});\n",
        "vanilla-cookieconsent",
      ),
    ).toEqual({ kind: "whole" });
  });
});

describe("the site's code in the banner's callbacks and listeners", () => {
  it("leaves a listener that changes the page", () => {
    const listener = `window.addEventListener("UC_UI_INITIALIZED", function () {
  UC_UI.showFirstLayer();
  document.body.classList.add("cmp-ready");
});`;
    expect(plan(`${listener}\n`, "usercentrics")).toEqual({
      kind: "manual",
      manual: [["usercentrics", "mixed", listener]],
    });
  });

  it("takes the same listener when it only logs", () => {
    expect(
      plan(
        `window.addEventListener("UC_UI_INITIALIZED", function () {
  UC_UI.showFirstLayer();
  console.log("ready");
});
`,
        "usercentrics",
      ),
    ).toEqual({ kind: "whole" });
  });

  it("leaves a consent listener that loads another service", () => {
    const listener = `OneTrust.OnConsentChanged(function () {
  var s = document.createElement("script");
  s.src = "https://www.googletagmanager.com/gtag/js?id=G-1";
  document.head.appendChild(s);
});`;
    expect(
      plan(`function OptanonWrapper() {}\n${listener}\n`, "onetrust"),
    ).toEqual({
      kind: "manual",
      manual: [
        ["onetrust", "tool-code", "function OptanonWrapper() {}"],
        ["onetrust", "uses-tool", listener],
      ],
    });
  });

  it("leaves a callback that calls gtag", () => {
    const run = `CookieConsent.run({
  onConsent: function () {
    gtag("consent", "update", { analytics_storage: "granted" });
  },
});`;
    expect(plan(`${run}\n`, "vanilla-cookieconsent")).toEqual({
      kind: "manual",
      manual: [["vanilla-cookieconsent", "mixed", run]],
    });
  });

  it("leaves a function run at once that loads another address, or a timer", () => {
    const iife = `(function () {
  var s = document.createElement("script");
  s.src = "https://www.googletagmanager.com/gtag/js";
  document.head.appendChild(s);
  UC_UI.showFirstLayer();
})();`;
    expect(plan(`${iife}\n`, "usercentrics")).toEqual({
      kind: "manual",
      manual: [["usercentrics", "mixed", iife]],
    });
    const timer = "setTimeout(function () { UC_UI.showSecondLayer(); }, 100);";
    expect(plan(`${timer}\n`, "usercentrics")).toEqual({
      kind: "manual",
      manual: [["usercentrics", "mixed", timer]],
    });
  });
});

describe("a name the cut code declares, used elsewhere on the site", () => {
  const script = "var cc = initCookieConsent();\ncc.run({});\n";
  const separate = (elsewhere: string[]) =>
    separateToolCode(script, [tool("vanilla-cookieconsent")], elsewhere);

  it("leaves the script and names the declaration and every place that uses the name", () => {
    expect(
      separate([
        "openMenu();",
        "cc.showSettings(); return false;",
        "x.cc = 1;",
      ]),
    ).toEqual({
      kind: "manual",
      parts: [
        {
          tool: "vanilla-cookieconsent",
          matched: "cc",
          reason: "used-elsewhere",
          start: 0,
          end: 29,
          usedIn: [{ index: 1, offset: 0 }],
        },
        {
          tool: "vanilla-cookieconsent",
          matched: "cc",
          reason: "tool-code",
          start: 30,
          end: 41,
        },
      ],
    });
  });

  it("names every line of the other code that uses the name, once per line", () => {
    const result = separate([
      "cc.show(); cc.hide();\nopenMenu();\nif (ready) cc.showSettings();",
    ]);
    expect(result.kind === "manual" && result.parts[0]?.usedIn).toEqual([
      { index: 0, offset: 0 },
      { index: 0, offset: 45 },
    ]);
  });

  it("is not held up by code that declares the name for itself, or by a property of that name", () => {
    expect(separate(["var cc = 2; cc++;", "menu.cc = true;"]).kind).toBe(
      "whole",
    );
  });
});

describe("a call into a TCF API", () => {
  it("names the API and where it is called", () => {
    expect(tcfCallsIn("__cmp('showScreen'); return false;")).toEqual([
      { name: "__cmp", offset: 0 },
    ]);
    expect(
      tcfCallsIn('window.__tcfapi("addEventListener", 2, function () {});'),
    ).toEqual([{ name: "__tcfapi", offset: 7 }]);
  });

  it("ignores names that only contain it, and properties", () => {
    expect(tcfCallsIn("my__cmp(); cmp.__tcfapi(); '__uspapi'")).toEqual([]);
  });

  it("names every line that calls it, once per line and API", () => {
    expect(
      tcfCallsIn("__cmp('a'); __cmp('b');\nrun();\n__uspapi(); __cmp('c');"),
    ).toEqual([
      { name: "__cmp", offset: 0 },
      { name: "__uspapi", offset: 31 },
      { name: "__cmp", offset: 43 },
    ]);
  });
});

/** What a plan does with the site's code: `whole` and `parts` cut, `manual` and `none` leave it. */
const keeps = (script: string, ...ids: string[]) =>
  ["manual", "none"].includes(plan(script, ...ids).kind);

describe("the site's assignments in the banner's callbacks and a loader's handlers", () => {
  it("keeps each of them, with the script unchanged", () => {
    const cases: [string, string][] = [
      [
        "CookieConsent.run({ onConsent() { analyticsAllowed = true; } });\nsiteInit();\n",
        "vanilla-cookieconsent",
      ],
      [
        'CookieConsent.run({ onConsent: function () { window.dataLayer = window.dataLayer || []; window.dataLayer.push({ event: "consent" }); } });\nsiteInit();\n',
        "vanilla-cookieconsent",
      ],
      [
        'var OptanonWrapper = function () { window.dataLayer = window.dataLayer || []; window.dataLayer.push({ event: "OneTrustGroupsUpdated" }); };\nsiteInit();\n',
        "onetrust",
      ],
      [
        "function OptanonWrapper() { consentChanged = true; }\nsiteInit();\n",
        "onetrust",
      ],
      [
        'window.addEventListener("UC_UI_INITIALIZED", function () { window.ucReady = true; UC_UI.showFirstLayer(); });\n',
        "usercentrics",
      ],
      [
        '(function () { var s = document.createElement("script"); s.src = "https://consent.cookiebot.com/uc.js"; s.onload = function () { document.body.classList.add("consent-ready"); }; document.head.appendChild(s); })();\nsiteInit();\n',
        "cookiebot",
      ],
      [
        '(function () { var s = document.createElement("script"); s.src = "https://consent.cookiebot.com/uc.js"; s.onload = function () { siteReady = true; }; document.head.appendChild(s); })();\nsiteInit();\n',
        "cookiebot",
      ],
      [
        'CookieConsent.run({ onConsent: function () { var gtag = window.gtag; gtag("consent", "update", {}); } });\nsiteInit();\n',
        "vanilla-cookieconsent",
      ],
      [
        'window.addEventListener("UC_UI_INITIALIZED", function () { consentCount++; UC_UI.showFirstLayer(); });\n',
        "usercentrics",
      ],
    ];
    for (const [script, id] of cases) {
      expect(plan(script, id), script).toMatchObject({ kind: "manual" });
    }
  });
});

describe("a statement led by the banner's name that does the site's work", () => {
  it("is the site's", () => {
    const cases: [string, string][] = [
      ["UC_UI.isInitialized() ? siteStart() : siteWait();\n", "usercentrics"],
      ["var ok = UC_UI.isInitialized() && siteStart();\n", "usercentrics"],
      [
        "window.UC_UI && UC_UI.showSecondLayer() || siteFallback();\n",
        "usercentrics",
      ],
      ["UC_UI.showSecondLayer(), siteInit();\n", "usercentrics"],
      [
        'var s = "https://consent.cookiebot.com/uc.js";\nCookiebot.consent.statistics && gtag("consent", "update", {});\n',
        "cookiebot",
      ],
      [
        '_iub.csConfiguration = { siteId: getSiteId(), lang: "de" };\nsiteInit();\n',
        "iubenda",
      ],
    ];
    for (const [script, id] of cases) {
      expect(plan(script, id), script).toMatchObject({ kind: "manual" });
    }
  });
});

describe("a regular expression after a control statement's head", () => {
  it("is read as one, so the site's code after it is not hidden", () => {
    expect(
      plan(
        "if (UC_UI.isInitialized()) /'/.test(navigator.userAgent); dataLayer.push({event: 'UC_UI'}); siteInit(); //'\n",
        "usercentrics",
      ),
    ).toMatchObject({ kind: "manual" });
  });
});

describe("a template's block tags", () => {
  it("make the script unreadable, so it stays unchanged", () => {
    for (const script of [
      "{{#if consent}}UC_UI.showSecondLayer();{{/if}}\nsiteInit();\n",
      "{{#if consent}}\nUC_UI.showSecondLayer();\n{{else}}\nsiteInit();\n{{/if}}\n",
      "{{^ consent}}UC_UI.showSecondLayer();{{/ consent}}\n",
      "{{> partial}}\nUC_UI.showSecondLayer();\n",
      "{{! a comment }}\nUC_UI.showSecondLayer();\n",
      "{{~#if consent~}}UC_UI.showSecondLayer();{{~/if~}}\n",
      "<%- if consent -%>UC_UI.showSecondLayer();<%- end -%>\nsiteInit();\n",
    ]) {
      const result = separateToolCode(script, [tool("usercentrics")]);
      expect(result.kind, script).toBe("manual");
      expect(
        result.kind === "manual" &&
          result.parts.every((part) => part.reason === "unreadable"),
        script,
      ).toBe(true);
    }
  });
});

describe("a TCF call in the script of the tool that provides it", () => {
  it("keeps the script unchanged and names the call", () => {
    const call = '__tcfapi("addEventListener", 2, fn);';
    expect(
      plan(
        `window.cmp_host="delivery.consentmanager.net"; ${call} siteInit();\n`,
        "consentmanager",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        [
          "consentmanager",
          "tool-code",
          'window.cmp_host="delivery.consentmanager.net";',
        ],
        ["consentmanager", "uses-tool", call],
      ],
    });
  });
});

describe("the banner's address or snippet in a string or regular expression", () => {
  it("counts only as a loader's address or an import", () => {
    expect(
      keeps(
        'window.siteConfig = { gtm: "GTM-1", consentScript: "https://consent.cookiebot.com/uc.js" };\nsiteInit();\n',
        "cookiebot",
      ),
    ).toBe(true);
    expect(
      keeps(
        'var siteName = "x", ui = UC_UI.showSecondLayer;\nsiteInit();\n',
        "usercentrics",
      ),
    ).toBe(true);
    const site = "function f(x) { return /UC_UI./.test(x); }";
    const result = plan(
      `${site}\nUC_UI.showSecondLayer();\nf(1);\n`,
      "usercentrics",
    );
    expect(result.kind).toBe("manual");
    expect(
      plan('console.log("UC_UI.ready");\nsiteInit();\n', "usercentrics").kind,
    ).toBe("manual");
  });
});

describe("a call into a banner from the site's markup", () => {
  it("names the banners whose globals the code uses", () => {
    expect(toolCallsIn("UC_UI.showSecondLayer(); return false;")).toEqual([
      { tool: "usercentrics", name: "UC_UI", offset: 0 },
    ]);
    expect(toolCallsIn("window.Cookiebot.renew()")).toEqual([
      { tool: "cookiebot", name: "Cookiebot", offset: 7 },
    ]);
    expect(toolCallsIn("__cmp('showScreen'); cmp_loadconsole()")).toEqual([
      { tool: "consentmanager", name: "cmp_loadconsole", offset: 21 },
    ]);
  });

  it("ignores the site's own calls, properties and strings", () => {
    expect(
      toolCallsIn("openMenu(); menu.UC_UI = 1; track('Cookiebot')"),
    ).toEqual([]);
  });

  it("names every line of a script file that calls a banner, once per line", () => {
    expect(
      toolCallsIn(
        "Cookiebot.renew(); Cookiebot.show();\nopenMenu();\nif (Cookiebot.consent.marketing) ads();",
      ),
    ).toEqual([
      { tool: "cookiebot", name: "Cookiebot", offset: 0 },
      { tool: "cookiebot", name: "Cookiebot", offset: 53 },
    ]);
  });

  it("is not hidden by TypeScript declarations, which declare no variable", () => {
    const lines = (code: string) =>
      toolCallsIn(code, [tool("cookiebot")]).map(
        ({ offset }) => code.slice(0, offset).split("\n").length,
      );
    for (const declaration of [
      "declare const Cookiebot: any;",
      "declare let Cookiebot: { renew(): void };",
      "declare var Cookiebot: any",
      "declare function Cookiebot(): void;",
      "declare class Cookiebot {\n  static renew(): void;\n}",
      "declare global {\n  interface Window {\n    Cookiebot: { renew(): void };\n  }\n  const Cookiebot: any;\n}",
      "interface Window {\n  Cookiebot: any;\n}",
    ]) {
      const code = `${declaration}\nCookiebot.renew();\n`;
      expect(lines(code), declaration).toEqual([
        declaration.split("\n").length + 1,
      ]);
    }
    // A real declaration still makes the name the code's own.
    expect(
      lines("const Cookiebot = makeMock();\nCookiebot.renew();\n"),
    ).toEqual([]);
  });

  it("finds a global it cannot read as code too", () => {
    expect(
      toolCallsIn("{% if x %}OneTrust.ToggleInfoDisplay(){% endif %}"),
    ).toEqual([{ tool: "onetrust", name: "OneTrust", offset: 10 }]);
  });
});

describe("a call into a banner from a component's markup", () => {
  const lines = (markup: string, ...ids: string[]) =>
    toolCallsIn(markup, ids.map(tool), "markup").map(
      ({ name, offset }) =>
        `${name}:${markup.slice(0, offset).split("\n").length}`,
    );

  it("finds a global followed by a call, a property or an index, in any attribute or expression", () => {
    const markup = [
      '<button @click="Cookiebot.renew()">a</button>',
      '<button v-on:click="window.Cookiebot.show()">b</button>',
      "<a :onclick=\"() => Cookiebot ['renew']()\">c</a>",
      "<button on:click={() => UC_UI.showSecondLayer()}>d</button>",
      "<button onclick={() => UC_UI?.showSecondLayer()}>e</button>",
      '<a href="#" onclick="Cookiebot.renew(); return false;">f</a>',
      "{#if Cookiebot.consent.marketing}<Ads />{/if}",
    ].join("\n");
    expect(lines(markup, "cookiebot", "usercentrics")).toEqual([
      "Cookiebot:1",
      "Cookiebot:2",
      "Cookiebot:3",
      "Cookiebot:6",
      "Cookiebot:7",
      "UC_UI:4",
      "UC_UI:5",
    ]);
  });

  it("does not take a file's path or name for a call", () => {
    expect(
      lines(
        '<link rel="stylesheet" href="/vendor/klaro.css">\n<img src="img/my-klaro.png">',
        "klaro",
      ),
    ).toEqual([]);
  });

  it("does not take a mention in text, a longer name or another object's property for a call", () => {
    expect(
      lines(
        '<p>We used Cookiebot until 2024</p>\n<b @click="menu.Cookiebot()">x</b>\n<i>CookiebotTheme.dark()</i>',
        "cookiebot",
      ),
    ).toEqual([]);
  });

  it("finds a TCF API call the same way", () => {
    const markup = "<a @click=\"__cmp('showScreen')\">Cookie settings</a>";
    expect(tcfCallsIn(markup, "markup")).toEqual([
      { name: "__cmp", offset: 11 },
    ]);
  });
});

describe("a declared name used in a component's markup", () => {
  it("leaves the script that declares it to a person", () => {
    const plan = separateToolCode(
      "var cc = initCookieConsent();\ncc.run({});\n",
      [tool("vanilla-cookieconsent")],
      [
        {
          text: '<button @click="cc.showSettings()">Cookies</button>',
          mode: "words",
        },
      ],
    );
    expect(plan.kind === "manual" && plan.parts[0]).toMatchObject({
      reason: "used-elsewhere",
      usedIn: [{ index: 0, offset: 16 }],
    });
  });
});

/** What of the script a plan leaves: all of it, the rest after the cuts, or nothing. */
function left(script: string, ...ids: string[]): string {
  const result = plan(script, ...ids);
  if (result.kind === "whole") return "";
  if (result.kind === "parts") return result.rest ?? "";
  return script;
}

/** Each of the site's pieces of code is still there after the plan. */
const keepsAll = (script: string, ids: string[], site: string[]) =>
  site.filter((piece) => !left(script, ...ids).includes(piece));

describe("a loader whose address or statements are the site's", () => {
  it("keeps the site's code", () => {
    const cases: [string, string[]][] = [
      [
        'var s = document.createElement("script");\ns.src = "/js/site.js";\ns.setAttribute("data-was", "https://consent.cookiebot.com/uc.js");\ndocument.head.appendChild(s);\nsiteInit();\n',
        ['s.src = "/js/site.js"', "siteInit();"],
      ],
      [
        'var s = document.createElement("script");\ns.src = useCookiebot ? "https://consent.cookiebot.com/uc.js" : "/js/fallback-consent.js";\ndocument.head.appendChild(s);\nsiteInit();\n',
        ["/js/fallback-consent.js"],
      ],
      [
        'var s = document.createElement("script");\ns.src = "https://consent.cookiebot.com/uc.js";\ndocument.head.appendChild(s), siteInit();\n',
        ["siteInit()"],
      ],
      [
        'var s=document.createElement("script");s.src="https://consent.cookiebot.com/uc.js";document.head.appendChild(s),window.dataLayer.push({event:"cmp"});\n',
        ["window.dataLayer.push"],
      ],
      [
        'var s = document.createElement("script");\ns.src = siteCdn + "/app.js";\ns.id = "consent.cookiebot.com";\ndocument.head.appendChild(s);\n',
        ['s.src = siteCdn + "/app.js"'],
      ],
      [
        '(function () { var s = document.createElement("script"); s.src = navigator.webdriver ? "https://consent.cookiebot.com/uc.js" : "/js/fallback-consent.js"; document.head.appendChild(s); })();\n',
        ["/js/fallback-consent.js"],
      ],
    ];
    for (const [script, site] of cases) {
      expect(keepsAll(script, ["cookiebot"], site), script).toEqual([]);
    }
  });
});

describe("what a call into the banner is given", () => {
  it("is the banner's when it only reads", () => {
    const script =
      'CookieConsent.run({ root: document.querySelector("#cc"), language: { default: navigator.language.slice(0, 2) }, revision: parseInt("2", 10) });\nsiteInit();\n';
    expect(left(script, "vanilla-cookieconsent")).toBe("siteInit();\n");
  });

  it("is the site's when it calls the browser for anything else", () => {
    const cases = [
      'UC_UI.showSecondLayer(fetch("/track"));\nsiteInit();\n',
      "UC_UI.showSecondLayer(setTimeout(console.log, 1));\nsiteInit();\n",
      'UC_UI.showSecondLayer(document.querySelector("#x").remove());\nsiteInit();\n',
    ];
    for (const script of cases) {
      expect(left(script, "usercentrics"), script).toBe(script);
    }
  });
});

describe("a loader written only in a loader's shapes", () => {
  it("is the banner's, with src set in any case", () => {
    const script =
      'var s = document.createElement("script");\ns.setAttribute("SRC", "https://consent.cookiebot.com/uc.js");\ns.async = true;\ns.ID = "Cookiebot";\ns.dataset.cbid = "abc";\ns.setAttribute("data-blockingmode", "auto");\ndocument.getElementsByTagName("head")[0].appendChild(s);\nsiteInit();\n';
    expect(left(script, "cookiebot")).toBe("siteInit();\n");
  });

  it("in a function body, keeps the site's code that uses the element otherwise", () => {
    const start =
      '(function () { var s = document.createElement("script"); s.src = "https://consent.cookiebot.com/uc.js"; ';
    const cases = [
      's["src"] = "/js/site.js"; document.head.appendChild(s);',
      'var t = s; t.src = "/js/site.js"; document.head.appendChild(s);',
    ];
    for (const rest of cases) {
      const script = `${start}${rest} })();\nsiteInit();\n`;
      expect(left(script, "cookiebot"), script).toBe(script);
    }
  });
});

describe("the global object reached by a subscript or an alias in a callback", () => {
  it("keeps the site's state", () => {
    const cases: [string, string][] = [
      [
        'CookieConsent.run({ onConsent: function () { window["ga-disable-UA-1-1"] = false; } });\nsiteInit();\n',
        "ga-disable-UA-1-1",
      ],
      [
        'CookieConsent.run({ onConsent: function () { window["dataLayer"].push({ event: "consent" }); } });\nsiteInit();\n',
        '"dataLayer"',
      ],
      [
        'CookieConsent.run({ onConsent: function () { var w = window; w.dataLayer.push({ event: "consent" }); } });\nsiteInit();\n',
        "w.dataLayer.push",
      ],
      [
        "CookieConsent.run({ onConsent: function () { (function (w) { w.siteConsent = true; })(window); } });\nsiteInit();\n",
        "w.siteConsent = true",
      ],
      [
        "CookieConsent.run({ onConsent() { this.siteFlag = true; } });\nsiteInit();\n",
        "this.siteFlag = true",
      ],
      [
        "CookieConsent.run({ onConsent() { this.visits += 1; } });\nsiteInit();\n",
        "this.visits += 1",
      ],
      [
        "CookieConsent.run({ onConsent() { this.site.visits++; } });\nsiteInit();\n",
        "this.site.visits++",
      ],
      [
        'CookieConsent.run({ onConsent() { --this["visits"]; } });\nsiteInit();\n',
        '--this["visits"]',
      ],
      [
        "CookieConsent.run({ onConsent() { this?.site.flag ??= true; } });\nsiteInit();\n",
        "this?.site.flag ??= true",
      ],
    ];
    for (const [script, site] of cases) {
      expect(
        keepsAll(script, ["vanilla-cookieconsent"], [site]),
        script,
      ).toEqual([]);
    }
  });
});

describe("a template's tag where no value stands", () => {
  it("keeps the statement with the site", () => {
    const cases: [string, string][] = [
      [
        "{{ if .Site.Params.consent }}UC_UI.showSecondLayer();{{ end }}\nsiteInit();\n",
        "{{ if .Site.Params.consent }}",
      ],
      [
        "{{- if .Site.Params.consent -}}UC_UI.showSecondLayer();{{- end -}}\nsiteInit();\n",
        "{{- if .Site.Params.consent -}}",
      ],
      [
        "{{ range .Items }}UC_UI.showSecondLayer();{{ end }}\nsiteInit();\n",
        "{{ range .Items }}",
      ],
      [
        "<%= raw @extra_js %>UC_UI.showSecondLayer();\nsiteInit();\n",
        "<%= raw @extra_js %>",
      ],
      [
        "{{ settings.prefix }}UC_UI.showSecondLayer();\nsiteInit();\n",
        "{{ settings.prefix }}",
      ],
    ];
    for (const [script, site] of cases) {
      expect(keepsAll(script, ["usercentrics"], [site]), script).toEqual([]);
    }
  });
});

describe("a keyword used as a property name", () => {
  it("opens no statement head", () => {
    expect(
      keepsAll(
        "UC_UI.x.for(UC_UI) / 2; siteInit(); z = UC_UI / 4;\nsiteMore();\n",
        ["usercentrics"],
        ["siteInit()", "siteMore()"],
      ),
    ).toEqual([]);
  });
});

describe("a callback written as a method", () => {
  it("that only logs is still the banner's", () => {
    expect(
      plan(
        'CookieConsent.run({ onConsent() { console.log("ok"); } });\nsiteInit();\n',
        "vanilla-cookieconsent",
      ),
    ).toMatchObject({ kind: "parts", rest: "siteInit();\n" });
  });
});

describe("a TCF call through a subscript of the global object", () => {
  it("in the script of the tool that provides it is named", () => {
    const call =
      'window["__tcfapi"]("addEventListener", 2, function (tc) { console.log(tc); });';
    expect(
      plan(
        `window.cmp_host = "delivery.consentmanager.net";\n${call}\n`,
        "consentmanager",
      ),
    ).toEqual({
      kind: "manual",
      manual: [
        [
          "consentmanager",
          "tool-code",
          'window.cmp_host = "delivery.consentmanager.net";',
        ],
        ["consentmanager", "uses-tool", call],
      ],
    });
  });
});
