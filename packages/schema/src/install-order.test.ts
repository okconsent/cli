import { describe, expect, test } from "vitest";
import {
  countsBeforeOurs,
  JAVASCRIPT_TYPES,
  platformFile,
  runsCode,
  type ScriptBefore,
  SHOPIFY_EXIT_INTERSTITIAL,
} from "./install-order";

const JIMSTATIC = "https://assets.jimstatic.com";
const hash = "0123456789abcdef0123";
const src = (url: string): ScriptBefore => ({ src: url });
const attributed = (sourceAttribution: string): ScriptBefore => ({
  dataset: { sourceAttribution },
});
const CKIES = src(`${JIMSTATIC}/ckies.js.${hash}.js`);
const COOKIE_CONTROL = src(`${JIMSTATIC}/cookieControl.js.${hash}.js`);
const WEB = src(`${JIMSTATIC}/web.js.${hash}.js`);
const AT = src(`${JIMSTATIC}/at.js.${hash}.js`);
/** A Jimdo Creator page's inline scripts above Edit Head, as our test site serves them. */
const INLINE = [
  "window.CookieControlSet.setToOff();",
  '     /* <![CDATA[ */     /*!  loadCss [c]2014 @scottjehl, Filament Group, Inc.  Licensed MIT */     window.loadCSS = window.loadCss = function(e,n,t){var r,l=window.document,a=l.createElement("link");if(n)r=n;else{var i=(l.body||l.getElementsByTagName("head")[0]).childNodes;r=i[i.length-1]}var o=l.styleSheets;a.rel="stylesheet",a.href=e,a.media="only x",r.parentNode.insertBefore(a,n?r:r.nextSibling);var d=function(e){for(var n=a.href,t=o.length;t--;)if(o[t].href===n)return e.call(a);setTimeout(function(){d(e)})};return a.onloadcssdefined=d,d(function(){a.media=t||"all"}),a};     window.onloadCSS = function(n,o){n.onload=function(){n.onload=null,o&&o.call(n)},"isApplicationInstalled"in navigator&&"onloadcssdefined"in n&&n.onloadcssdefined(o)}     /* ]]> */ ',
  `\n// <![CDATA[\nonloadCSS(loadCss('${JIMSTATIC}/web.css.${hash}.css') , function() {\n    this.id = 'jimdo_web_css';\n});\n// ]]>\n`,
  " (function(window) { 'use strict'; var regBuff = window.__regModuleBuffer = []; var regModuleBuffer = function() { var args = [].slice.call(arguments); regBuff.push(args); }; if (!window.regModule) { window.regModule = regModuleBuffer; } })(window); ",
].map((text): ScriptBefore => ({ text }));
const JIMDO = [CKIES, COOKIE_CONTROL, ...INLINE, WEB, AT];
// The same markup as a Jimdo page's head; this package imports nothing
// outside itself.
/** Which of the scripts above ours count, on this page. */
const counting = (before: readonly ScriptBefore[], origin?: string | null) =>
  before.filter((script) => countsBeforeOurs(script, before, origin));

