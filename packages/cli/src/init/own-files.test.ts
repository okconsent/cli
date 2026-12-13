import { describe, expect, it } from "vitest";
import {
  isOwnerModule,
  localTargets,
  packageMentions,
  referencesIn,
} from "./own-files";

describe("the files of the project an element's address can be", () => {
  it("looks for a root-relative address in the project root, public/ and static/", () => {
    expect(localTargets("index.html", "/js/klaro.min.js")).toEqual([
      "js/klaro.min.js",
      "public/js/klaro.min.js",
      "static/js/klaro.min.js",
    ]);
  });

  it("looks for a relative address next to the template first, without its query and fragment", () => {
    expect(
      localTargets("theme/layout.html", "../assets/vendor/klaro.js?v=1#x"),
    ).toEqual(["assets/vendor/klaro.js"]);
    expect(localTargets("layouts/base.html", "./js/klaro.js")).toEqual([
      "layouts/js/klaro.js",
      "js/klaro.js",
      "public/js/klaro.js",
      "static/js/klaro.js",
    ]);
  });

  it("knows no file for another host, a data address, a template's tag or a path out of the project", () => {
    for (const url of [
      "https://cdn.kiprotect.com/klaro/v0.7/klaro.js",
      "//cdn.kiprotect.com/klaro/v0.7/klaro.js",
      "data:text/javascript,klaro",
      "{{ asset('klaro.js') }}",
      "../../klaro.js",
      "",
    ]) {
      expect(localTargets("theme/layout.html", url), url).toEqual([]);
    }
  });

  it("leaves out what a package manager or a build put there", () => {
    for (const folder of [
      "node_modules",
      "dist",
      "build",
      "out",
      "coverage",
      "cache",
      "tmp",
    ]) {
      expect(localTargets("index.html", `/${folder}/klaro.js`), folder).toEqual(
        [],
      );
    }
    expect(localTargets("index.html", "/vendor/klaro.js")).toEqual([
      "vendor/klaro.js",
      "public/vendor/klaro.js",
      "static/vendor/klaro.js",
    ]);
  });
});

describe("the places that refer to a file by its name", () => {
  it("are every line that names it, outside what this run removes", () => {
    const text =
      '<script src="/js/klaro.min.js"></script>\n<!-- klaro.min.js.map -->\nloads(["klaro.min.js", "klaro.min.js"]);\nklaro.js\n';
    expect(referencesIn(text, "klaro.min.js", [])).toEqual([17, 46, 75]);
    expect(referencesIn(text, "klaro.min.js", [{ start: 0, end: 41 }])).toEqual(
      [46, 75],
    );
    expect(referencesIn(text, "cookieconsent.umd.js", [])).toEqual([]);
  });

  it("include a module specifier without the extension, as a whole path segment in a string", () => {
    const text = [
      'import { showConsent } from "./klaro";',
      "import '../lib/klaro.min';",
      'import x from "@/lib/klaro";',
      'const y = require("klaro");',
      'const z = "myklaro";',
      'loadPage("/klaro/settings");',
      "const klaro = 1;",
    ].join("\n");
    const lines = (name: string) =>
      referencesIn(text, name, []).map(
        (at) => text.slice(0, at).split("\n").length,
      );
    expect(lines("klaro.js")).toEqual([1, 3, 4]);
    expect(lines("klaro.min.js")).toEqual([2]);
  });
});

describe("the places that use a package by its path", () => {
  it("are node_modules paths and strings that start with the package's path", () => {
    const text = [
      '"styles": ["node_modules/vanilla-cookieconsent/dist/cookieconsent.css"]',
      '@use "vanilla-cookieconsent/dist/cookieconsent";',
      "@import '~vanilla-cookieconsent/dist/cookieconsent.css';",
      "vanilla-cookieconsent is the old banner",
      '"my-vanilla-cookieconsent/x"',
      '"node_modules/vanilla-cookieconsent-extra/x"',
    ].join("\n");
    expect(
      packageMentions(text, "vanilla-cookieconsent").map(
        (at) => text.slice(0, at).split("\n").length,
      ),
    ).toEqual([1, 2, 3]);
  });
});

describe("a file named like a banner's own file", () => {
  it("is the site's own module when it imports or exports the site's code", () => {
    for (const text of [
      'import { startAnalytics } from "./analytics";\nstartAnalytics();\n',
      "export const showConsent = () => {};\n",
      "const a = 1;\nexport default a;\n",
      'import "../styles/site.css";\n',
      'import x from "@/lib/x";\n',
      'const { track } = require("./track");\n',
      "module.exports = { show() {} };\n",
      "exports.show = function () {};\n",
    ]) {
      expect(isOwnerModule(text), text).toBe(true);
    }
  });

  it("is a copy of the banner's file otherwise", () => {
    for (const text of [
      "/* Klaro */\n!function(){window.klaro={}}();\n",
      '(function(){var e="import x from \\"./y\\"";})();\n',
      "// export is mentioned in a comment\nwindow.klaro = {};\n",
      // A library's own UMD wrapper: no site code required by a path.
      '!function(e,t){"object"==typeof exports&&"undefined"!=typeof module?module.exports=t():e.klaro=t()}(this,function(){});\n',
      'var x = require("klaro");\n',
    ]) {
      expect(isOwnerModule(text), text).toBe(false);
    }
  });
});
