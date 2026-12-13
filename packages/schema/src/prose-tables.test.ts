import { describe, expect, it } from "vitest";
import {
  isShortCode,
  isWholeValue,
  shortCodeMarked,
  tablesInRegions,
} from "./prose-tables";

// Code within a sentence split after its `-` („data-“ | „okc-open“);
// set as a box instead, it parted from its brackets and commas.
describe("short code within a sentence", () => {
  it("is code of at most 20 characters in a sentence and 24 in a table's cell, an entity counted as one", () => {
    expect(isShortCode("data-okc-open", "sentence")).toBe(true);
    expect(isShortCode("okconsent.withdraw()", "sentence")).toBe(true); // 20
    expect(isShortCode("okconsent.withdraw(x)", "sentence")).toBe(false); // 21
    expect(isShortCode("&lt;script src&gt;", "sentence")).toBe(true);
    expect(isShortCode("&lt;script src=&quot;a&quot;&gt;", "sentence")).toBe(
      true,
    ); // 16
    // A table's column makes room for it: up to 24.
    expect(isShortCode("okconsent.withdraw(x)", "cell")).toBe(true); // 21
    expect(isShortCode("check-install.mjs --site", "cell")).toBe(true); // 24
    expect(isShortCode("check-install.mjs --sites", "cell")).toBe(false); // 25
  });

  it("is marked to stay on one line, and longer code, a sample and code with markup are left as they are", () => {
    expect(
      shortCodeMarked(
        "<p>Every element with <code>data-okc-open</code> (or <code>okconsent.open()</code>), then <code>check-install.mjs https://&lt;host&gt;/</code>.</p>",
      ),
    ).toBe(
      '<p>Every element with <code class="code-word">data-okc-open</code> (or <code class="code-word">okconsent.open()</code>), then <code>check-install.mjs https://&lt;host&gt;/</code>.</p>',
    );
    for (const html of [
      "<pre><code>data-okc-open</code></pre>",
      '<pre class="x"><code class="language-js">a-b</code></pre>',
      '<p><code class="token">a-b</code> <code><em>a</em>-b</code></p>',
    ])
      expect(shortCodeMarked(html)).toBe(html);
  });

  it("leaves code in a table to the table's own marks", () => {
    expect(
      tablesInRegions(
        "<p><code>a-b</code></p><table><tbody><tr><td><code>dependent-inline-script</code></td></tr></tbody></table>",
        "Docs",
      ),
    ).toBe(
      '<p><code class="code-word">a-b</code></p><div role="region" tabindex="0" aria-label="Docs"><table><tbody><tr><td><code class="code-word">dependent-inline-script</code></td></tr></tbody></table></div>',
    );
  });
});

// Without a header row a table cannot stack: it only gets its region.
const table = "<table>\n<tbody><tr><td>A</td></tr></tbody>\n</table>";

describe("a whole value", () => {
  it("is a table cell's text of at most 40 characters, an entity counted as one; longer is a sentence", () => {
    expect(isWholeValue("Deutschland (Rechenzentrum Nürnberg)")).toBe(true);
    expect(isWholeValue("Auftragsverarbeitungsvertrag mit Hetzner")).toBe(true);
    expect(isWholeValue("Auftragsverarbeitungsvertrag mit Hetzner.")).toBe(
      false,
    );
    expect(isWholeValue(`Let&rsquo;s Encrypt, ${"x".repeat(25)}`)).toBe(true);
    expect(isWholeValue("  ")).toBe(false);
  });
});

