import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../testing/run";
import { applyEdits } from "./remove";
import { detectConsentTools, scanProject } from "./tools";

afterEach(cleanupTempDirs);

/**
 * For every snippet the install tool recognises, an inline script that holds
 * it together with the site's own code (`startSlider()`). Either the other
 * cookie banner's code is cut out and the site's code stays (`rest`), or the
 * script stays unchanged and the edits name the lines to change by hand
 * (`manual`, line numbers within the script).
 */
interface Case {
  tool: string;
  script: string;
  rest?: string;
  manual?: [number, number][];
}

const SITE = "startSlider();";

const CASES: Case[] = [
  {
    tool: "vanilla-cookieconsent",
    script: `CookieConsent.run({ categories: { necessary: { enabled: true } } });\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "vanilla-cookieconsent",
    script: `var cc = initCookieConsent();\ncc.run({});\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "cookiebot",
    script: `var cb = document.createElement("script");\ncb.src = "https://consent.cookiebot.com/uc.js";\ndocument.head.appendChild(cb);\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "cookiebot",
    script: `var cb = document.createElement("script");\ncb.src = "https://consent.cookiebot.com/uc.js";\ncb.onload = function () {\n  ${SITE}\n};\ndocument.head.appendChild(cb);`,
    manual: [
      [1, 1],
      [2, 2],
      [3, 5],
      [6, 6],
    ],
  },
  {
    tool: "cookiebot",
    script: `loadScript("https://consent.cookiebot.eu/uc.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "usercentrics",
    script: `UC_UI.showSecondLayer();\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "usercentrics",
    script: `document.querySelector("#settings").addEventListener("click", function () {\n  UC_UI.showSecondLayer();\n});\n${SITE}`,
    manual: [[1, 3]],
  },
  {
    tool: "usercentrics",
    script: `loadScript("https://app.usercentrics.eu/browser-ui/latest/loader.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "consentmanager",
    script: `window.cmp_host = "delivery.consentmanager.net";\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "consentmanager",
    script: `window.cmp_host = "delivery.consentmanager.net";\nif (window.cmp_host) ${SITE}`,
    manual: [
      [1, 1],
      [2, 2],
    ],
  },
  {
    tool: "complianz",
    script: `var complianz = { prefix: "cmplz_" };\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "cookieyes",
    script: `loadScript("https://cdn-cookieyes.com/client_data/0/script.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "iubenda",
    script: `var _iub = _iub || [];\n_iub.csConfiguration = { siteId: 1, cookiePolicyId: 2 };\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "iubenda",
    script: `loadScript("https://cdn.iubenda.com/cs/iubenda_cs.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "onetrust",
    script: `function OptanonWrapper() {}\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "onetrust",
    script: `function OptanonWrapper() {\n  window.dataLayer.push({ event: "OneTrustGroupsUpdated" });\n}\n${SITE}`,
    manual: [[1, 3]],
  },
  {
    tool: "onetrust",
    script: `loadScript("https://cdn.cookielaw.org/scripttemplates/otSDKStub.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "klaro",
    script: `var klaroConfig = { services: [] };\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "klaro",
    script: `klaro.show();\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "klaro",
    script: `const manager = klaro.getManager();\nmanager.saveAndApplyConsents();\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "osano",
    script: `window.cookieconsent.initialise({ palette: {} });\n${SITE}`,
    rest: SITE,
  },
  {
    tool: "osano",
    script: `window.addEventListener("load", function () {\n  window.cookieconsent.initialise({});\n  ${SITE}\n});`,
    manual: [[1, 4]],
  },
  {
    tool: "osano",
    script: `loadScript("https://cmp.osano.com/0/1/osano.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "termly",
    script: `loadScript("https://app.termly.io/embed.min.js");\n${SITE}`,
    manual: [[1, 1]],
  },
  {
    tool: "pandectes",
    script: `var pd = document.createElement("script");\npd.src = "/cdn/shop/t/1/assets/pandectes-rules.js";\ndocument.head.appendChild(pd);\n${SITE}`,
    rest: SITE,
  },
];

/** The page around the script: its first line is line 5 of the file. */
const page = (script: string) =>
  `<!doctype html>\n<html lang="en">\n<body>\n<script>\n${script}\n</script>\n</body>\n</html>\n`;
const FIRST_LINE = 5;

describe("the site's code next to each other cookie banner's snippet", () => {
  for (const { tool, script, rest, manual } of CASES) {
    it(`${tool}: ${script.split("\n")[0]}`, async () => {
      const root = await makeTempDir();
      await writeFile(join(root, "index.html"), page(script), "utf8");
      const [found, ...others] = await detectConsentTools(root);
      expect(others).toEqual([]);
      expect(found?.id).toBe(tool);

      await applyEdits(
        root,
        (await scanProject(root)).flatMap(({ edits }) => edits),
      );
      const after = await readFile(join(root, "index.html"), "utf8");
      if (rest !== undefined) {
        expect(found?.edits.every((edit) => edit.kind === "remove-code")).toBe(
          true,
        );
        expect(after).toBe(page(rest));
      } else {
        expect(
          found?.edits.map((edit) => [
            edit.kind,
            edit.automatic,
            edit.lines,
            edit.script,
          ]),
        ).toEqual(
          (manual ?? []).map(([start, end]) => [
            "manual",
            false,
            { start: start + FIRST_LINE - 1, end: end + FIRST_LINE - 1 },
            {
              start: FIRST_LINE - 1,
              end: FIRST_LINE + script.split("\n").length,
            },
          ]),
        );
        expect(after).toBe(page(script));
      }
    });
  }
});
