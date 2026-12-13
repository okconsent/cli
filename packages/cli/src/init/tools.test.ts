import {
  mkdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  CONSENT_TOOLS,
  consentToolGuideUrl,
} from "@okconsent/schema/consent-tools";
import { afterEach, describe, expect, it } from "vitest";
import type { CliError } from "../runtime";
import {
  cleanupTempDirs,
  copyFixture,
  copyTestSite,
  makeTempDir,
} from "../testing/run";
import { digestOf } from "./own-files";
import { applyEdits } from "./remove";
import {
  describeTools,
  detectConsentTools,
  type PlannedEdit,
  scanProject,
} from "./tools";

afterEach(cleanupTempDirs);

const read = (root: string, path: string) => readFile(join(root, path), "utf8");
const exists = (root: string, path: string) =>
  stat(join(root, path)).then(
    () => true,
    () => false,
  );

async function write(root: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content, "utf8");
  }
}

/** `[kind, file, line]` of every edit, for compact expectations. */
const shape = (tools: Awaited<ReturnType<typeof detectConsentTools>>) =>
  Object.fromEntries(
    tools.map((tool) => [
      tool.id,
      tool.edits.map((edit) => [edit.kind, edit.file, edit.line]),
    ]),
  );

/** Applies every automatic edit found, as `remove-tools` does after an approval. */
async function removeAll(root: string) {
  const found = await scanProject(root);
  return applyEdits(
    root,
    found.flatMap(({ edits }) => edits),
  );
}

describe("detection on the fixtures", () => {
  it("finds vanilla-cookieconsent in its stylesheet, script, set-up, settings button and dependency", async () => {
    const root = await copyFixture("vanilla-cookieconsent");
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["remove-element", "index.html", 6],
        ["switch-control", "index.html", 13],
        ["remove-element", "index.html", 16],
        ["remove-element", "index.html", 17],
        ["remove-dependency", "package.json", 6],
      ],
    });
    const [tool] = tools;
    expect(tool).toMatchObject({
      id: "vanilla-cookieconsent",
      name: "vanilla-cookieconsent",
      files: ["index.html", "package.json"],
      guide:
        "https://okconsent.com/docs/remove-existing-consent-tool/#vanilla-cookieconsent",
    });
    expect(tool?.edits.every((edit) => edit.automatic)).toBe(true);
    expect(tool?.edits[3]).toMatchObject({
      matched: "CookieConsent.run(",
    });
  });

  it("finds Cookiebot on every page that loads it", async () => {
    const root = await copyFixture("cookiebot");
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 6],
        ["remove-element", "privacy.html", 9],
      ],
    });
    expect(tools[0]?.edits[0]?.matched).toBe(
      "https://consent.cookiebot.com/uc.js",
    );
  });

  it("finds Complianz in the page markup and the plugin folder, and leaves other plugins", async () => {
    const root = await copyFixture("complianz");
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      complianz: [
        ["remove-element", "index.html", 6],
        ["remove-element", "index.html", 14],
        ["remove-element", "index.html", 17],
        ["remove-directory", "wp-content/plugins/complianz-gdpr", undefined],
      ],
    });
  });

  it("finds nothing on the test sites, third-party trackers included", async () => {
    for (const name of [
      "static",
      "clean",
      "spa",
      "next",
      "sveltekit",
      "astro",
    ]) {
      const root = await copyTestSite(name);
      expect(await detectConsentTools(root), name).toEqual([]);
    }
  });
});

describe("the removal guide a tool names", () => {
  // The published CLI hands this address to people and agents: it is the
  // tool's section on okconsent.com, whose pages and sections the website's
  // tests check (consentToolGuideUrl), never a path they cannot open.
  it("is the tool's section of the guide on the website, for every tool", () => {
    const described = describeTools(
      CONSENT_TOOLS.map((tool) => ({ tool, edits: [] })),
    );
    expect(described.map((tool) => tool.guide)).toEqual(
      CONSENT_TOOLS.map((tool) => consentToolGuideUrl(tool.id)),
    );
    for (const tool of described) {
      expect(tool.guide).toMatch(
        /^https:\/\/okconsent\.com\/docs\/remove-existing-consent-tool\/#/,
      );
    }
  });
});

describe("the proposed edits remove the tools", () => {
  it("vanilla-cookieconsent: only its own markup, code and dependency go", async () => {
    const root = await copyFixture("vanilla-cookieconsent");
    const removed = await removeAll(root);
    expect(removed).toEqual([
      { path: "index.html", action: "edited" },
      { path: "package.json", action: "edited" },
    ]);
    expect(await detectConsentTools(root)).toEqual([]);

    const page = await read(root, "index.html");
    expect(page).not.toMatch(/jsdelivr|CookieConsent\.run|<link/);
    // Not the tool's: the button, the site's own script, the document around them.
    expect(page).toContain('data-cc="show-preferencesModal"');
    expect(page).toContain('document.title = "Site code that stays";');
    expect(page).toContain("</head>");
    expect(page).not.toMatch(/\n\s*\n\s*\n/);

    expect(await read(root, "package.json")).toBe(
      `${JSON.stringify(
        {
          name: "fixture-vanilla-cookieconsent",
          private: true,
          dependencies: { "left-pad": "1.3.0" },
        },
        null,
        2,
      )}\n`,
    );
  });

  it("Cookiebot: both script elements go, the pages stay valid", async () => {
    const root = await copyFixture("cookiebot");
    expect(await removeAll(root)).toEqual([
      { path: "index.html", action: "edited" },
      { path: "privacy.html", action: "edited" },
    ]);
    expect(await detectConsentTools(root)).toEqual([]);
    expect(await read(root, "index.html")).toBe(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Cookiebot fixture</title>
  </head>
  <body>
    <h1>Cookiebot fixture</h1>
    <a href="privacy.html">Privacy</a>
  </body>
</html>
`);
    expect(await read(root, "privacy.html")).not.toContain("<script");
  });

  it("Complianz: the markup and the plugin folder go, other plugins stay", async () => {
    const root = await copyFixture("complianz");
    expect(await removeAll(root)).toEqual([
      { path: "index.html", action: "edited" },
      { path: "wp-content/plugins/complianz-gdpr", action: "deleted" },
    ]);
    expect(await detectConsentTools(root)).toEqual([]);
    expect(await exists(root, "wp-content/plugins/complianz-gdpr")).toBe(false);
    expect(
      await exists(root, "wp-content/plugins/hello-fixture/hello.php"),
    ).toBe(true);
    expect(await read(root, "index.html")).not.toMatch(/complianz|cmplz/);
  });

  it("an element that shares its line is cut out alone", async () => {
    const root = await makeTempDir();
    await write(root, {
      "page.html":
        '<head><script src="https://consent.cookiebot.com/uc.js"></script><meta name="a" content="b"></head>\n',
    });
    await removeAll(root);
    expect(await read(root, "page.html")).toBe(
      '<head><meta name="a" content="b"></head>\n',
    );
  });

  it("changes nothing when a file changed after the edits were planned", async () => {
    const root = await copyFixture("cookiebot");
    const found = await scanProject(root);
    const before = await read(root, "index.html");
    await writeFile(join(root, "privacy.html"), "<p>changed</p>\n", "utf8");
    await writeFile(
      join(root, "index.html"),
      before.replace("Cookiebot fixture", "Edited meanwhile"),
      "utf8",
    );
    await expect(
      applyEdits(
        root,
        found.flatMap(({ edits }) => edits),
      ),
    ).rejects.toMatchObject({
      code: "file_changed",
    } satisfies Partial<CliError>);
    expect(await read(root, "privacy.html")).toBe("<p>changed</p>\n");
    expect(await read(root, "index.html")).toContain("uc.js");
  });
});

describe("the site's own code in a script with another cookie banner's", () => {
  it("removes OneTrust and Usercentrics and keeps the site's code in their scripts", async () => {
    const root = await copyFixture("owner-code");
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      usercentrics: [
        ["remove-element", "privacy.html", 6],
        ["remove-code", "privacy.html", 15],
      ],
      onetrust: [
        ["remove-element", "index.html", 6],
        ["remove-code", "index.html", 11],
      ],
    });
    expect(tools[1]?.edits[1]).toEqual({
      kind: "remove-code",
      file: "index.html",
      line: 11,
      lines: { start: 11, end: 11 },
      script: { start: 10, end: 16 },
      automatic: true,
      action: expect.any(String),
      matched: "OptanonWrapper",
      excerpt: "function OptanonWrapper() {}",
    });

    expect(await removeAll(root)).toEqual([
      { path: "index.html", action: "edited" },
      { path: "privacy.html", action: "edited" },
    ]);
    expect(await detectConsentTools(root)).toEqual([]);
    expect(await read(root, "index.html")).toBe(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>OneTrust and the site's own code</title>
    <script>
      // The site's own code, in the same script as OneTrust's.
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ event: "site-ready" });
      document.documentElement.dataset.ownerCode = "ran";
    </script>
  </head>
  <body>
    <h1>OneTrust and the site's own code</h1>
    <a href="privacy.html">Privacy settings</a>
  </body>
</html>
`);
    expect(await read(root, "privacy.html")).toBe(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Usercentrics and the site's own code</title>
  </head>
  <body>
    <h1>Privacy settings</h1>
    <script>
      const menu = document.querySelector("h1");
      menu.dataset.ready = "yes";
      document.documentElement.dataset.ownerCode = "ran";
    </script>
  </body>
</html>
`);
  });

  it("leaves a script it cannot separate unchanged and names the script and the lines to change by hand", async () => {
    const root = await makeTempDir();
    const page = `<!doctype html>
<html lang="en">
  <head>
    <title>OneTrust's callback</title>
    <script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>
    <script>
      function OptanonWrapper() {
        if (OnetrustActiveGroups.includes("C0002")) startAnalytics();
      }
      startSlider();
    </script>
  </head>
</html>
`;
    await write(root, { "index.html": page });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      onetrust: [
        ["remove-element", "index.html", 5],
        ["manual", "index.html", 7],
      ],
    });
    expect(tools[0]?.edits[1]).toEqual({
      kind: "manual",
      file: "index.html",
      line: 7,
      lines: { start: 7, end: 9 },
      script: { start: 6, end: 11 },
      automatic: false,
      action: expect.any(String),
      matched: "OptanonWrapper",
      excerpt:
        'function OptanonWrapper() { if (OnetrustActiveGroups.includes("C0002")) startAnalytics(); }',
    });

    await removeAll(root);
    const after = await read(root, "index.html");
    expect(after).not.toContain("otSDKStub");
    expect(after).toContain(page.slice(page.indexOf("    <script>\n")));
  });

  it("still removes a script that holds only the other cookie banner's code", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `<head>
  <script>
    function OptanonWrapper() {}
  </script>
  <script>
    var _iub = _iub || [];
    _iub.csConfiguration = { siteId: 1, cookiePolicyId: 2, lang: "en" };
  </script>
  <title>Only theirs</title>
  <script>
    var cookiebot = document.createElement("script");
    cookiebot.src = "https://consent.cookiebot.com/uc.js";
    document.head.appendChild(cookiebot);
  </script>
</head>
`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      cookiebot: [["remove-element", "index.html", 10]],
      iubenda: [["remove-element", "index.html", 5]],
      onetrust: [["remove-element", "index.html", 2]],
    });
    await removeAll(root);
    expect(await read(root, "index.html")).toBe(
      "<head>\n  <title>Only theirs</title>\n</head>\n",
    );
  });
});

describe("a name the cut code declares, used elsewhere on the site", () => {
  const files = {
    "index.html": `<head>
  <script>
    var cc = initCookieConsent();
    cc.run({});
  </script>
</head>
`,
    "footer.html": `<footer>
  <a href="#" onclick="cc.showSettings(); return false;">Cookie settings</a>
</footer>
`,
    "privacy.php": `<p>Privacy</p>
<script>
  window.addEventListener("load", function () { cc.show(); });
</script>
`,
  };

  it("leaves the script unchanged and names the declaration and every place that uses the name", async () => {
    const root = await makeTempDir();
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "footer.html", 2],
        ["manual", "index.html", 3],
        ["manual", "index.html", 4],
        ["manual", "privacy.php", 3],
      ],
    });
    const [footer, declaring, , privacy] = tools[0]?.edits ?? [];
    expect(footer).toEqual({
      kind: "manual",
      file: "footer.html",
      line: 2,
      lines: { start: 2, end: 2 },
      attribute: "onclick",
      automatic: false,
      action: expect.any(String),
      matched: "cc",
      excerpt: 'onclick="cc.showSettings(); return false;"',
    });
    expect(declaring).toMatchObject({
      kind: "manual",
      file: "index.html",
      lines: { start: 3, end: 3 },
      script: { start: 2, end: 5 },
      matched: "cc",
    });
    expect(privacy).toMatchObject({
      file: "privacy.php",
      lines: { start: 3, end: 3 },
      script: { start: 2, end: 4 },
      matched: "cc",
    });

    await removeAll(root);
    for (const [path, content] of Object.entries(files)) {
      expect(await read(root, path)).toBe(content);
    }
  });

  it("goes ahead where the other code declares the name for itself", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": files["index.html"],
      "other.html": "<script>\n  var cc = 1;\n  cc++;\n</script>\n",
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      "vanilla-cookieconsent": [["remove-element", "index.html", 2]],
    });
  });
});

describe("calls into another cookie banner from the site's markup", () => {
  it("reports each attribute, and changes none", async () => {
    const root = await makeTempDir();
    const files = {
      "footer.html": `<footer>
  <a href="#" onclick="UC_UI.showSecondLayer(); return false;">Cookie settings</a>
  <a href="javascript:Cookiebot.renew()">Change your consent</a>
  <button type="button" onclick='OneTrust.ToggleInfoDisplay()'>Privacy</button>
  <!-- <a onclick="klaro.show()">old</a> -->
  <a onclick="openMenu()">Menu</a>
</footer>
`,
      "theme/header.php": `<?php get_header(); ?>
<a href="#" onClick="window.klaro.show();return false">Cookies</a>
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      cookiebot: [["manual", "footer.html", 3]],
      usercentrics: [["manual", "footer.html", 2]],
      onetrust: [["manual", "footer.html", 4]],
      klaro: [["manual", "theme/header.php", 2]],
    });
    expect(tools[1]?.edits[0]).toEqual({
      kind: "manual",
      file: "footer.html",
      line: 2,
      lines: { start: 2, end: 2 },
      attribute: "onclick",
      automatic: false,
      action: expect.any(String),
      matched: "UC_UI",
      excerpt: 'onclick="UC_UI.showSecondLayer(); return false;"',
    });
    expect(tools[0]?.edits[0]).toMatchObject({
      attribute: "href",
      matched: "Cookiebot",
    });
    expect(tools[3]?.edits[0]).toMatchObject({
      attribute: "onClick",
      matched: "klaro",
    });

    expect(await removeAll(root)).toEqual([]);
    for (const [path, content] of Object.entries(files)) {
      expect(await read(root, path)).toBe(content);
    }
  });

  it("does so for every tool whose globals the markup calls", async () => {
    const root = await makeTempDir();
    const called = CONSENT_TOOLS.filter((tool) => tool.globals.length > 0);
    await write(
      root,
      Object.fromEntries(
        called.map((tool) => {
          const [global = ""] = tool.globals;
          return [`${tool.id}.html`, `<a onclick="${global}()">x</a>\n`];
        }),
      ),
    );
    const tools = await detectConsentTools(root);
    expect(
      tools.map((tool) => [tool.id, tool.edits.map((edit) => edit.attribute)]),
    ).toEqual(called.map((tool) => [tool.id, ["onclick"]]));
  });
});

