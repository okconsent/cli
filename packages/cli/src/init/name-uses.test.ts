import {
  type ConsentToolSignature,
  consentToolById,
} from "@okconsent/schema/consent-tools";
import { describe, expect, it } from "vitest";
import { toolCallsIn, usesOf } from "./name-uses";

const cookiebot = consentToolById("cookiebot") as ConsentToolSignature;

/** The lines on which `code` calls Cookiebot. */
const lines = (code: string, mode?: "code" | "loose" | "markup") =>
  toolCallsIn(code, [cookiebot], mode).map(
    ({ offset }) => code.slice(0, offset).split("\n").length,
  );

describe("a declared name in markup", () => {
  it("counts as a whole word, with nothing after it needed", () => {
    expect(
      usesOf('<b x-on:click="openSettings">', "openSettings", "words"),
    ).toEqual([15]);
    expect(
      usesOf("<b on:click={openSettings}>", "openSettings", "words"),
    ).toEqual([13]);
    expect(
      usesOf(
        '<b @click="openSettingsNow" title="menu.openSettings">',
        "openSettings",
        "words",
      ),
    ).toEqual([]);
  });
});

describe("a call into a banner's global", () => {
  it("counts on the global object behind a cast or parentheses", () => {
    expect(lines("(window as any).Cookiebot.renew();")).toEqual([1]);
    expect(lines("(<any>window).Cookiebot.renew();")).toEqual([1]);
    expect(lines("(window).Cookiebot.renew();")).toEqual([1]);
  });

  it("counts where the code copies the global into a variable of the same name", () => {
    expect(
      lines("var Cookiebot = window.Cookiebot;\nCookiebot.renew();\n"),
    ).toEqual([1, 2]);
  });

  it("counts where the code copies the global behind a cast or by a subscript", () => {
    const cast =
      "const Cookiebot = (window as any).Cookiebot;\nCookiebot.renew();\n";
    expect(lines(cast)).toEqual([1, 2]);
    expect(lines(cast, "loose")).toEqual([1, 2]);
    expect(
      lines('var Cookiebot = window["Cookiebot"];\nCookiebot.renew();\n'),
    ).toEqual([1, 2]);
    expect(
      lines("const Cookiebot = w.Cookiebot;\nCookiebot.renew();\n", "loose"),
    ).toEqual([1, 2]);
  });

  it("counts on window though the code declares the name for itself", () => {
    expect(
      lines("var Cookiebot = makeMock();\nwindow.Cookiebot.renew();\n"),
    ).toEqual([2]);
    expect(lines("var Cookiebot = makeMock();\nCookiebot.renew();\n")).toEqual(
      [],
    );
  });

  it("counts on window in code it cannot read, such as JSX", () => {
    const jsx =
      "export const A = () => (\n  <button onClick={() => window.Cookiebot.renew()}>x</button>\n);\n";
    expect(lines(jsx)).toEqual([2]);
  });

  it("counts as any object's property in TypeScript, JSX and components", () => {
    const code =
      "const w = window as Window & { Cookiebot: any };\nw.Cookiebot.renew();\n";
    expect(lines(code, "loose")).toEqual([2]);
    // In a page's inline script, another object's property is not the global.
    expect(lines("menu.Cookiebot = 1;")).toEqual([]);
  });
});
