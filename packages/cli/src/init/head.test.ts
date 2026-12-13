import { describe, expect, it } from "vitest";
import { insertInHead, insertInJsxHead, scriptTag } from "./head";

const URL = "https://cdn.test/s/site_1.js";
const tag = scriptTag(URL, "html");

describe("scriptTag", () => {
  it("is synchronous in every style", () => {
    for (const style of ["html", "astro", "jsx"] as const) {
      expect(scriptTag(URL, style)).not.toMatch(/\b(async|defer)\b/);
    }
  });

  it("keeps Astro from bundling the script", () => {
    expect(scriptTag(URL, "astro")).toBe(
      `<script is:inline src="${URL}"></script>`,
    );
  });
});

describe("insertInHead", () => {
  it("puts the script first, indented like the existing children", () => {
    const source = "<html>\n  <head>\n    <meta charset>\n  </head>\n</html>\n";
    expect(insertInHead(source, tag)).toBe(
      `<html>\n  <head>\n    ${tag}\n    <meta charset>\n  </head>\n</html>\n`,
    );
  });

  it("keeps tabs", () => {
    const source = "<head>\n\t<title>x</title>\n</head>";
    expect(insertInHead(source, tag)).toBe(
      `<head>\n\t${tag}\n\t<title>x</title>\n</head>`,
    );
  });

  it("keeps Windows line endings", () => {
    const source = "<head>\r\n  <title>x</title>\r\n</head>";
    expect(insertInHead(source, tag)).toBe(
      `<head>\r\n  ${tag}\r\n  <title>x</title>\r\n</head>`,
    );
  });

  it("handles a head that shares its line", () => {
    expect(insertInHead("<head><title>x</title></head>", tag)).toBe(
      `<head>${tag}<title>x</title></head>`,
    );
  });

  it("matches attributes and upper case, not <header>", () => {
    expect(insertInHead('<HEAD lang="x">\n<b>', tag)).toBe(
      `<HEAD lang="x">\n  ${tag}\n<b>`,
    );
    expect(insertInHead("<header>x</header>", tag)).toBeNull();
  });

  it("ignores a head inside a comment", () => {
    const source = "<!-- <head> old -->\n<head>\n  <title>x</title>\n</head>";
    expect(insertInHead(source, tag)).toBe(
      `<!-- <head> old -->\n<head>\n  ${tag}\n  <title>x</title>\n</head>`,
    );
  });

  it("returns null without a head", () => {
    expect(insertInHead("<body></body>", tag)).toBeNull();
  });
});

describe("insertInJsxHead", () => {
  const jsx = scriptTag(URL, "jsx");

  it("inserts into an existing head", () => {
    const source =
      "<html>\n  <head>\n    <Meta />\n  </head>\n  <body />\n</html>";
    expect(insertInJsxHead(source, jsx)).toBe(
      `<html>\n  <head>\n    ${jsx}\n    <Meta />\n  </head>\n  <body />\n</html>`,
    );
  });

  it("accepts the capitalised Head of a Next.js document", () => {
    const source = "<Html>\n  <Head />\n</Html>";
    expect(insertInJsxHead(source, jsx)).toBeNull();
    expect(insertInJsxHead("<Head>\n  <A />\n</Head>", jsx)).toBe(
      `<Head>\n  ${jsx}\n  <A />\n</Head>`,
    );
  });

  it("adds a head after <html> when there is none", () => {
    const source = '<html lang="en">\n  <body>x</body>\n</html>';
    expect(insertInJsxHead(source, jsx)).toBe(
      `<html lang="en">\n  <head>\n    ${jsx}\n  </head>\n  <body>x</body>\n</html>`,
    );
  });

  it("returns null when it finds neither", () => {
    expect(insertInJsxHead("<div />", jsx)).toBeNull();
  });
});