describe("the site's code in another cookie banner's listeners", () => {
  it("leaves a Usercentrics listener that changes the page, and the file", async () => {
    const root = await makeTempDir();
    const page = `<head>
  <script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>
  <script>
    window.addEventListener("UC_UI_INITIALIZED", function () {
      UC_UI.showFirstLayer();
      document.body.classList.add("cmp-ready");
    });
  </script>
</head>
`;
    await write(root, { "index.html": page });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      usercentrics: [
        ["remove-element", "index.html", 2],
        ["manual", "index.html", 4],
      ],
    });
    expect(tools[0]?.edits[1]).toMatchObject({
      lines: { start: 4, end: 7 },
      script: { start: 3, end: 8 },
      automatic: false,
    });
    await removeAll(root);
    expect(await read(root, "index.html")).toBe(
      page.replace(
        '  <script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>\n',
        "",
      ),
    );
  });

  it("leaves a OneTrust consent listener that loads another service", async () => {
    const root = await makeTempDir();
    const listener = `OneTrust.OnConsentChanged(function () {
      var s = document.createElement("script");
      s.src = "https://www.googletagmanager.com/gtag/js?id=G-1";
      document.head.appendChild(s);
    });`;
    await write(root, {
      "index.html": `<script>\n    function OptanonWrapper() {}\n    ${listener}\n</script>\n`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      onetrust: [
        ["manual", "index.html", 2],
        ["manual", "index.html", 3],
      ],
    });
  });
});

describe("other inline scripts that call a cookie banner being removed", () => {
  it("reports each call with what to use instead, changes none, and ignores look-alike names and banners that stay", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html": `<head>
  <script src="https://consent.cookiebot.com/uc.js"></script>
</head>
`,
      "privacy.html": `<p>Privacy</p>
<script>
  document.querySelector("#renew").addEventListener("click", function () {
    Cookiebot.renew();
  });
</script>
<script>
  var CookiebotTheme = "dark";
  startCookiebotWidget(CookiebotTheme);
  Termly.initialize();
</script>
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 2],
        ["manual", "privacy.html", 4],
      ],
    });
    expect(tools[0]?.edits[1]).toEqual({
      kind: "manual",
      file: "privacy.html",
      line: 4,
      lines: { start: 4, end: 4 },
      script: { start: 2, end: 6 },
      automatic: false,
      action: expect.any(String),
      matched: "Cookiebot",
      excerpt: "Cookiebot.renew();",
    });
    await removeAll(root);
    expect(await read(root, "privacy.html")).toBe(files["privacy.html"]);
  });
});

describe("calls into the TCF API of a cookie banner being removed", () => {
  const cmp =
    '<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>\n';
  const footer = `<footer>
  <a href="#" onclick="__cmp('showScreen'); return false;">Cookie settings</a>
</footer>
<script>
  __tcfapi("addEventListener", 2, function (tcData) { console.log(tcData); });
</script>
`;

  it("reports consentmanager's reopen link and a TCF listener, under consentmanager", async () => {
    const root = await makeTempDir();
    await write(root, { "index.html": cmp, "footer.html": footer });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      consentmanager: [
        ["manual", "footer.html", 2],
        ["manual", "footer.html", 5],
        ["remove-element", "index.html", 1],
      ],
    });
    expect(tools[0]?.edits[0]).toEqual({
      kind: "manual",
      file: "footer.html",
      line: 2,
      lines: { start: 2, end: 2 },
      attribute: "onclick",
      automatic: false,
      action: expect.any(String),
      matched: "__cmp",
      excerpt: "onclick=\"__cmp('showScreen'); return false;\"",
    });
  });

  it("reports a TCF call under the tool that alone provides it, when more than one tool being removed provides a TCF API", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `${cmp}<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>\n`,
      "footer.html": footer,
    });
    const tools = await detectConsentTools(root);
    // `__cmp` is consentmanager's alone; `__tcfapi` both provide.
    expect(shape(tools)).toEqual({
      consentmanager: [
        ["manual", "footer.html", 2],
        ["manual", "footer.html", 5],
        ["remove-element", "index.html", 1],
      ],
      onetrust: [["remove-element", "index.html", 2]],
    });
  });

  it("reports none when no tool being removed provides a TCF API", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://cdn.kiprotect.com/klaro/v0.7/klaro.js"></script>\n',
      "footer.html": footer,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      klaro: [["remove-element", "index.html", 1]],
    });
  });
});