describe("countsBeforeOurs on a Jimdo Creator page", () => {
  test("Jimdo's own scripts above Edit Head do not count, each by its name", () => {
    expect(counting(JIMDO)).toEqual([]);
    // A new file hash is the same script.
    const released = JIMDO.map((script) =>
      script.src
        ? src(script.src.replace(hash, "fedcba9876543210fedc"))
        : script,
    );
    expect(counting(released)).toEqual([]);
  });

  // The script of the page's design comes last of Jimdo's, and Edit Head's
  // code after it (our test site with our code, 24 Nov 2026).
  const DESIGN = "https://api.dmp.jimdo-server.com/designs";
  test("the scripts of Jimdo's design server above Edit Head do not count either", () => {
    const design = [
      src(`${DESIGN}/376/versions/1.0/assets/js/stickyNav.js`),
      src(`${DESIGN}/12/versions/2.3.1/assets/js/menu.min.js`),
    ];
    expect(counting([...JIMDO, ...design])).toEqual([]);
  });

  test.each([
    [
      "on a page that is not Jimdo's",
      [],
      `${DESIGN}/376/versions/1.0/assets/js/stickyNav.js`,
    ],
    [
      "of a look-alike host",
      JIMDO,
      `https://api.dmp.jimdo-server.com.evil.test/designs/376/versions/1.0/assets/js/stickyNav.js`,
    ],
    [
      "by another scheme",
      JIMDO,
      `http://api.dmp.jimdo-server.com/designs/376/versions/1.0/assets/js/stickyNav.js`,
    ],
    [
      "with a port",
      JIMDO,
      `https://api.dmp.jimdo-server.com:8443/designs/376/versions/1.0/assets/js/stickyNav.js`,
    ],
    [
      "with a query",
      JIMDO,
      `${DESIGN}/376/versions/1.0/assets/js/stickyNav.js?x=1`,
    ],
    [
      "outside the design's scripts",
      JIMDO,
      `${DESIGN}/376/versions/1.0/assets/stickyNav.js`,
    ],
    [
      "in a folder below them",
      JIMDO,
      `${DESIGN}/376/versions/1.0/assets/js/x/stickyNav.js`,
    ],
    [
      "without a design's number",
      JIMDO,
      `${DESIGN}/x/versions/1.0/assets/js/stickyNav.js`,
    ],
    [
      "of another path on that host",
      JIMDO,
      "https://api.dmp.jimdo-server.com/track.js",
    ],
  ])("a design's script %s still counts", (_what, page, url) => {
    expect(counting([...page, src(url)])).toEqual([src(url)]);
  });

  test.each([
    ["another file of Jimdo's host", `${JIMSTATIC}/other.js.${hash}.js`],
    ["a folder before the name", `${JIMSTATIC}/app/at.js.${hash}.js`],
    ["no hash", `${JIMSTATIC}/at.js`],
    ["a shorter hash", `${JIMSTATIC}/at.js.0123456789abcdef.js`],
    ["more behind it", `${JIMSTATIC}/at.js.${hash}.js/x.js`],
    ["a query", `${JIMSTATIC}/at.js.${hash}.js?x=1`],
    ["another scheme", `http://assets.jimstatic.com/at.js.${hash}.js`],
    ["a port", `https://assets.jimstatic.com:8443/at.js.${hash}.js`],
    ["a subdomain", `https://x.assets.jimstatic.com/at.js.${hash}.js`],
    [
      "a look-alike host",
      `https://assets.jimstatic.com.evil.test/at.js.${hash}.js`,
    ],
    [
      "a dot that is another letter",
      `https://assetsxjimstatic.com/at.js.${hash}.js`,
    ],
    ["the name in a query", `https://evil.test/?${JIMSTATIC}/at.js.${hash}.js`],
    ["another vendor", "https://www.googletagmanager.com/gtm.js?id=GTM-1"],
    ["the owner's", "https://shop.test/tracker.js"],
  ])("%s still counts", (_what, url) => {
    expect(counting([...JIMDO, src(url)])).toEqual([src(url)]);
  });

  test.each([
    ["the owner's", "fbq('init', '1')"],
    ["one of Jimdo's with more behind it", `${INLINE[0]?.text}track();`],
    ["one of Jimdo's with more before it", `track();${INLINE[3]?.text}`],
    [
      "a style address of another host",
      INLINE[2]?.text?.replace(JIMSTATIC, "https://evil.test") ?? "",
    ],
    ["an empty one", ""],
    // As long as one of Jimdo's, and one letter another.
    ...INLINE.map(({ text = "" }, index): [string, string] => [
      `Jimdo's ${index + 1}. with one letter changed`,
      text?.replace(/[a-z](?=[^a-z]*$)/, "~") ?? "",
    ]),
    ...INLINE.map(({ text = "" }, index): [string, string] => [
      `Jimdo's ${index + 1}. with two letters swapped`,
      text?.replace(/([a-z])([A-Z])/, "$2$1") ?? "",
    ]),
    [
      "Jimdo's 3. with a style file without its hash, and a call as long in its place",
      INLINE[2]?.text?.replace(`.${hash}`, "'),track('a.b.c.d.e") ?? "",
    ],
  ])("an inline script that is %s still counts", (_what, text) => {
    expect(counting([...JIMDO, { text }])).toEqual([{ text }]);
  });

  // The page's own settings: other values on every page and site, always one
  // JSON object in the same markup, which holds data and can send nothing.
  const data = (object: string, after = ";") =>
    `\n    //<![CDATA[\n        var jimdoData = ${object}${after}\n    // ]]>\n`;

  test.each([
    ["one value", data('{"pageId":1}')],
    ["none", data("{}")],
    [
      "what a page has: nested, with every kind of value",
      data(
        '{"a":false,"b":"","c":{"d":[1,-2.5e3,null]},"e":"x\\u0022}; fetch(\\"/\\")\\/"}',
      ),
    ],
  ])("the page's settings do not count: %s", (_what, text) => {
    expect(counting([...JIMDO, { text }])).toEqual([]);
  });

  test.each([
    ["a second statement", data('{"a":1}', ";track();")],
    ["a second object", data('{"a":1};var x = {"b":2}')],
    ["an expression that goes on", data('{"a":1}', ",track();")],
    ["a call on it", data('{"a":1}', ".a;")],
    ["no semicolon", data('{"a":1}', "")],
    ["a call inside", data('{"a":track()}')],
    ["a function inside", data('{"a":function(){track()}}')],
    ["a template inside", data('{"a":`track`}')],
    ["a getter", data("{get a(){track()}}")],
    ["another variable", data('{"a":1}').replace("jimdoData", "otherData")],
    ["an assignment to the window", data('{"a":1}').replace("var ", "window.")],
    ["an unquoted key, which is not JSON", data("{a:1}")],
    ["single quotes, which are not JSON", data("{'a':1}")],
    ["a trailing comma, which is not JSON", data('{"a":1,}')],
    ["a list instead of an object", data("[1]")],
    ["a script before its comment line", `track();${data('{"a":1}')}`],
    ["a script behind its comment line", `${data('{"a":1}')}track();`],
    [
      "a script in a comment line's place",
      data('{"a":1}').replace("// ]]>", "track();"),
    ],
    ["no comment lines", 'var jimdoData = {"a":1};'],
    [
      "more behind a comment line",
      data('{"a":1}').replace("<![CDATA[", "<![CDATA[\ntrack();"),
    ],
  ])("the page's settings with %s still count", (_what, text) => {
    expect(counting([...JIMDO, { text }])).toEqual([{ text }]);
  });

  test("the page's settings count on a page that is not Jimdo's", () => {
    const settings = { text: data('{"a":1}') };
    expect(counting([settings])).toEqual([settings]);
    expect(counting([CKIES, settings])).toEqual([CKIES, settings]);
  });

  test("a script with an address is never judged by its text", () => {
    const both = { src: "https://evil.test/a.js", text: INLINE[0]?.text };
    expect(counting([...JIMDO, both])).toEqual([both]);
  });
});