describe("tablesInRegions", () => {
  it("puts each table in a focusable region named by the heading above it", () => {
    const html = `<h2 id="annex-2">Annex 2</h2>\n<p>Text.</p>\n${table}\n<h3 id="annex-3">Annex 3</h3>\n${table}`;
    expect(tablesInRegions(html, "AVV")).toBe(
      `<h2 id="annex-2">Annex 2</h2>\n<p>Text.</p>\n<div role="region" tabindex="0" aria-labelledby="annex-2">${table}</div>\n<h3 id="annex-3">Annex 3</h3>\n<div role="region" tabindex="0" aria-labelledby="annex-3">${table}</div>`,
    );
  });

  it("keeps the width a table already carries for its rows to stack, on its region", () => {
    const head =
      "<thead><tr><th>Feature</th><th>A</th><th>B</th></tr></thead><tbody><tr><th>x</th><td>yes</td><td>no</td></tr></tbody></table>";
    expect(
      tablesInRegions(`<table data-stack-below="38">${head}`, "Rest"),
    ).toMatch(
      /^<div role="region" tabindex="0" aria-label="Rest" data-stack-below="38"><table role="table">/,
    );
    // Without one, from its columns that hold text: none here.
    expect(tablesInRegions(`<table>${head}`, "Rest")).toMatch(
      /data-stack-below="30"><table role="table">/,
    );
  });

  it("names a table without a heading above it by the label, escaped", () => {
    expect(tablesInRegions(`<p>Intro.</p>${table}`, 'Terms "A" & <B>')).toBe(
      `<p>Intro.</p><div role="region" tabindex="0" aria-label="Terms &quot;A&quot; &amp; &lt;B&gt;">${table}</div>`,
    );
  });

  // A cell across rows (a vendor without prices) holds its column
  // in the rows under it: their cells keep their own columns' names.
  it("names each stacked cell by its own column where a cell above spans rows", () => {
    const html =
      "<table><thead><tr><th>Sites</th><th>A</th><th>B</th><th>C</th></tr></thead><tbody>" +
      '<tr><th>1</th><td>a1</td><td rowspan="2">b</td><td>c1</td></tr>' +
      "<tr><th>3</th><td>a3</td><td>c3</td></tr>" +
      "<tr><th>5</th><td>a5</td><td>b5</td><td>c5</td></tr></tbody></table>";
    const labels = [
      ...tablesInRegions(html, "Prices").matchAll(
        /<span class="cell-label" aria-hidden="true">([^<]*)<\/span>([^<]*)</g,
      ),
    ].map(([, label, value]) => `${label}:${value}`);
    expect(labels).toEqual([
      "Sites:1",
      "A:a1",
      "B:b",
      "C:c1",
      "Sites:3",
      "A:a3",
      "C:c3",
      "Sites:5",
      "A:a5",
      "B:b5",
      "C:c5",
    ]);
  });

  // 78f817b0: a short code word in a table cell was split.
  it("marks short code in a cell to be kept whole, and lets longer code break at its spaces and separators", () => {
    const cell = (code: string) =>
      `<table><tbody><tr><td>${code}</td></tr></tbody></table>`;
    const region = (code: string) =>
      `<div role="region" tabindex="0" aria-label="Docs">${cell(code)}</div>`;
    // A name, and code of 24 characters with an entity counted as one.
    expect(tablesInRegions(cell("<code>dependent-inline</code>"), "Docs")).toBe(
      region('<code class="code-word">dependent-inline</code>'),
    );
    expect(
      tablesInRegions(
        cell("<code>&lt;link rel=&quot;preconnect&quot;&gt;</code>"),
        "Docs",
      ),
    ).toBe(
      region(
        '<code class="code-word">&lt;link rel=&quot;preconnect&quot;&gt;</code>',
      ),
    );
    // A command: each of its words whole.
    expect(
      tablesInRegions(
        cell("<code>okconsent scan --create-draft --json</code>"),
        "Docs",
      ),
    ).toBe(
      region(
        '<code><span class="code-word">okconsent</span> <span class="code-word">scan</span> <span class="code-word">--create-draft</span> <span class="code-word">--json</span></code>',
      ),
    );
    // An address: it may break after a slash or an underscore, before a dot.
    expect(
      tablesInRegions(
        cell("<code>https://cdn.example.com/s/a_b.js</code>"),
        "Docs",
      ),
    ).toBe(
      region(
        "<code>https:/<wbr>/<wbr>cdn<wbr>.example<wbr>.com/<wbr>s/<wbr>a_<wbr>b<wbr>.js</code>",
      ),
    );
  });

  it("gives each cell its column's name and every part its role, marks its whole values, and stacks where they no longer stand side by side", () => {
    const html = [
      "<table>",
      '<thead><tr><th>Anbieter</th><th align="left"><strong>Daten</strong> &amp; Ort</th><th>Garantie</th></tr></thead>',
      "<tbody>",
      "<tr><td>Hetzner Online GmbH</td><td>Konto und Rechnungen</td><td>EU, Rechenzentrum in Deutschland</td></tr>",
      "<tr><th>Stripe Payments Europe</th><td>Zahlungen und Belege</td></tr>",
      "</tbody>",
      "</table>",
    ].join("");
    // Three columns of whole values, the longest 22, 20 and 32 characters: 37.8rem, within three columns' 38.
    expect(tablesInRegions(html, "AVV")).toBe(
      [
        '<div role="region" tabindex="0" aria-label="AVV" data-stack-below="38">',
        '<table role="table">',
        '<thead role="rowgroup"><tr role="row"><th role="columnheader">Anbieter</th><th role="columnheader" align="left"><strong>Daten</strong> &amp; Ort</th><th role="columnheader">Garantie</th></tr></thead>',
        '<tbody role="rowgroup">',
        '<tr role="row"><td role="cell" data-whole><span class="cell-label" aria-hidden="true">Anbieter</span>Hetzner Online GmbH</td><td role="cell" data-whole><span class="cell-label" aria-hidden="true">Daten &amp; Ort</span>Konto und Rechnungen</td><td role="cell" data-whole><span class="cell-label" aria-hidden="true">Garantie</span>EU, Rechenzentrum in Deutschland</td></tr>',
        '<tr role="row"><th role="rowheader" data-whole><span class="cell-label" aria-hidden="true">Anbieter</span>Stripe Payments Europe</th><td role="cell" data-whole><span class="cell-label" aria-hidden="true">Daten &amp; Ort</span>Zahlungen und Belege</td></tr>',
        "</tbody>",
        "</table>",
        "</div>",
      ].join(""),
    );
  });

  // The API's tables (method, path, credential, purpose)
  // stacked in a docs column of 40rem, which holds them. The docs' tables are
  // as wide as the column (`data-wide`): their columns' number decides alone.
  it("counts only the columns that hold text: a column of short cells needs no width of its own", () => {
    const stackBelow = (rows: string[][]) =>
      tablesInRegions(
        `<table data-wide><thead><tr>${(rows[0] ?? []).map(() => "<th>H</th>").join("")}</tr></thead><tbody>${rows
          .map(
            (row) =>
              `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`,
          )
          .join("")}</tbody></table>`,
        "Docs",
      ).match(/data-stack-below="(\d+)"/)?.[1];
    // Longer than a whole value, so it asks no width of its own.
    const sentence = "A sentence that needs room to wrap in its column";
    const path = "<code>/v1/me/organizations/{organizationId}/owners</code>";
    // Method and credential short, the path and the purpose text: as two.
    expect(
      stackBelow([
        ["<code>GET</code>", path, "key, session", sentence],
        ["<code>DELETE</code>", path, "session", sentence],
      ]),
    ).toBe("30");
    // A cell of 13 characters is text: the column counts.
    expect(
      stackBelow([["<code>GET</code>", path, "key, sessions", sentence]]),
    ).toBe("38");
    expect(stackBelow([[sentence, sentence, sentence, sentence]])).toBe("46");
    // Only short columns: it still stacks, from the least width.
    expect(stackBelow([["GET", "session"]])).toBe("30");
  });

  // „__Secure-better-auth.session_token“ and „Deutschland
  // (Rechenzentrum Nürnberg)“ broke beside a column of sentences that took
  // the width.
  it("keeps a document table's whole values whole, and stacks it below the width they need side by side, up to 78rem", () => {
    const document = (rows: string[][], attributes = "") =>
      tablesInRegions(
        `<table${attributes}><thead><tr>${(rows[0] ?? []).map(() => "<th>H</th>").join("")}</tr></thead><tbody>${rows
          .map(
            (row) =>
              `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`,
          )
          .join("")}</tbody></table>`,
        "Datenschutz",
      );
    const cookie = "__Secure-better-auth.session_token";
    const sentence =
      "Anmeldung, verlängert sich einmal täglich, solange Sie angemeldet sind";
    const marked = document([[cookie, sentence, "1 Jahr"]]);
    expect(marked).toContain(
      `<td role="cell" data-whole><span class="cell-label" aria-hidden="true">H</span>${cookie}</td>`,
    );
    expect(marked).toContain(
      `<td role="cell"><span class="cell-label" aria-hidden="true">H</span>${sentence}</td>`,
    );
    // 34 characters (15.3rem), a sentence's 11rem and „1 Jahr“ (2.7rem), each with its padding: 33.5rem.
    expect(marked).toMatch(/data-stack-below="34"/);
    // The same name as code, in the monospaced face: 20.4rem, so 38.6rem.
    expect(document([[`<code>${cookie}</code>`, sentence, "1 Jahr"]])).toMatch(
      /data-stack-below="42"/,
    );
    // Three whole values of 40 characters: 58.5rem.
    const forty = "Auftragsverarbeitungsvertrag mit Hetzner";
    expect(document([[forty, forty, forty]])).toMatch(/data-stack-below="62"/);
    // However many, never past 78rem.
    expect(document([[forty, forty, forty, forty, forty]])).toMatch(
      /data-stack-below="78"/,
    );
    // An empty cell (a provider without a note) is marked, so stacked it shows no column's name over nothing.
    expect(document([[cookie, ""]])).toContain(
      '<td role="cell" data-empty><span class="cell-label" aria-hidden="true">H</span></td>',
    );
    // A table as wide as its container by design keeps its own rule.
    for (const attribute of [" data-wide", " data-compare"]) {
      expect(document([[cookie, sentence]], attribute)).not.toContain(
        "data-whole",
      );
    }
  });

  // A row's Details stand in one cell across the table: no column's name fits it.
  it("gives a cell across columns no column's name", () => {
    const html =
      '<table><thead><tr><th>Leistung</th><th>OKConsent</th></tr></thead><tbody><tr data-details="free"><td colspan="2"><details><summary>Details</summary><p>Text.</p></details></td></tr></tbody></table>';
    expect(tablesInRegions(html, "Vergleich")).toContain(
      '<tr role="row" data-details="free"><td role="cell" colspan="2"><details><summary>Details</summary><p>Text.</p></details></td></tr>',
    );
  });
});