describe("a template with block tags in its inline script", () => {
  it("stays unchanged and names the lines to change by hand", async () => {
    const root = await makeTempDir();
    const page = `<head>
  <script>
    {{#if @site.members_enabled}}UC_UI.showSecondLayer();{{/if}}
    siteInit();
  </script>
</head>
`;
    await write(root, { "default.hbs": page });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      usercentrics: [["manual", "default.hbs", 3]],
    });
    expect(await removeAll(root)).toEqual([]);
    expect(await read(root, "default.hbs")).toBe(page);
  });
});

describe("a Go template's tags in a page", () => {
  it("leave the script unchanged, with the lines to change by hand", async () => {
    const root = await makeTempDir();
    const page = `<head>
  <script>
    {{ if .Site.Params.consent }}UC_UI.showSecondLayer();{{ end }}
    siteInit();
  </script>
</head>
`;
    await write(root, { "layouts/index.html": page });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      usercentrics: [["manual", "layouts/index.html", 3]],
    });
    expect(await removeAll(root)).toEqual([]);
    expect(await read(root, "layouts/index.html")).toBe(page);
  });
});

describe("a mention in a comment", () => {
  it("does not hide a call into a cookie banner being removed", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>\n',
      "footer.html": `<script>
  // Was in OptanonWrapper
  document.querySelector("#settings").onclick = function () { OneTrust.ToggleInfoDisplay(); };
</script>
`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      onetrust: [
        ["manual", "footer.html", 3],
        ["remove-element", "index.html", 1],
      ],
    });
  });
});

describe("what is left to a human", () => {
  it("reports imports and set-up code in components and TypeScript, and edits none of them", async () => {
    const root = await makeTempDir();
    const files = {
      "src/consent.ts": `import CookieConsent from "vanilla-cookieconsent";
import "vanilla-cookieconsent/dist/cookieconsent.css";

CookieConsent.run({});
`,
      "src/App.vue": `<template><div /></template>
<script setup>
initCookieConsent().run({});
</script>
`,
      "package.json": '{"dependencies":{"klaro":"0.7.0"}}\n',
    };
    await write(root, files);

    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "src/App.vue", 3],
        ["manual", "src/consent.ts", 1],
        ["manual", "src/consent.ts", 2],
        ["manual", "src/consent.ts", 4],
      ],
      klaro: [["remove-dependency", "package.json", 1]],
    });

    expect(await removeAll(root)).toEqual([
      { path: "package.json", action: "edited" },
    ]);
    for (const [path, content] of Object.entries(files)) {
      if (path !== "package.json") expect(await read(root, path)).toBe(content);
    }
  });

  it("does not cut an inline script out of a component", async () => {
    const root = await makeTempDir();
    const page = `<script>
  const klaroConfig = {};
  doSomethingElse();
</script>
<div />
`;
    await write(root, { "src/Page.svelte": page });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({ klaro: [["manual", "src/Page.svelte", 2]] });
    await removeAll(root);
    expect(await read(root, "src/Page.svelte")).toBe(page);
  });

  // Consentmo's guide puts a script with this id into the theme for the
  // owner's own code, which runs once the visitor accepts: that code, and any
  // inline script that mentions the id, has to keep running.
  it.each([
    [
      "its listener",
      `<script id="consentmo-customcode-integration">
  document.addEventListener('consentmoSignal', function(event) {
    loadOwnReviewsWidget();
  });
</script>`,
    ],
    [
      "a comment that names the script",
      `<script>
  // consentmo-customcode-integration moved to the footer
  loadOwnReviewsWidget();
</script>`,
    ],
    [
      "another script that looks the script up",
      `<script>
  var custom = document.getElementById("consentmo-customcode-integration");
  if (!custom) loadOwnReviewsWidget();
</script>`,
    ],
  ])(
    "never cuts out the owner's inline script with Consentmo's custom code: %s",
    async (_case, script) => {
      const root = await makeTempDir();
      const theme = `<head>\n${script}\n</head>\n`;
      await write(root, { "layout/theme.liquid": theme });
      const tools = await detectConsentTools(root);
      expect(
        tools.flatMap(({ edits }) => edits).filter((edit) => edit.automatic),
      ).toEqual([]);
      expect(await removeAll(root)).toEqual([]);
      expect(await read(root, "layout/theme.liquid")).toBe(theme);
    },
  );

  it("ignores commented-out tags, other plugins and a plain mention", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<!-- <script src="https://consent.cookiebot.com/uc.js"></script> -->\n<p>We used Cookiebot until 2024.</p>\n',
      "wp-content/plugins/akismet/akismet.php": "<?php\n",
    });
    expect(await detectConsentTools(root)).toEqual([]);
  });

  it("finds a Composer-managed WordPress plugin and the Bedrock plugin folder", async () => {
    const root = await makeTempDir();
    await write(root, {
      "composer.json": `{
\t"require": {
\t\t"wpackagist-plugin/borlabs-cookie": "^3.0",
\t\t"wpackagist-plugin/akismet": "^5.0"
\t}
}
`,
      "web/app/plugins/borlabs-cookie/borlabs-cookie.php": "<?php\n",
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "borlabs-cookie": [
        ["remove-dependency", "composer.json", 3],
        ["remove-directory", "web/app/plugins/borlabs-cookie", undefined],
      ],
    });
    await removeAll(root);
    expect(await read(root, "composer.json")).toBe(`{
\t"require": {
\t\t"wpackagist-plugin/akismet": "^5.0"
\t}
}
`);
    expect(await exists(root, "web/app/plugins/borlabs-cookie")).toBe(false);
  });
});

const VANILLA_CDN =
  '<script src="https://cdn.jsdelivr.net/npm/vanilla-cookieconsent@3/dist/cookieconsent.umd.js"></script>\n';