describe("platformFile: a file whose load alone is a platform's own, which no site can move", () => {
  test("Jimdo's named files on a Jimdo page, and nothing else there", () => {
    for (const file of [CKIES, COOKIE_CONTROL, WEB, AT]) {
      expect(platformFile(file, JIMDO)).toBe(true);
    }
    for (const other of [
      ...INLINE,
      src(`${JIMSTATIC}/other.js.${hash}.js`),
      src("https://shop.test/tracker.js"),
      // A design's script only stands before ours; its load is judged as any.
      src(
        "https://api.dmp.jimdo-server.com/designs/376/versions/1.0/assets/js/stickyNav.js",
      ),
    ]) {
      expect(platformFile(other, [...JIMDO, other])).toBe(false);
    }
  });

  test("none of them on any other page", () => {
    expect(platformFile(AT, [AT])).toBe(false);
    expect(platformFile(AT, [CKIES, AT])).toBe(false);
  });

  test("never by Shopify's attribute, which only says what is first", () => {
    const marked = {
      ...attributed(SHOPIFY_EXIT_INTERSTITIAL),
      src: "https://www.googletagmanager.com/gtag/js?id=G-1",
    };
    expect(countsBeforeOurs(marked, [marked])).toBe(false);
    expect(platformFile(marked, [marked])).toBe(false);
    expect(platformFile(marked, [...JIMDO, marked])).toBe(false);
  });
});

