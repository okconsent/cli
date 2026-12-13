import { describe, expect, it } from "vitest";
import { markdownLinks, markdownWithoutCode, mdxCode } from "./markdown";

describe("a Markdown page's links", () => {
  it("are the destinations of inline links and reference definitions, by their range", () => {
    const page =
      '[a](javascript:Cookiebot.renew()) [b](<#uc-banner-show> "Title") ![i](/x.png)\n\n  [ref]: /privacy?cmpscreen "T"\n[not a link] (x)\n';
    expect(
      markdownLinks(page).map(({ destination, start, end }) => [
        destination,
        page.slice(start, end),
      ]),
    ).toEqual([
      ["javascript:Cookiebot.renew()", "javascript:Cookiebot.renew()"],
      ["#uc-banner-show", "#uc-banner-show"],
      ["/x.png", "/x.png"],
      ["/privacy?cmpscreen", "/privacy?cmpscreen"],
    ]);
  });
});

describe("an MDX page's code", () => {
  it("is its expressions, an attribute's by its name, and its import and export blocks", () => {
    const page =
      'import X from "x";\nexport const a = () => {\n  return 1;\n};\n\n# Title\n\n<b onClick={() => go("}")}>x</b> {count + 1}\n';
    expect(
      mdxCode(page).map(({ start, end, attribute }) => [
        page.slice(start, end),
        attribute?.name,
        attribute && page.slice(attribute.start, attribute.end),
      ]),
    ).toEqual([
      [
        'import X from "x";\nexport const a = () => {\n  return 1;\n};',
        undefined,
        undefined,
      ],
      ['() => go("}")', "onClick", 'onClick={() => go("}")}'],
      ["count + 1", undefined, undefined],
    ]);
  });
});

describe("a Markdown page without its code", () => {
  it("blanks fences, code spans and indented code blocks, keeping offsets and lines", () => {
    const page = [
      "Text with `<a class=x>` inline.",
      "",
      "    <a class=indented>",
      "\t<a class=tabbed>",
      "",
      "```html",
      "<a class=fenced>",
      "```",
      "<a class=kept>",
    ].join("\n");
    const blanked = markdownWithoutCode(page);
    expect(blanked).toHaveLength(page.length);
    expect(blanked.split("\n")).toHaveLength(page.split("\n").length);
    expect(blanked).not.toMatch(/class=x|indented|tabbed|fenced/);
    expect(blanked).toContain("<a class=kept>");
  });

  it("keeps indented lines that continue HTML or a paragraph, and all of them in MDX", () => {
    const page =
      "<div>\n    <a class=inside>\n</div>\nText\n    <a class=lazy>\n";
    expect(markdownWithoutCode(page)).toBe(page);
    const mdx = "Text\n\n    <a class=mdx>\n";
    expect(markdownWithoutCode(mdx, { mdx: true })).toBe(mdx);
  });
});