describe("calls from the site's own script files and components into a tool being removed", () => {
  it("reports every line that calls it, in JavaScript, TypeScript and components, and changes none", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html":
        '<script src="https://consent.cookiebot.com/uc.js"></script>\n',
      "js/menu.js": `document.querySelector("#renew").addEventListener("click", function () {
  Cookiebot.renew();
});
if (Cookiebot.consent.statistics) startStats();
`,
      "src/consent.ts": `export function renew(): void {
  Cookiebot.renew();
}
`,
      "src/Footer.vue": `<template>
  <button @click="renew">Cookies</button>
</template>
<script setup>
function renew() {
  Cookiebot.renew();
}
</script>
`,
      "src/Banner.jsx": `export const Banner = () => (
  <button onClick={() => Cookiebot.renew()}>Cookies</button>
);
`,
      "src/Page.astro": `---
const title = "Cookiebot";
---
<h1>{title}</h1>
<script>
  window.Cookiebot.show();
</script>
`,
      "src/Theme.svelte": `<script>
  let CookiebotTheme = "dark";
</script>
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 1],
        ["manual", "js/menu.js", 2],
        ["manual", "js/menu.js", 4],
        ["manual", "src/Banner.jsx", 2],
        ["manual", "src/consent.ts", 2],
        ["manual", "src/Footer.vue", 6],
        ["manual", "src/Page.astro", 6],
      ],
    });
    expect(tools[0]?.edits[1]).toEqual({
      kind: "manual",
      file: "js/menu.js",
      line: 2,
      lines: { start: 2, end: 2 },
      automatic: false,
      action: expect.any(String),
      matched: "Cookiebot",
      excerpt: "Cookiebot.renew();",
    });
    await removeAll(root);
    for (const [path, content] of Object.entries(files)) {
      if (path !== "index.html") expect(await read(root, path)).toBe(content);
    }
  });

  it("reports every line of a component's markup that calls it, and changes none", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<script src="https://app.usercentrics.eu/browser-ui/latest/loader.js"></script>
<script>var cc = initCookieConsent();</script>
`,
      "src/Footer.vue": `<template>
  <button @click="Cookiebot.renew()">Cookies</button>
  <button v-on:click="window.Cookiebot.show()">Show</button>
  <a href="#" :onclick="() => Cookiebot.renew()">Renew</a>
  <!-- <button @click="Cookiebot.hide()">old</button> -->
  <button @click="cc.showSettings()">Settings</button>
</template>
<script setup>
const hint = "Cookiebot.renew() was the old way";
</script>
<style>
.cookies { color: red; }
</style>
`,
      "src/Banner.svelte": `<script>
  let open = false;
</script>
<button on:click={() => UC_UI.showSecondLayer()}>Cookies</button>
<button onclick={() => Cookiebot.renew()}>Renew</button>
`,
      "src/Footer.astro": `---
const year = 2026;
---
<a href="#" onclick="Cookiebot.renew(); return false;">Cookie settings</a>
<p>We used Cookiebot until {year}.</p>
<script>
  console.log("ready");
</script>
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "index.html", 3],
        ["manual", "src/Footer.vue", 6],
      ],
      cookiebot: [
        ["remove-element", "index.html", 1],
        ["manual", "src/Banner.svelte", 5],
        ["manual", "src/Footer.astro", 4],
        ["manual", "src/Footer.vue", 2],
        ["manual", "src/Footer.vue", 3],
        ["manual", "src/Footer.vue", 4],
      ],
      usercentrics: [
        ["remove-element", "index.html", 2],
        ["manual", "src/Banner.svelte", 4],
      ],
    });
    expect(tools[1]?.edits[3]).toEqual({
      kind: "manual",
      file: "src/Footer.vue",
      line: 2,
      lines: { start: 2, end: 2 },
      automatic: false,
      action: expect.any(String),
      matched: "Cookiebot",
      excerpt: '<button @click="Cookiebot.renew()">Cookies</button>',
    });
    await removeAll(root);
    for (const [path, content] of Object.entries(files)) {
      if (path !== "index.html") expect(await read(root, path)).toBe(content);
    }
  });

  it("reports a framework's attribute in a page that calls it, once, and changes none", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<script>var cc = initCookieConsent();</script>
`,
      "footer.html": `<footer x-data="{ open: false }">
  <button @click="Cookiebot.renew()">Alpine</button>
  <button x-on:click="window.Cookiebot.show()">Alpine, long form</button>
  <div x-init="Cookiebot.consent.marketing && loadAds()"></div>
  <div x-data="{ renew() { Cookiebot.renew() } }"></div>
  <button v-on:click="Cookiebot.renew()">Vue</button>
  <a :onclick="() => Cookiebot.renew()">Vue, bound</a>
  <form hx-post="/x" hx-on::after-request="Cookiebot.renew()"></form>
  <button hx-on:click="cc.showSettings()">htmx</button>
  <a href="#" onclick="Cookiebot.renew(); return false;">handler</a>
  <p title="We used Cookiebot until 2024">text</p>
  <button @click="Termly.displayPreferenceModal()">stays</button>
  <!-- <button @click="Cookiebot.hide()">old</button> -->
</footer>
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "footer.html", 9],
        ["manual", "index.html", 2],
      ],
      cookiebot: [
        ["manual", "footer.html", 2],
        ["manual", "footer.html", 3],
        ["manual", "footer.html", 4],
        ["manual", "footer.html", 5],
        ["manual", "footer.html", 6],
        ["manual", "footer.html", 7],
        ["manual", "footer.html", 8],
        ["manual", "footer.html", 10],
        ["remove-element", "index.html", 1],
      ],
    });
    expect(tools[1]?.edits[1]).toEqual({
      kind: "manual",
      file: "footer.html",
      line: 3,
      lines: { start: 3, end: 3 },
      attribute: "x-on:click",
      automatic: false,
      action: expect.any(String),
      matched: "Cookiebot",
      excerpt: 'x-on:click="window.Cookiebot.show()"',
    });
    expect(tools[1]?.edits[7]?.attribute).toBe("onclick");
    expect(tools[0]?.edits).toMatchObject([
      { attribute: "hx-on:click", matched: "cc" },
      { kind: "manual", file: "index.html", line: 2 },
    ]);
    await removeAll(root);
    expect(await read(root, "footer.html")).toBe(files["footer.html"]);
    expect(await read(root, "index.html")).toBe(
      "<script>var cc = initCookieConsent();</script>\n",
    );
  });

  it("reports a TCF call in a framework's attribute when a tool being removed provides that API", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>\n<a href="#" @click.prevent="__cmp(\'showScreen\')">Cookie settings</a>\n',
    });
    const [cmp] = await detectConsentTools(root);
    expect(cmp?.edits[1]).toMatchObject({
      line: 2,
      attribute: "@click.prevent",
      matched: "__cmp",
    });
  });

  it("keeps the tool's file whose function markup and attributes name without calling it", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html": `${VANILLA_CDN}<script src="/js/cookie-config.js"></script>
<button x-on:click="openCookieSettings">Cookie settings</button>
`,
      "js/cookie-config.js": `CookieConsent.run({});

function openCookieSettings() {
  CookieConsent.showPreferences();
}
`,
      "src/Footer.svelte":
        "<button on:click={openCookieSettings}>Cookies</button>\n",
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["remove-element", "index.html", 1],
        ["manual", "index.html", 3],
        ["manual", "js/cookie-config.js", 1],
        ["manual", "js/cookie-config.js", 3],
        ["manual", "src/Footer.svelte", 1],
      ],
    });
    await removeAll(root);
    expect(await read(root, "js/cookie-config.js")).toBe(
      files["js/cookie-config.js"],
    );
  });

  it("reports the calls of a component that copies the global behind a cast", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://consent.cookiebot.com/uc.js"></script>\n',
      "src/Settings.vue": `<script setup lang="ts">
import { track } from "./track";
const Cookiebot = (window as any).Cookiebot;
function renew() { track("renew"); Cookiebot.renew(); }
</script>
<template><button @click="renew">Cookies</button></template>
`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 1],
        ["manual", "src/Settings.vue", 3],
        ["manual", "src/Settings.vue", 4],
      ],
    });
  });

  it("keeps the tool's file whose function TypeScript calls through an alias of window", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `${VANILLA_CDN}<script src="/js/cookie-config.js"></script>\n`,
      "js/cookie-config.js": `CookieConsent.run({});

function openCookieSettings() {
  CookieConsent.showPreferences();
}
`,
      "src/app.ts": "const w = window as any;\nw.openCookieSettings();\n",
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      "vanilla-cookieconsent": [
        ["remove-element", "index.html", 1],
        ["manual", "js/cookie-config.js", 1],
        ["manual", "js/cookie-config.js", 3],
        ["manual", "src/app.ts", 2],
      ],
    });
  });

  it("reports a call through an alias of the global object in TypeScript", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://consent.cookiebot.com/uc.js"></script>\n',
      "src/consent.ts":
        "const w = window as Window & { Cookiebot: any };\n\nw.Cookiebot.renew();\n",
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 1],
        ["manual", "src/consent.ts", 3],
      ],
    });
  });

  it("reports a call after a TypeScript declaration of the tool's global, and none for the declaration", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://consent.cookiebot.com/uc.js"></script>\n',
      "src/consent.ts": `declare const Cookiebot: { renew(): void };

export function renew(): void {
  Cookiebot.renew();
}
`,
      "src/globals.d.ts": `declare global {
  interface Window {
    Cookiebot: { renew(): void };
  }
}
export {};
`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      cookiebot: [
        ["remove-element", "index.html", 1],
        ["manual", "src/consent.ts", 4],
      ],
    });
  });

  it("reports a TCF call in a script file only when a tool being removed provides that API", async () => {
    const script = `document.querySelector("#cmp").onclick = function () {
  __cmp("showScreen");
};
`;
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>\n',
      "js/cmp.js": script,
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      consentmanager: [
        ["remove-element", "index.html", 1],
        ["manual", "js/cmp.js", 2],
      ],
    });
    const other = await makeTempDir();
    await write(other, {
      "index.html":
        '<script src="https://cdn.kiprotect.com/klaro/v0.7/klaro.js"></script>\n',
      "js/cmp.js": script,
    });
    expect(shape(await detectConsentTools(other))).toEqual({
      klaro: [["remove-element", "index.html", 1]],
    });
  });
});

describe("the tool's code in the site's own JavaScript files", () => {
  it("cuts the tool's statements out of a file and keeps the site's code in it", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `${VANILLA_CDN}<script src="/js/site.js"></script>\n`,
      "js/site.js": `// The site's own script.
document.documentElement.dataset.ownerCode = "ran";

CookieConsent.run({
  categories: { necessary: { readOnly: true } },
});

window.siteReady = true;
`,
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["remove-element", "index.html", 1],
        ["remove-code", "js/site.js", 4],
      ],
    });
    expect(tools[0]?.edits[1]).toEqual({
      kind: "remove-code",
      file: "js/site.js",
      line: 4,
      lines: { start: 4, end: 6 },
      automatic: true,
      action: expect.any(String),
      matched: "CookieConsent.run(",
      excerpt:
        "CookieConsent.run({ categories: { necessary: { readOnly: true } }, });",
    });
    await removeAll(root);
    expect(await read(root, "js/site.js")).toBe(`// The site's own script.
document.documentElement.dataset.ownerCode = "ran";


window.siteReady = true;
`);
    expect(await read(root, "index.html")).toBe(
      '<script src="/js/site.js"></script>\n',
    );
  });

  it("empties a file that is wholly the tool's and leaves it in place for whatever loads it", async () => {
    const root = await makeTempDir();
    const page =
      '<script type="module" src="js/cookieconsent-config.js"></script>\n';
    await write(root, {
      "privacy.html": page,
      "js/cookieconsent-config.js": `import "https://cdn.jsdelivr.net/gh/orestbida/cookieconsent@3.1.0/dist/cookieconsent.umd.js";

CookieConsent.run({
  categories: { necessary: { readOnly: true } },
});
`,
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["remove-code", "js/cookieconsent-config.js", 1],
      ],
    });
    expect(tools[0]?.edits[0]).toMatchObject({
      lines: { start: 1, end: 5 },
      automatic: true,
    });
    expect(tools[0]?.edits[0]).not.toHaveProperty("script");
    expect(await removeAll(root)).toEqual([
      { path: "js/cookieconsent-config.js", action: "edited" },
    ]);
    expect(await read(root, "js/cookieconsent-config.js")).toBe("");
    expect(await read(root, "privacy.html")).toBe(page);
  });

  it("leaves a file unchanged where the site's code uses the tool, and names the lines", async () => {
    const root = await makeTempDir();
    const script = `CookieConsent.run({});

document.getElementById("settings").addEventListener("click", function () {
  document.body.classList.add("settings-open");
  CookieConsent.showPreferences();
});
`;
    await write(root, { "index.html": VANILLA_CDN, "js/consent.js": script });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["remove-element", "index.html", 1],
        ["manual", "js/consent.js", 1],
        ["manual", "js/consent.js", 3],
      ],
    });
    expect(tools[0]?.edits[2]).toMatchObject({
      lines: { start: 3, end: 6 },
    });
    await removeAll(root);
    expect(await read(root, "js/consent.js")).toBe(script);
  });

  it("keeps a page's declaration that a script file uses, and a script file's that a page uses", async () => {
    const page = await makeTempDir();
    const pageFiles = {
      "index.html": `<script>
  var cc = initCookieConsent();
  cc.run({});
</script>
`,
      "js/footer.js": `document.querySelector("#settings").onclick = function () { cc.showSettings(); };
`,
    };
    await write(page, pageFiles);
    const fromPage = await detectConsentTools(page);
    expect(shape(fromPage)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "index.html", 2],
        ["manual", "index.html", 3],
        ["manual", "js/footer.js", 1],
      ],
    });
    await removeAll(page);
    for (const [path, content] of Object.entries(pageFiles)) {
      expect(await read(page, path)).toBe(content);
    }

    const file = await makeTempDir();
    const fileFiles = {
      "js/consent.js": "var cc = initCookieConsent();\ncc.run({});\n",
      "footer.html":
        '<a href="#" onclick="cc.showSettings(); return false;">Cookie settings</a>\n',
    };
    await write(file, fileFiles);
    const fromFile = await detectConsentTools(file);
    expect(shape(fromFile)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "footer.html", 1],
        ["manual", "js/consent.js", 1],
        ["manual", "js/consent.js", 2],
      ],
    });
    await removeAll(file);
    for (const [path, content] of Object.entries(fileFiles)) {
      expect(await read(file, path)).toBe(content);
    }
  });
});

describe("controls wired to a cookie banner being removed", () => {
  /** A family: its files, the edits by `[kind, file, line]`, and the page after the removal. */
  const families: [
    string,
    Record<string, string>,
    Record<string, [string, string, number | undefined][]>,
    [string, string],
  ][] = [
    [
      "vanilla-cookieconsent v3 and v2",
      {
        "index.html": `${VANILLA_CDN}<button type="button" data-cc="show-preferencesModal">Preferences</button>
<button type="button" data-cc="c-settings">Settings</button>
<button type="button" data-cc="accept-all">Accept</button>
`,
      },
      {
        "vanilla-cookieconsent": [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["switch-control", "index.html", 3],
          ["manual", "index.html", 4],
        ],
      },
      [
        "index.html",
        `<button data-okc-open type="button" data-cc="show-preferencesModal">Preferences</button>
<button data-okc-open type="button" data-cc="c-settings">Settings</button>
<button type="button" data-cc="accept-all">Accept</button>
`,
      ],
    ],
    [
      "Borlabs Cookie",
      {
        "wp-content/plugins/borlabs-cookie/borlabs-cookie.php": "<?php\n",
        "wp-content/themes/site/footer.php": `<span class="borlabs-cookie-open-dialog-preferences" data-borlabs-cookie-title="Privacy">Privacy</span>
<?php echo do_shortcode('[borlabs-cookie type="btn-cookie-preference" title="Settings"/]'); ?>
`,
      },
      {
        "borlabs-cookie": [
          ["remove-directory", "wp-content/plugins/borlabs-cookie", undefined],
          ["switch-control", "wp-content/themes/site/footer.php", 1],
          ["manual", "wp-content/themes/site/footer.php", 2],
        ],
      },
      [
        "wp-content/themes/site/footer.php",
        `<span data-okc-open class="borlabs-cookie-open-dialog-preferences" data-borlabs-cookie-title="Privacy">Privacy</span>
<?php echo do_shortcode('[borlabs-cookie type="btn-cookie-preference" title="Settings"/]'); ?>
`,
      ],
    ],
    [
      "CookieYes",
      {
        "index.html": `<script src="https://cdn-cookieyes.com/client_data/1/script.js"></script>
<a href="#" class="cky-banner-element">Cookie settings</a>
<div id="cky-auto-cookie-policy"></div>
`,
        "js/app.js": 'performBannerAction("accept_all");\n',
      },
      {
        cookieyes: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["manual", "index.html", 3],
          ["manual", "js/app.js", 1],
        ],
      },
      [
        "index.html",
        `<a data-okc-open href="#" class="cky-banner-element">Cookie settings</a>
<div id="cky-auto-cookie-policy"></div>
`,
      ],
    ],
    [
      "iubenda",
      {
        "index.html": `<script src="https://cdn.iubenda.com/cs/iubenda_cs.js"></script>
<a href="#" class="iubenda-cs-preferences-link">Preferences</a>
<a href="#" class="iubenda-cs-cookie-policy-lnk">Cookie Policy</a>
`,
      },
      {
        iubenda: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["manual", "index.html", 3],
        ],
      },
      [
        "index.html",
        `<a data-okc-open href="#" class="iubenda-cs-preferences-link">Preferences</a>
<a href="#" class="iubenda-cs-cookie-policy-lnk">Cookie Policy</a>
`,
      ],
    ],
    [
      "OneTrust",
      {
        "index.html": `<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>
<button id="ot-sdk-btn" class="ot-sdk-show-settings">Cookie Settings</button>
`,
      },
      {
        onetrust: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
        ],
      },
      [
        "index.html",
        '<button data-okc-open id="ot-sdk-btn" class="ot-sdk-show-settings">Cookie Settings</button>\n',
      ],
    ],
    [
      "Termly",
      {
        "index.html": `<script src="https://app.termly.io/embed.min.js"></script>
<button class="termly-display-preferences" type="button">Consent Preferences</button>
<a href="#" onclick="displayPreferenceModal()">Preferences</a>
`,
      },
      {
        termly: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["switch-control", "index.html", 3],
        ],
      },
      [
        "index.html",
        `<button data-okc-open class="termly-display-preferences" type="button">Consent Preferences</button>
<a data-okc-open href="#">Preferences</a>
`,
      ],
    ],
    [
      "Complianz",
      {
        "wp-content/plugins/complianz-gdpr/complianz-gpl.php": "<?php\n",
        "wp-content/themes/site/page.php": `<p>Manage your cookie preferences <a class="cmplz-show-banner">by clicking here.</a></p>
<?php echo do_shortcode('[cmplz-manage-consent]'); ?>
`,
      },
      {
        complianz: [
          ["remove-directory", "wp-content/plugins/complianz-gdpr", undefined],
          ["switch-control", "wp-content/themes/site/page.php", 1],
          ["manual", "wp-content/themes/site/page.php", 2],
        ],
      },
      [
        "wp-content/themes/site/page.php",
        `<p>Manage your cookie preferences <a data-okc-open class="cmplz-show-banner">by clicking here.</a></p>
<?php echo do_shortcode('[cmplz-manage-consent]'); ?>
`,
      ],
    ],
    [
      "Pandectes",
      {
        "layout/theme.liquid": `<script src="https://s.pandect.es/scripts/pandectes-core.js"></script>
<a href="#reopenBanner">Cookie Preferences</a>
<div id="pandectes-declaration-container"></div>
`,
      },
      {
        pandectes: [
          ["remove-element", "layout/theme.liquid", 1],
          ["switch-control", "layout/theme.liquid", 2],
          ["manual", "layout/theme.liquid", 3],
        ],
      },
      [
        "layout/theme.liquid",
        `<a data-okc-open href="#reopenBanner">Cookie Preferences</a>
<div id="pandectes-declaration-container"></div>
`,
      ],
    ],
    [
      "consentmanager",
      {
        "index.html": `<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>
<a href="?cmpscreen" class="cmpfooterlink cmpfooterlinkcmp">Privacy settings</a>
<a href="/?cmpscreen">Cookie settings</a>
<a href="?cmpscreenpolicy" class="cmpfooterlink cmpfooterlinkpcp">Privacy policy</a>
<a href="#" onclick="__cmp('showScreenAdvanced')">Preferences</a>
<a href="#" onclick="__cmp('showScreen'); return false;">Welcome</a>
`,
      },
      {
        consentmanager: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["switch-control", "index.html", 3],
          ["manual", "index.html", 4],
          ["switch-control", "index.html", 5],
          ["manual", "index.html", 6],
        ],
      },
      [
        "index.html",
        `<a data-okc-open href="?cmpscreen" class="cmpfooterlink cmpfooterlinkcmp">Privacy settings</a>
<a data-okc-open href="/?cmpscreen">Cookie settings</a>
<a href="?cmpscreenpolicy" class="cmpfooterlink cmpfooterlinkpcp">Privacy policy</a>
<a data-okc-open href="#">Preferences</a>
<a href="#" onclick="__cmp('showScreen'); return false;">Welcome</a>
`,
      ],
    ],
    [
      "Usercentrics v1 anchors and v2 handlers",
      {
        "index.html": `<script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>
<a href="#uc-central-modal-show">Privacy settings</a>
<a href="#uc-accept-all-consents">Accept all</a>
<a href="#" onclick="UC_UI.showSecondLayer();">Privacy Settings</a>
<a href="javascript:UC_UI.showSecondLayer();">Privacy Settings</a>
`,
      },
      {
        usercentrics: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["manual", "index.html", 3],
          ["switch-control", "index.html", 4],
          ["switch-control", "index.html", 5],
        ],
      },
      [
        "index.html",
        `<a data-okc-open href="#uc-central-modal-show">Privacy settings</a>
<a href="#uc-accept-all-consents">Accept all</a>
<a data-okc-open href="#">Privacy Settings</a>
<a data-okc-open href="#">Privacy Settings</a>
`,
      ],
    ],
    [
      "Cookiebot",
      {
        "index.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<a href="javascript: Cookiebot.renew()">Change your consent</a>
<a onclick="window.Cookiebot.show()" href="#">Privacy settings</a>
<a href="javascript: Cookiebot.withdraw()">Revoke your consent</a>
`,
      },
      {
        cookiebot: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
          ["switch-control", "index.html", 3],
          ["manual", "index.html", 4],
        ],
      },
      [
        "index.html",
        `<a data-okc-open href="#">Change your consent</a>
<a data-okc-open href="#">Privacy settings</a>
<a href="javascript: Cookiebot.withdraw()">Revoke your consent</a>
`,
      ],
    ],
    [
      "Klaro",
      {
        "index.html": `<script src="https://cdn.kiprotect.com/klaro/v0.7/klaro.js"></script>
<a class="button is-success" onclick="return klaro.show();">Change consent settings</a>
`,
      },
      {
        klaro: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
        ],
      },
      [
        "index.html",
        '<a data-okc-open class="button is-success">Change consent settings</a>\n',
      ],
    ],
    [
      "Osano",
      {
        "index.html": `<script src="https://cmp.osano.com/x/y/osano.js"></script>
<a href="#" onclick="Osano.cm.showDrawer('osano-cm-dom-info-dialog-open')">Cookie Preferences</a>
`,
      },
      {
        osano: [
          ["remove-element", "index.html", 1],
          ["switch-control", "index.html", 2],
        ],
      },
      ["index.html", '<a data-okc-open href="#">Cookie Preferences</a>\n'],
    ],
    [
      "Consentmo",
      {
        "layout/theme.liquid": `<script src="https://cdn.shopify.com/extensions/1/assets/consentmo_cookie_consent.js"></script>
<button class="btn btn--secondary isense-reopen-widget-button" onclick="showPreferences(this);event.preventDefault();" aria-haspopup="dialog">Change my cookie preferences</button>
`,
      },
      {
        consentmo: [
          ["remove-element", "layout/theme.liquid", 1],
          ["switch-control", "layout/theme.liquid", 2],
        ],
      },
      [
        "layout/theme.liquid",
        '<button data-okc-open class="btn btn--secondary isense-reopen-widget-button" aria-haspopup="dialog">Change my cookie preferences</button>\n',
      ],
    ],
  ];

  it.each(families)(
    "%s: the controls that open its settings open OKConsent's, the others are named",
    async (_family, files, edits, [page, after]) => {
      const root = await makeTempDir();
      await write(root, files);
      const tools = await detectConsentTools(root);
      expect(shape(tools)).toEqual(edits);
      await removeAll(root);
      expect(await read(root, page)).toBe(after);
    },
  );

  it("switches a control and reports the rest", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `<script src="https://cdn-cookieyes.com/client_data/1/script.js"></script>
<a href="#" class="cky-banner-element">Cookie settings</a>
<div id="cky-auto-cookie-policy"></div>
<a href="#" onclick="return klaro.show();">x</a>
`,
      "src/Footer.vue": `<template><a :class="['cky-banner-element']">Cookies</a></template>
`,
      "wp-content/themes/site/footer.php":
        "<?php echo do_shortcode('[cookie_settings]'); ?>\n",
    });
    const [cookieyes] = await detectConsentTools(root);
    expect(cookieyes?.edits).toEqual([
      expect.objectContaining({ kind: "remove-element" }),
      {
        kind: "switch-control",
        file: "index.html",
        line: 2,
        lines: { start: 2, end: 2 },
        attribute: "class",
        automatic: true,
        action: expect.any(String),
        matched: "cky-banner-element",
        excerpt: '<a href="#" class="cky-banner-element">',
      },
      expect.objectContaining({
        file: "index.html",
        line: 3,
        attribute: "id",
        automatic: false,
      }),
      expect.objectContaining({
        file: "src/Footer.vue",
        line: 1,
        attribute: ":class",
        automatic: false,
      }),
      expect.objectContaining({
        file: "wp-content/themes/site/footer.php",
        line: 1,
        automatic: false,
        matched: "[cookie_settings]",
      }),
    ]);
  });

  it("leaves a control a click on which also does something else to a person", async () => {
    const root = await makeTempDir();
    const cookieyes = `<a href="/cookie-policy" class="cky-banner-element">Cookies</a>
<button type="submit" class="btn cky-banner-element">Save</button>
<div class="cky-banner-element"><a href="/imprint">Imprint</a></div>
<span class="cky-banner-element">Cookies <a href="/imprint">Imprint</a></span>
`;
    const cookiebot = `<a href="/privacy" onclick="Cookiebot.renew()">Privacy</a>
`;
    await write(root, {
      "index.html": `<script src="https://cdn-cookieyes.com/client_data/1/script.js"></script>\n${cookieyes}`,
      "privacy.html": `<script src="https://consent.cookiebot.com/uc.js"></script>\n${cookiebot}`,
      "usercentrics.html": `<script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>
<a href="#uc-central-modal-show">Privacy settings</a>
`,
    });
    const found = await detectConsentTools(root);
    const actions = (id: string) =>
      found
        .find((tool) => tool.id === id)
        ?.edits.filter((edit) => edit.kind !== "remove-element")
        .map(({ kind, line, attribute }) => ({ kind, line, attribute }));
    expect(actions("cookieyes")).toEqual([
      { kind: "manual", line: 2, attribute: "class" },
      { kind: "manual", line: 3, attribute: "class" },
      { kind: "manual", line: 4, attribute: "class" },
      { kind: "manual", line: 5, attribute: "class" },
    ]);
    expect(actions("cookiebot")).toEqual([
      { kind: "manual", line: 2, attribute: "onclick" },
    ]);
    expect(actions("usercentrics")).toEqual([
      { kind: "switch-control", line: 2, attribute: "href" },
    ]);
    await removeAll(root);
    expect(await read(root, "index.html")).toBe(cookieyes);
    expect(await read(root, "privacy.html")).toBe(cookiebot);
  });

  it("still names the other calls on the line of a switched control", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>
<a href="#" onclick="__cmp('showScreen')">Privacy settings</a> | <a href="#" onclick="__cmp('setConsent',0); return false">Reject</a>
`,
      "cookiebot.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<a href="#" onclick="Cookiebot.renew()">Change</a> <a href="#" onclick="Cookiebot.withdraw()">Withdraw</a>
`,
    });
    const found = await detectConsentTools(root);
    const kinds = (id: string) =>
      found
        .find((tool) => tool.id === id)
        ?.edits.filter((edit) => edit.kind !== "remove-element")
        .map(({ kind, line, attribute, matched }) => [
          kind,
          line,
          attribute,
          matched,
        ]);
    expect(kinds("consentmanager")).toEqual([
      ["manual", 2, "onclick", "__cmp"],
      ["switch-control", 2, "onclick", "__cmp('showScreen')"],
    ]);
    expect(kinds("cookiebot")).toEqual([
      ["manual", 2, "onclick", "Cookiebot"],
      ["switch-control", 2, "onclick", "Cookiebot.renew()"],
    ]);
  });

  it("names the controls, held-back scripts and calls of Markdown pages, and edits none of them", async () => {
    const root = await makeTempDir();
    const markdown = `# Datenschutz

<a href="#" class="cky-banner-element">Cookie-Einstellungen</a>

<script type="text/plain" data-cookieconsent="statistics" src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>

<a href="#" onclick="Cookiebot.withdraw()">Widerrufen</a>

\`\`\`html
<a href="#" class="cky-banner-element">An example</a>
\`\`\`

Inline \`<a class="cky-banner-element">\` code too.
`;
    const mdx = `import Note from "./note";

<button className="cky-banner-element">Cookies</button>
`;
    await write(root, {
      "index.html": `<script src="https://cdn-cookieyes.com/client_data/1/script.js"></script>
<script src="https://consent.cookiebot.com/uc.js"></script>
`,
      "content/datenschutz.md": markdown,
      "content/cookies.mdx": mdx,
      "content/legacy.markdown":
        '<a href="#" class="cky-banner-element">x</a>\n',
    });
    const found = await detectConsentTools(root);
    const inMarkdown = found.flatMap((tool) =>
      tool.edits
        .filter((edit) => edit.file.startsWith("content/"))
        .map(({ kind, file, line, attribute, automatic }) => ({
          tool: tool.id,
          kind,
          file,
          line,
          attribute,
          automatic,
        })),
    );
    expect(inMarkdown).toEqual([
      {
        tool: "cookiebot",
        kind: "manual",
        file: "content/datenschutz.md",
        line: 5,
        attribute: "data-cookieconsent",
        automatic: false,
      },
      {
        tool: "cookiebot",
        kind: "manual",
        file: "content/datenschutz.md",
        line: 7,
        attribute: "onclick",
        automatic: false,
      },
      {
        tool: "cookieyes",
        kind: "manual",
        file: "content/cookies.mdx",
        line: 3,
        attribute: "className",
        automatic: false,
      },
      {
        tool: "cookieyes",
        kind: "manual",
        file: "content/datenschutz.md",
        line: 3,
        attribute: "class",
        automatic: false,
      },
      expect.objectContaining({
        tool: "cookieyes",
        file: "content/legacy.markdown",
        line: 1,
        automatic: false,
      }),
    ]);
    await removeAll(root);
    expect(await read(root, "content/datenschutz.md")).toBe(markdown);
    expect(await read(root, "content/cookies.mdx")).toBe(mdx);
  });

  it("names Markdown links and MDX expressions wired to a tool being removed", async () => {
    const root = await makeTempDir();
    const markdown = `[Einwilligung ändern](javascript:Cookiebot.renew())

[Privacy settings](#uc-central-modal-show)

[Widerrufen][revoke]

[revoke]: javascript:Cookiebot.withdraw()

\`\`\`md
[Example](javascript:Cookiebot.renew())
\`\`\`

[Home](/) and [Imprint](/imprint)
`;
    const mdx = `<button onClick={() => Cookiebot.renew()}>Cookies</button>

{Cookiebot.consent.marketing ? <Ad /> : null}
`;
    await write(root, {
      "index.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>
`,
      "content/privacy.md": markdown,
      "content/privacy.mdx": mdx,
    });
    const found = await detectConsentTools(root);
    const inContent = found.flatMap((tool) =>
      tool.edits
        .filter((edit) => edit.file.startsWith("content/"))
        .map(({ kind, file, line, automatic, matched }) => ({
          tool: tool.id,
          kind,
          file,
          line,
          automatic,
          matched,
        })),
    );
    expect(inContent).toEqual([
      {
        tool: "cookiebot",
        kind: "manual",
        file: "content/privacy.md",
        line: 1,
        automatic: false,
        matched: "Cookiebot.renew()",
      },
      {
        tool: "cookiebot",
        kind: "manual",
        file: "content/privacy.md",
        line: 7,
        automatic: false,
        matched: "Cookiebot",
      },
      expect.objectContaining({
        tool: "cookiebot",
        file: "content/privacy.mdx",
        line: 1,
        automatic: false,
        matched: "Cookiebot",
      }),
      expect.objectContaining({
        tool: "cookiebot",
        file: "content/privacy.mdx",
        line: 3,
        automatic: false,
        matched: "Cookiebot",
      }),
      {
        tool: "usercentrics",
        kind: "manual",
        file: "content/privacy.md",
        line: 3,
        automatic: false,
        matched: "#uc-central-modal-show",
      },
    ]);
    await removeAll(root);
    expect(await read(root, "content/privacy.md")).toBe(markdown);
    expect(await read(root, "content/privacy.mdx")).toBe(mdx);
  });

  it("keeps a Markdown link that also goes to another page", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `<script src="https://cdn.consentmanager.net/delivery/autoblocking/1.js"></script>
<script src="https://s.pandect.es/scripts/pandectes-core.js"></script>
`,
      "content/hilfe.md": `[Datenschutz](/datenschutz?cmpscreen "Datenschutz")

[ref]: </datenschutz#cmpscreen>

[Shop privacy](https://shop.example/pages/privacy#reopenBanner)

[Einstellungen](/?cmpscreen)
`,
    });
    const found = await detectConsentTools(root);
    const actions = found.flatMap((tool) =>
      tool.edits
        .filter((edit) => edit.file === "content/hilfe.md")
        .map((edit) => [tool.id, edit.line]),
    );
    expect(actions).toEqual([
      ["consentmanager", 1],
      ["consentmanager", 3],
      ["consentmanager", 7],
      ["pandectes", 5],
    ]);
  });

  it("switches nothing for a tool this run does not remove", async () => {
    const root = await makeTempDir();
    const page = '<a href="#" class="cky-banner-element">Cookie settings</a>\n';
    await write(root, { "index.html": page });
    expect(await detectConsentTools(root)).toEqual([]);
    expect(await removeAll(root)).toEqual([]);
    expect(await read(root, "index.html")).toBe(page);
  });
});

describe("scripts and embeds held back by a cookie banner being removed", () => {
  const GTAG = "https://www.googletagmanager.com/gtag/js?id=G-1";
  const VIDEO = "https://www.youtube.com/embed/x";
  const families: [
    string,
    Record<string, string>,
    Record<string, [string, string, number | undefined, string?][]>,
  ][] = [
    [
      "Cookiebot",
      {
        "index.html": `<script src="https://consent.cookiebot.com/uc.js"></script>
<script type="text/plain" data-cookieconsent="statistics" src="${GTAG}"></script>
`,
      },
      {
        cookiebot: [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "data-cookieconsent"],
        ],
      },
    ],
    [
      "Usercentrics",
      {
        "index.html": `<script src="https://web.cmp.usercentrics.eu/ui/loader.js"></script>
<script type="text/plain" data-usercentrics="Facebook Pixel" src="https://connect.facebook.net/en_US/fbevents.js"></script>
<iframe uc-src="${VIDEO}"></iframe>
`,
      },
      {
        usercentrics: [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "data-usercentrics"],
          ["manual", "index.html", 3, "uc-src"],
        ],
      },
    ],
    [
      "vanilla-cookieconsent v3 and v2",
      {
        "index.html": `${VANILLA_CDN}<script type="text/plain" data-category="analytics" data-service="Google Analytics" data-src="${GTAG}"></script>
<script type="text/plain" data-category="analytics">
  gtag("config", "G-1");
</script>
<script type="text/plain" data-cookiecategory="analytics" src="${GTAG}"></script>
<script data-category="analytics" src="/js/site.js"></script>
`,
      },
      {
        "vanilla-cookieconsent": [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "data-category"],
          ["manual", "index.html", 3, "data-category"],
          ["manual", "index.html", 6, "data-cookiecategory"],
        ],
      },
    ],
    [
      "iubenda",
      {
        "index.html": `<script src="https://cdn.iubenda.com/cs/iubenda_cs.js"></script>
<script type="text/plain" class="_iub_cs_activate" data-iub-purposes="4" src="${GTAG}"></script>
`,
      },
      {
        iubenda: [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "class"],
        ],
      },
    ],
    [
      "OneTrust, in a page and a component",
      {
        "index.html": `<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>
<script type="text/plain" class="optanon-category-C0002" src="${GTAG}"></script>
`,
        "src/Video.vue": `<template>
  <iframe data-src="${VIDEO}" class="optanon-category-C0004"></iframe>
</template>
`,
      },
      {
        onetrust: [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "class"],
          ["manual", "src/Video.vue", 2, "class"],
        ],
      },
    ],
    [
      "Klaro",
      {
        "index.html": `<script src="https://cdn.kiprotect.com/klaro/v0.7/klaro.js"></script>
<script type="text/plain" data-type="application/javascript" data-name="matomo" data-src="https://example.test/matomo.js"></script>
<script data-type="application/javascript" async data-name="demo-twitter" data-src="https://platform.twitter.com/widgets.js"></script>
<iframe data-name="youtube" data-src="${VIDEO}"></iframe>
<img data-name="pixel" data-src="https://example.test/pixel.gif" alt="">
<div data-name="demo-twitter"><blockquote>A post</blockquote></div>
<script data-name="matomo" src="/js/site.js"></script>
<script type="text/plain" data-type="application/javascript" data-name="google-analytics">
//...
</script>
<script type="text/plain" data-type="application/javascript" data-name="ga" src="https://example.test/ga.js"></script>
`,
      },
      {
        klaro: [
          ["remove-element", "index.html", 1],
          ["manual", "index.html", 2, "data-name"],
          ["manual", "index.html", 3, "data-name"],
          ["manual", "index.html", 4, "data-name"],
          ["manual", "index.html", 5, "data-name"],
          ["manual", "index.html", 8, "data-name"],
          ["manual", "index.html", 11, "data-name"],
        ],
      },
    ],
  ];

  it.each(families)(
    "%s: each marked element is named, and none is changed",
    async (_family, files, edits) => {
      const root = await makeTempDir();
      await write(root, files);
      const tools = await detectConsentTools(root);
      expect(
        Object.fromEntries(
          tools.map((tool) => [
            tool.id,
            tool.edits.map((edit) =>
              edit.attribute === undefined
                ? [edit.kind, edit.file, edit.line]
                : [edit.kind, edit.file, edit.line, edit.attribute],
            ),
          ]),
        ),
      ).toEqual(edits);
      await removeAll(root);
      for (const [file, content] of Object.entries(files)) {
        if (file !== "index.html") expect(await read(root, file)).toBe(content);
      }
    },
  );

  it("names nothing for a tool this run does not remove, nor in a comment", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": `<script type="text/plain" data-cookieconsent="statistics" src="${GTAG}"></script>
<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>
<!-- <script type="text/plain" class="optanon-category-C0002" src="${GTAG}"></script> -->
`,
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      onetrust: [["remove-element", "index.html", 2]],
    });
  });
});

describe("a dependency that code still imports", () => {
  it("stays, as a manual edit that names the imports, while a JS module with export stays unchanged", async () => {
    const root = await makeTempDir();
    const files = {
      "package.json": '{"dependencies":{"vanilla-cookieconsent":"3.0.0"}}\n',
      "src/consent.js": `import CookieConsent from "vanilla-cookieconsent";

export function start() {
  CookieConsent.run({});
}
`,
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      "vanilla-cookieconsent": [
        ["manual", "package.json", 1],
        ["manual", "src/consent.js", 1],
        ["manual", "src/consent.js", 4],
      ],
    });
    expect(tools[0]?.edits[0]).toMatchObject({
      automatic: false,
    });
    expect(await removeAll(root)).toEqual([]);
    for (const [path, content] of Object.entries(files)) {
      expect(await read(root, path)).toBe(content);
    }
  });

  it.each([
    [
      "a stylesheet's @import url()",
      "src/site.css",
      '@import url("vanilla-cookieconsent/dist/cookieconsent.css");\n',
    ],
    [
      "a Sass @use",
      "src/site.scss",
      '@use "vanilla-cookieconsent/dist/cookieconsent";\n',
    ],
    [
      "a build configuration's path",
      "angular.json",
      '{\n  "styles": ["node_modules/vanilla-cookieconsent/dist/cookieconsent.css"]\n}\n',
    ],
  ])("stays while %s uses it", async (_case, file, content) => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"vanilla-cookieconsent":"3.0.0"}}\n',
      [file]: content,
      "package-lock.json":
        '{"packages":{"node_modules/vanilla-cookieconsent":{"version":"3.0.0"}}}\n',
    });
    const [tool] = await detectConsentTools(root);
    expect(tool?.edits[0]).toMatchObject({
      kind: "manual",
      file: "package.json",
      automatic: false,
    });
  });

  it("goes when only the lockfile names it", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"vanilla-cookieconsent":"3.0.0"}}\n',
      "package-lock.json":
        '{"packages":{"node_modules/vanilla-cookieconsent":{"version":"3.0.0"}}}\n',
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      "vanilla-cookieconsent": [["remove-dependency", "package.json", 1]],
    });
  });

  it("goes when this run removes every import of it", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"vanilla-cookieconsent":"3.0.0"}}\n',
      "src/consent.js":
        'import CookieConsent from "vanilla-cookieconsent";\nCookieConsent.run({});\n',
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      "vanilla-cookieconsent": [
        ["remove-dependency", "package.json", 1],
        ["remove-code", "src/consent.js", 1],
      ],
    });
  });
});

describe("the tool's own files hosted on the site", () => {
  it("deletes a copy that nothing else refers to", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": '<script src="/js/klaro.min.js"></script>\n',
      "js/klaro.min.js": "/* a self-hosted copy of Klaro */\n",
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [
        ["remove-element", "index.html", 1],
        ["remove-file", "js/klaro.min.js", undefined],
      ],
    });
    expect(tools[0]?.edits[1]).toEqual({
      kind: "remove-file",
      file: "js/klaro.min.js",
      automatic: true,
      action: expect.any(String),
      matched: "*/klaro.min.js*",
    });
    expect(await removeAll(root)).toEqual([
      { path: "index.html", action: "edited" },
      { path: "js/klaro.min.js", action: "deleted" },
    ]);
    expect(await exists(root, "js/klaro.min.js")).toBe(false);
  });

  it("finds a copy in vendor/, public/ or static/ from the element that loads it, but not npm's", async () => {
    const root = await makeTempDir();
    await write(root, {
      "theme/layout.html": `<script src="../assets/vendor/klaro/klaro.js"></script>
<script src="/vendor/cookieconsent.umd.js?v=3"></script>
<script src="/node_modules/klaro/dist/klaro.min.js"></script>
`,
      "assets/vendor/klaro/klaro.js": "/* Klaro */\n",
      "static/vendor/cookieconsent.umd.js": "/* vanilla-cookieconsent */\n",
      "node_modules/klaro/dist/klaro.min.js": "/* Klaro from npm */\n",
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      "vanilla-cookieconsent": [
        ["remove-file", "static/vendor/cookieconsent.umd.js", undefined],
        ["remove-element", "theme/layout.html", 2],
      ],
      klaro: [
        ["remove-file", "assets/vendor/klaro/klaro.js", undefined],
        ["remove-element", "theme/layout.html", 1],
        ["remove-element", "theme/layout.html", 3],
      ],
    });
    await removeAll(root);
    expect(await exists(root, "assets/vendor/klaro/klaro.js")).toBe(false);
    expect(await exists(root, "static/vendor/cookieconsent.umd.js")).toBe(
      false,
    );
    expect(await exists(root, "node_modules/klaro/dist/klaro.min.js")).toBe(
      true,
    );
  });

  it("keeps a copy that other files of the site refer to, and reports each place", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html": '<script src="/js/klaro.min.js"></script>\n',
      "js/klaro.min.js": "/* Klaro */\n",
      "angular.json": '{\n  "scripts": [\n    "src/js/klaro.min.js"\n  ]\n}\n',
      "gulpfile.js": 'src(["js/klaro.min.js", "js/site.js"]);\n',
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [
        ["manual", "angular.json", 3],
        ["manual", "gulpfile.js", 1],
        ["remove-element", "index.html", 1],
        ["manual", "js/klaro.min.js", undefined],
      ],
    });
    expect(tools[0]?.edits[3]).toEqual({
      kind: "manual",
      file: "js/klaro.min.js",
      automatic: false,
      action: expect.any(String),
      matched: "*/klaro.min.js*",
    });
    expect(tools[0]?.edits[0]).toEqual({
      kind: "manual",
      file: "angular.json",
      line: 3,
      lines: { start: 3, end: 3 },
      automatic: false,
      action: expect.any(String),
      matched: "klaro.min.js",
      excerpt: '"src/js/klaro.min.js"',
    });
    await removeAll(root);
    expect(await exists(root, "js/klaro.min.js")).toBe(true);
    expect(await read(root, "angular.json")).toBe(files["angular.json"]);
  });

  it("keeps the site's own module named like the tool's file, and never deletes it", async () => {
    const root = await makeTempDir();
    const files = {
      "package.json": '{"dependencies":{"klaro":"0.7.0"}}\n',
      "src/klaro.js": `import { startAnalytics } from "./analytics";

export const showConsent = () => startAnalytics();
`,
      "src/analytics.js": "export const startAnalytics = () => {};\n",
      "src/main.js":
        'import { showConsent } from "./klaro";\n\nshowConsent();\n',
    };
    await write(root, files);
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [
        ["remove-dependency", "package.json", 1],
        ["manual", "src/klaro.js", undefined],
      ],
    });
    await removeAll(root);
    expect(await read(root, "src/klaro.js")).toBe(files["src/klaro.js"]);
    expect(await read(root, "src/main.js")).toBe(files["src/main.js"]);
  });

  it("keeps a module of the site's own in vendor/ and the element that loads it", async () => {
    const root = await makeTempDir();
    const page = '<script type="module" src="/vendor/klaro.js"></script>\n';
    await write(root, {
      "index.html": page,
      "vendor/klaro.js": 'export default { theme: "dark" };\n',
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [
        ["manual", "index.html", 1],
        ["manual", "vendor/klaro.js", undefined],
      ],
    });
    expect(await removeAll(root)).toEqual([]);
    expect(await read(root, "index.html")).toBe(page);
  });

  it("keeps the element that loads the site's module and the module's code unchanged", async () => {
    const root = await makeTempDir();
    const files = {
      "index.html":
        '<head>\n<script type="module" src="/js/klaro.js"></script>\n</head>\n',
      "js/klaro.js": `import { startAnalytics } from "./analytics.js";
var klaroConfig = {};
startAnalytics();
`,
      "js/analytics.js": "export const startAnalytics = () => {};\n",
    };
    await write(root, files);
    expect(shape(await detectConsentTools(root))).toEqual({
      klaro: [
        ["manual", "index.html", 2],
        ["manual", "js/klaro.js", undefined],
        ["manual", "js/klaro.js", 2],
      ],
    });
    expect(await removeAll(root)).toEqual([]);
    for (const [path, content] of Object.entries(files)) {
      expect(await read(root, path)).toBe(content);
    }
  });

  it("does not count the dependency this run removes as a reference to the copy", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": '{"dependencies":{"klaro":"0.7.0"}}\n',
      "index.html": '<script src="/js/klaro.js"></script>\n',
      "js/klaro.js": "/* Klaro */\n",
    });
    expect(shape(await detectConsentTools(root))).toEqual({
      klaro: [
        ["remove-element", "index.html", 1],
        ["remove-file", "js/klaro.js", undefined],
        ["remove-dependency", "package.json", 1],
      ],
    });
  });

  it("keeps a CommonJS module of the site's own named like the tool's file", async () => {
    const root = await makeTempDir();
    const module = `const { track } = require("./track");
module.exports = { show() { track("klaro"); } };
`;
    await write(root, {
      "src/klaro.js": module,
      "src/track.js": "exports.track = function () {};\n",
      "src/app.js": 'require("./klaro").show();\n',
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [["manual", "src/klaro.js", undefined]],
    });
    await removeAll(root);
    expect(await read(root, "src/klaro.js")).toBe(module);
  });

  it("keeps a copy that code imports without the extension, and reports the import", async () => {
    const root = await makeTempDir();
    await write(root, {
      "src/lib/klaro.min.js": "/* Klaro */\n!function(){window.klaro={}}();\n",
      "src/main.ts": 'import "./lib/klaro.min";\n',
    });
    const tools = await detectConsentTools(root);
    expect(shape(tools)).toEqual({
      klaro: [
        ["manual", "src/lib/klaro.min.js", undefined],
        ["manual", "src/main.ts", 1],
      ],
    });
    await removeAll(root);
    expect(await exists(root, "src/lib/klaro.min.js")).toBe(true);
  });

  it("takes no file behind a symbolic link for a copy: outside the project or in node_modules", async () => {
    const outside = await makeTempDir();
    await write(outside, { "klaro.js": "/* Klaro, outside */\n" });
    const root = await makeTempDir();
    await write(root, {
      "index.html":
        '<script src="/lib/klaro.js"></script>\n<script src="/vendor/klaro.min.js"></script>\n',
      "node_modules/klaro/dist/klaro.min.js": "/* Klaro from npm */\n",
    });
    await mkdir(join(root, "public"), { recursive: true });
    await symlink(outside, join(root, "public/lib"));
    await symlink("../node_modules/klaro/dist", join(root, "public/vendor"));
    expect(shape(await detectConsentTools(root))).toEqual({
      klaro: [
        ["remove-element", "index.html", 1],
        ["remove-element", "index.html", 2],
      ],
    });
    await removeAll(root);
    expect(await read(outside, "klaro.js")).toBe("/* Klaro, outside */\n");
    expect(await exists(root, "node_modules/klaro/dist/klaro.min.js")).toBe(
      true,
    );
  });

  it("leaves a plugin folder behind a symbolic link to a person, and the run goes on", async () => {
    const outside = await makeTempDir();
    await write(outside, {
      "plugins/complianz-gdpr/complianz-gpl.php": "<?php\n",
      "borlabs-cookie/borlabs-cookie.php": "<?php\n",
    });
    const linked = await makeTempDir();
    await symlink(outside, join(linked, "wp-content"));
    const inside = await makeTempDir();
    await mkdir(join(inside, "wp-content/plugins"), { recursive: true });
    await symlink(
      join(outside, "borlabs-cookie"),
      join(inside, "wp-content/plugins/borlabs-cookie"),
    );
    const tools = await detectConsentTools(linked);
    expect(tools[0]?.edits).toEqual([
      {
        kind: "manual",
        file: "wp-content/plugins/complianz-gdpr",
        automatic: false,
        action: expect.any(String),
        matched: "complianz-gdpr",
      },
    ]);
    expect(shape(await detectConsentTools(inside))).toEqual({
      "borlabs-cookie": [
        ["manual", "wp-content/plugins/borlabs-cookie", undefined],
      ],
    });
    expect(await removeAll(linked)).toEqual([]);
    expect(await removeAll(inside)).toEqual([]);
    expect(
      await exists(outside, "plugins/complianz-gdpr/complianz-gpl.php"),
    ).toBe(true);
    expect(await exists(outside, "borlabs-cookie/borlabs-cookie.php")).toBe(
      true,
    );
  });

  it("writes and deletes nothing through a symbolic link, whatever the edits say", async () => {
    const outside = await makeTempDir();
    await write(outside, {
      "klaro.js": "/* Klaro */\n",
      "page.html": '<script src="/x/klaro.js"></script>\n',
    });
    const root = await makeTempDir();
    await symlink(outside, join(root, "linked"));
    const remove = (edit: Partial<PlannedEdit>) =>
      applyEdits(root, [
        {
          automatic: true,
          action: "",
          matched: "",
          kind: "manual",
          file: "",
          ...edit,
        } as PlannedEdit,
      ]);
    await expect(
      remove({
        kind: "remove-file",
        file: "linked/klaro.js",
        copy: {
          digest: await digestOf(join(outside, "klaro.js")),
          requires: [],
        },
      }),
    ).rejects.toMatchObject({
      code: "unsafe_path",
    } satisfies Partial<CliError>);
    const page = '<script src="/x/klaro.js"></script>\n';
    await expect(
      remove({
        kind: "remove-element",
        file: "linked/page.html",
        range: { start: 0, end: page.length, text: page },
      }),
    ).rejects.toMatchObject({
      code: "unsafe_path",
    } satisfies Partial<CliError>);
    await expect(
      remove({ kind: "remove-directory", file: "linked" }),
    ).rejects.toMatchObject({
      code: "unsafe_path",
    } satisfies Partial<CliError>);
    expect(await read(outside, "klaro.js")).toBe("/* Klaro */\n");
    expect(await read(outside, "page.html")).toBe(page);
  });

  it("says the copy changed when it vanished after the edits were planned", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": '<script src="/js/klaro.min.js"></script>\n',
      "js/klaro.min.js": "/* Klaro */\n",
    });
    const found = await scanProject(root);
    await rm(join(root, "js/klaro.min.js"));
    await expect(
      applyEdits(
        root,
        found.flatMap(({ edits }) => edits),
      ),
    ).rejects.toMatchObject({
      code: "file_changed",
    } satisfies Partial<CliError>);
    expect(await read(root, "index.html")).toContain("klaro.min.js");
  });

  it("deletes nothing when the copy changed after the edits were planned", async () => {
    const root = await makeTempDir();
    await write(root, {
      "index.html": '<script src="/js/klaro.min.js"></script>\n',
      "js/klaro.min.js": "/* Klaro */\n",
    });
    const found = await scanProject(root);
    await writeFile(join(root, "js/klaro.min.js"), "/* changed */\n", "utf8");
    await expect(
      applyEdits(
        root,
        found.flatMap(({ edits }) => edits),
      ),
    ).rejects.toMatchObject({
      code: "file_changed",
    } satisfies Partial<CliError>);
    expect(await read(root, "js/klaro.min.js")).toBe("/* changed */\n");
    expect(await read(root, "index.html")).toContain("klaro.min.js");
  });
});