describe("countsBeforeOurs on any other page", () => {
  test("Jimdo's names count there: without both of Creator's opening scripts above ours, every one does", () => {
    expect(counting([AT])).toEqual([AT]);
    expect(counting([WEB, AT, ...INLINE])).toEqual([WEB, AT, ...INLINE]);
    expect(counting([CKIES, AT])).toEqual([CKIES, AT]);
    expect(counting([COOKIE_CONTROL, AT])).toEqual([COOKIE_CONTROL, AT]);
    // Nor do both in one other address, or in another order than Creator's.
    const both = src(`https://evil.test/ckies.js/cookieControl.js.${hash}.js`);
    expect(counting([both, AT])).toEqual([both, AT]);
    expect(counting([COOKIE_CONTROL, CKIES])).toEqual([COOKIE_CONTROL, CKIES]);
    // Nor do look-alikes of the opening scripts make it one of Jimdo's.
    const alike = [
      src(`https://evil.test/ckies.js.${hash}.js`),
      src(`https://evil.test/cookieControl.js.${hash}.js`),
      AT,
    ];
    expect(counting(alike)).toEqual(alike);
  });

  test("Shopify's own top script needs nothing else, and changes nothing for Jimdo's names", () => {
    const shopify = attributed(SHOPIFY_EXIT_INTERSTITIAL);
    expect(counting([shopify, AT])).toEqual([AT]);
  });
});

describe("countsBeforeOurs", () => {
  test("Shopify's own exit-interstitial script, which Shopify puts above everything a theme can place, does not count", () => {
    expect(SHOPIFY_EXIT_INTERSTITIAL).toBe("shopify.exit_interstitial");
    expect(counting([attributed("shopify.exit_interstitial")])).toEqual([]);
  });

  test("a data block runs no code and does not count: Nuxt's import map, JSON, speculation rules, a script our markup holds back", () => {
    const data = [
      "importmap",
      "application/json",
      "application/ld+json",
      "speculationrules",
      "text/plain",
      " ImportMap ",
      // Look-alikes of a JavaScript type, which only the whole type is.
      "text/javascript-template",
      "text/x-javascript-template",
      "text/ecmascript-6",
      // Only an exactly empty type is classic; a blank one runs nothing.
      " ",
    ].map((type): ScriptBefore => ({ type, text: "{}" }));
    expect(counting(data)).toEqual([]);
  });

  test("a script the browser runs counts, whatever its type is written as", () => {
    const code = [
      undefined,
      null,
      "",
      "text/javascript",
      "application/javascript",
      "TEXT/JavaScript",
      "application/ecmascript",
      // Legacy JavaScript types without "javascript" or "ecmascript" in them.
      "text/jscript",
      "TEXT/LiveScript",
      "module",
      " Module ",
    ].map((type): ScriptBefore => ({ type, text: "run()" }));
    expect(counting(code)).toEqual(code);
  });

  test("the JavaScript MIME types are exactly the HTML standard's list", () => {
    expect([...JAVASCRIPT_TYPES].sort()).toEqual(
      [
        "application/ecmascript",
        "application/javascript",
        "application/x-ecmascript",
        "application/x-javascript",
        "text/ecmascript",
        "text/javascript",
        "text/javascript1.0",
        "text/javascript1.1",
        "text/javascript1.2",
        "text/javascript1.3",
        "text/javascript1.4",
        "text/javascript1.5",
        "text/jscript",
        "text/livescript",
        "text/x-ecmascript",
        "text/x-javascript",
      ].sort(),
    );
    for (const type of [
      "text/javascript1.0",
      "text/javascript1.5",
      "text/x-javascript",
      "application/x-javascript",
    ]) {
      expect(runsCode({ type }), type).toBe(true);
    }
    for (const type of [
      "application/javascript1.0",
      "application/x-livescript",
      "text/x-jscript",
      "text/javascript1.6",
    ]) {
      expect(runsCode({ type }), type).toBe(false);
    }
  });

  test("any other script before ours counts, also another of Shopify's", () => {
    const others = [
      { dataset: {} },
      {},
      attributed("shopify.loadfeatures"),
      attributed("shopify.exit_interstitial "),
    ];
    expect(counting(others)).toEqual(others);
  });
});

describe("countsBeforeOurs on a Next.js App Router page", () => {
  const SITE = "https://shop.example";
  const chunk = (path: string) => src(`${SITE}${path}`);
  const CHUNKS = [
    chunk("/_next/static/chunks/a.js"),
    chunk("/_next/static/chunks/b.js?dpl=1"),
    chunk("/shop/_next/static/chunks/c.js"),
  ];

  test("Next's own chunks before ours do not count, behind the site's basePath or not", () => {
    expect(counting(CHUNKS, SITE)).toEqual([]);
  });

  test.each([
    "/_next/static/chunks/a.js",
    "/_next/static/chunks/webpack-abc123.js",
    "/_next/static/chunks/main-app-1a2b3c.js",
    "/_next/static/chunks/app/layout-abc123.js",
    "/_next/static/chunks/0od.e4.nsryo4.js",
    "/_next/static/chunks/4b9b41aaa062cbbfeff4add70f256968c51ece5d.4d708494b3aed70c04f0.js",
    "/_next/static/chunks/a.js?dpl=1",
    "/shop/_next/static/chunks/a.js",
    "/shop/_next/static/chunks/app/page-abc.js?dpl=1",
  ])(
    "a real Next.js App Router chunk path before ours does not count: %s",
    (path) => {
      expect(counting([chunk(path)], SITE)).toEqual([]);
    },
  );

  test.each([
    // Not a chunk under Next's static prefix.
    ["/_next/static/analytics.js", "a non-chunk file under the prefix"],
    [
      "/shop/_next/static/vendor/tracker.js",
      "a non-chunk file under a basePath",
    ],
    ["/_next/static/css/app.css", "a stylesheet under the prefix"],
    ["/_next/static/chunks/", "the chunk directory without a file"],
    // Case matters: Next.js writes lowercase paths.
    ["/_NEXT/STATIC/chunks/a.js", "an uppercase prefix"],
    ["/_next/STATIC/chunks/a.js", "an uppercase static segment"],
    ["/_next/static/CHUNKS/a.js", "an uppercase chunks segment"],
    ["/_next/static/chunks/a.JS", "an uppercase extension"],
    // A path in front of the query, with a chunk path inside it.
    ["/tracker.js?x=/_next/static/chunks/a.js", "a chunk path in a query"],
    ["/?/_next/static/chunks/a.js", "Next's root with a chunk path in a query"],
    [
      "/_next/static/?file=tracker.js",
      "a query holding a file under the prefix",
    ],
    [
      "/shop/_next/static/?file=chunks/a.js",
      "a query holding a basePath chunk path",
    ],
    // Another origin, including a different port.
    ["https://shop.example:8443/_next/static/chunks/a.js", "a different port"],
    ["https://cdn.example/_next/static/chunks/a.js", "another origin"],
    [
      "https://shop.example.evil.test/_next/static/chunks/a.js",
      "a look-alike origin",
    ],
  ])("a script at %s still counts", (path) => {
    const url = path.startsWith("https://") ? path : `${SITE}${path}`;
    expect(counting([src(url)], SITE)).toEqual([src(url)]);
  });

  test("a script that is not under chunks/ but has Next's full path in a query counts", () => {
    const url = `${SITE}/tracker.js?file=/_next/static/chunks/a.js`;
    expect(counting([src(url)], SITE)).toEqual([src(url)]);
  });

  test("a third-party script before ours counts, even under Next's path or on another origin", () => {
    const others = [
      src("https://www.googletagmanager.com/gtag/js?id=G-1"),
      src("https://cdn.example/_next/static/chunks/a.js"),
      src("https://shop.example.evil.test/_next/static/chunks/a.js"),
      src("https://cdn.example/site.js"),
    ];
    expect(counting([...CHUNKS, ...others], SITE)).toEqual(others);
  });

  test("a same-origin script that is not a framework chunk counts", () => {
    const others = [
      chunk("/tracker.js"),
      chunk("/assets/app.js"),
      chunk("/_next/staticx/chunks/a.js"),
      chunk("/_next/statics/a.js"),
      chunk("/a/_next/staticx/a.js"),
      chunk("/shop/_next/statics/a.js"),
    ];
    expect(counting([...CHUNKS, ...others], SITE)).toEqual(others);
  });

  test("an inline script before ours still counts, also one with Next's flight payload", () => {
    const inline = [
      { text: "fbq('init', '1')" },
      { text: "(self.__next_f=self.__next_f||[]).push([0])" },
    ];
    expect(counting([...CHUNKS, ...inline], SITE)).toEqual(inline);
  });

  test("a data block before ours still does not count", () => {
    const block: ScriptBefore = { type: "importmap", text: "{}" };
    expect(counting([...CHUNKS, block], SITE)).toEqual([]);
  });

  test("without the page's origin a Next-like chunk still counts", () => {
    const chunks = [chunk("/_next/static/chunks/a.js")];
    expect(counting(chunks)).toEqual(chunks);
    expect(counting(chunks, null)).toEqual(chunks);
  });
});
