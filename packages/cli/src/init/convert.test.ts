import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FONTS,
  GTAG,
  PIXEL,
  SERVICES,
  service,
  YOUTUBE,
} from "../testing/convert-services";
import { cleanupTempDirs, makeTempDir } from "../testing/run";
import {
  convertSource,
  maskAllComments,
  planConversions,
  planProject,
  readAttributes,
  tagServices,
  writeConversions,
} from "./convert";

afterEach(cleanupTempDirs);

const convert = (source: string, file = "index.html") =>
  convertSource(source, file, SERVICES);

describe("convertSource: one element type at a time", () => {
  it("a script keeps its URL in data-okc-src and is typed text/plain", () => {
    const result = convert(
      `<head>\n<script async src="${GTAG}"></script>\n</head>`,
    );
    expect(result.content).toBe(
      `<head>\n<script type="text/plain" data-okc-service="google-analytics-4" async data-okc-src="${GTAG}"></script>\n</head>`,
    );
    expect(result.converted).toEqual([
      {
        file: "index.html",
        line: 2,
        element: "script",
        url: GTAG,
        services: ["google-analytics-4"],
      },
    ]);
    expect(result.notConverted).toEqual([]);
  });

  it("keeps the original type of a script in data-okc-type", () => {
    const result = convert(`<script type="module" src="${PIXEL}"></script>`);
    expect(result.content).toBe(
      `<script type="text/plain" data-okc-service="meta-pixel" data-okc-type="module" data-okc-src="${PIXEL}"></script>`,
    );
  });

  it("an iframe keeps its URL in data-okc-src", () => {
    const result = convert(
      `<iframe title="Video" src="${YOUTUBE}" allowfullscreen></iframe>`,
    );
    expect(result.content).toBe(
      `<iframe data-okc-service="youtube" title="Video" data-okc-src="${YOUTUBE}" allowfullscreen></iframe>`,
    );
    expect(result.converted[0]).toMatchObject({
      element: "iframe",
      services: ["youtube"],
    });
  });

  it("an image keeps its URL in data-okc-src", () => {
    const url = "https://px.example-ads.test/p.gif?id=1";
    const result = convert(`<img src="${url}" width="1" height="1" alt="">`);
    expect(result.content).toBe(
      `<img data-okc-service="pixel-img" data-okc-src="${url}" width="1" height="1" alt="">`,
    );
    expect(result.converted[0]).toMatchObject({ element: "img" });
  });

  it("a stylesheet keeps its URL in data-okc-href", () => {
    const result = convert(`<link rel="stylesheet" href="${FONTS}">`);
    expect(result.content).toBe(
      `<link data-okc-service="google-fonts" rel="stylesheet" data-okc-href="${FONTS}">`,
    );
    expect(result.converted[0]).toMatchObject({ element: "stylesheet" });
  });

  it("reads the address the way the browser does (&amp; in a URL)", () => {
    const result = convert(
      `<script src="https://www.googletagmanager.com/gtag/js?id=G-1&amp;l=dataLayer"></script>`,
    );
    expect(result.converted).toHaveLength(1);
    expect(result.converted[0]?.url).toBe(
      "https://www.googletagmanager.com/gtag/js?id=G-1&l=dataLayer",
    );
    expect(result.content).toContain(
      'data-okc-src="https://www.googletagmanager.com/gtag/js?id=G-1&amp;l=dataLayer"',
    );
  });

  it("converts a protocol-relative address", () => {
    const result = convert(
      '<script src="//www.googletagmanager.com/gtag/js?id=G-1"></script>',
    );
    expect(result.converted).toHaveLength(1);
  });
});

describe("convertSource: frameworks and file types", () => {
  it("JSX: a self-closing tag, an expression string and a component left alone", () => {
    const source = [
      "export default function Layout() {",
      "  return (",
      "    <html>",
      "      <head>",
      `        <script async src={"${GTAG}"} />`,
      `        <iframe src='${YOUTUBE}' title="v" />`,
      "      </head>",
      "    </html>",
      "  );",
      "}",
    ].join("\n");
    const result = convert(source, "app/layout.js");
    expect(result.content).toContain(
      `<script type="text/plain" data-okc-service="google-analytics-4" async data-okc-src={"${GTAG}"} />`,
    );
    expect(result.content).toContain(
      `<iframe data-okc-service='youtube' data-okc-src='${YOUTUBE}' title="v" />`,
    );
    expect(result.converted.map((tag) => tag.line)).toEqual([5, 6]);
  });

  it("Astro: the script stays as written (is:inline)", () => {
    const result = convert(
      `<head>\n  <script defer src="${GTAG}"></script>\n</head>`,
      "src/pages/index.astro",
    );
    expect(result.content).toContain(
      `<script type="text/plain" data-okc-service="google-analytics-4" is:inline defer data-okc-src="${GTAG}">`,
    );
    const already = convert(
      `<script is:inline src="${GTAG}"></script>`,
      "src/pages/index.astro",
    );
    expect(already.content.match(/is:inline/g)).toHaveLength(1);
  });

  it("Svelte and Vue templates", () => {
    for (const file of ["src/routes/+layout.svelte", "src/App.vue"]) {
      const result = convert(
        `<script>\n  let count = 0;\n</script>\n\n<iframe src="${YOUTUBE}" title="v"></iframe>`,
        file,
      );
      expect(result.converted, file).toHaveLength(1);
      expect(result.content, file).toContain(`data-okc-src="${YOUTUBE}"`);
    }
  });

  it("server templates (PHP, ERB, Twig) around the tag", () => {
    const php = `<?php if ($tracking): ?>\n<script src="${GTAG}"></script>\n<?php endif; ?>`;
    const erb = `<% if tracking? %>\n<script src="${GTAG}"></script>\n<% end %>`;
    const twig = `{% if tracking %}\n<script src="${GTAG}"></script>\n{% endif %}`;
    for (const [file, source] of [
      ["header.php", php],
      ["layout.erb", erb],
      ["base.twig", twig],
    ] as const) {
      const result = convert(source, file);
      expect(result.converted, file).toHaveLength(1);
      expect(result.content.startsWith(source.split("\n")[0] ?? ""), file).toBe(
        true,
      );
      expect(result.content, file).toContain(
        `<script type="text/plain" data-okc-service="google-analytics-4" data-okc-src="${GTAG}">`,
      );
    }
  });

  it("Nuxt (JavaScript): head scripts and stylesheets written as objects", () => {
    const source = [
      "export default defineNuxtConfig({",
      "  app: {",
      "    head: {",
      "      script: [",
      '        { src: "https://cdn.test/s/site_1.js?src=cli", tagPriority: "critical" },',
      "        {",
      `          src: "${GTAG}",`,
      "          async: true,",
      "        },",
      "      ],",
      `      link: [{ rel: "stylesheet", href: "${FONTS}" }],`,
      "    },",
      "  },",
      "});",
    ].join("\n");
    const result = convert(source, "nuxt.config.js");
    expect(result.content).toBe(
      [
        "export default defineNuxtConfig({",
        "  app: {",
        "    head: {",
        "      script: [",
        '        { src: "https://cdn.test/s/site_1.js?src=cli", tagPriority: "critical" },',
        "        {",
        '          type: "text/plain",',
        '          "data-okc-service": "google-analytics-4",',
        `          "data-okc-src": "${GTAG}",`,
        "          async: true,",
        "        },",
        "      ],",
        `      link: [{ "data-okc-service": "google-fonts", rel: "stylesheet", "data-okc-href": "${FONTS}" }],`,
        "    },",
        "  },",
        "});",
      ].join("\n"),
    );
    expect(result.converted.map((tag) => [tag.element, tag.line])).toEqual([
      ["script", 6],
      // The line in the converted file: the script object above grew by two.
      ["stylesheet", 13],
    ]);
    const again = convert(result.content, "nuxt.config.js");
    expect(again.content).toBe(result.content);
    expect(again.converted).toEqual([]);
  });

  it("Remix: the stylesheets links() returns", () => {
    const source = `export const links = () => [\n  { rel: "stylesheet", href: "${FONTS}" },\n  { rel: "stylesheet", href: "/app.css" },\n];`;
    const result = convert(source, "app/root.jsx");
    expect(result.content).toBe(
      `export const links = () => [\n  { "data-okc-service": "google-fonts", rel: "stylesheet", "data-okc-href": "${FONTS}" },\n  { rel: "stylesheet", href: "/app.css" },\n];`,
    );
    expect(result.converted).toHaveLength(1);
  });

  it("leaves objects that are not head entries", () => {
    const source = [
      `const video = { src: "${YOUTUBE}", title: "v" };`,
      `const slides = [{ src: "${YOUTUBE}" }];`,
      `Object.assign(link, { rel: "stylesheet", href: "${FONTS}" });`,
      `const nested = { script: [{ src: "${GTAG}", on: { load() {} } }] };`,
    ].join("\n");
    const result = convert(source, "lib/helpers.ts");
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
  });

  it("reports a head script some other tool typed text/plain", () => {
    const source = `useHead({ script: [{ src: "${GTAG}", type: "text/plain" }] });`;
    const result = convert(source, "app.vue");
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([{ reason: "script-type" }]);
  });

  it("keeps Windows line endings and tabs", () => {
    const source = `<head>\r\n\t<script src="${GTAG}"></script>\r\n</head>\r\n`;
    const result = convert(source);
    expect(result.content).toBe(
      `<head>\r\n\t<script type="text/plain" data-okc-service="google-analytics-4" data-okc-src="${GTAG}"></script>\r\n</head>\r\n`,
    );
  });
});

describe("convertSource: only what is unambiguous", () => {
  it("is idempotent: a converted file converts to itself", () => {
    const source = [
      `<script async src="${GTAG}"></script>`,
      `<iframe src="${YOUTUBE}"></iframe>`,
      `<link rel="stylesheet" href="${FONTS}">`,
      `<img src="https://px.example-ads.test/p.gif">`,
      `<script type="module" src="${PIXEL}"></script>`,
    ].join("\n");
    const first = convert(source);
    expect(first.converted).toHaveLength(5);
    const second = convert(first.content);
    expect(second.content).toBe(first.content);
    expect(second.converted).toEqual([]);
    expect(second.notConverted).toEqual([]);
  });

  it("leaves tags of services that need no consent and unknown addresses", () => {
    const source = [
      '<script src="https://stats.example.com/s.js"></script>',
      '<script src="/assets/app.js"></script>',
      '<script src="https://cdn.other.test/lib.js"></script>',
      '<iframe src="https://www.example.org/embed"></iframe>',
      '<link rel="stylesheet" href="/site.css">',
      '<img src="/logo.png" alt="">',
    ].join("\n");
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(result).toMatchObject({ converted: [], notConverted: [] });
  });

  it("leaves inline scripts alone, loaders included, and ignores tags inside them", () => {
    const source = `<script>
  window.dataLayer = window.dataLayer || [];
  var s = document.createElement("script");
  s.src = "${GTAG}";
  document.head.appendChild(s);
  document.write('<img src="https://px.example-ads.test/p.gif">');
</script>`;
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(result).toMatchObject({ converted: [], notConverted: [] });
  });

  it("reports a tag in <noscript> and does not change it", () => {
    const source = `<noscript><img src="https://px.example-ads.test/p.gif"></noscript>`;
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      { reason: "noscript", services: ["pixel-img"], line: 1 },
    ]);
  });

  it("reports resource hints to a host of a service and does not change them", () => {
    const source = [
      `<link rel="preload" as="script" href="${GTAG}">`,
      '<link rel="preconnect" href="https://fonts.googleapis.com">',
      '<link rel="dns-prefetch" href="//www.googletagmanager.com">',
      '<link rel="preconnect" href="https://cdn.other.test">',
    ].join("\n");
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(
      result.notConverted.map((tag) => [tag.reason, tag.services]),
    ).toEqual([
      ["hint", ["google-analytics-4"]],
      ["hint", ["google-fonts"]],
      ["hint", ["google-analytics-4"]],
    ]);
  });

  it("reports next/script's <Script> in a component and does not change it", () => {
    const source = `<Script src="${GTAG}" strategy="afterInteractive" />\n<Script id="x">{code}</Script>`;
    const result = convert(source, "app/layout.tsx");
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      {
        reason: "component",
        element: "Script",
        services: ["google-analytics-4"],
      },
    ]);
  });

  it("does not report a <Script> rendered through a ConsentGate, nor one of the Pages Router", () => {
    const gated = `<ConsentGate service="google-analytics-4">\n  <Script src="${GTAG}" />\n</ConsentGate>`;
    expect(convert(gated, "app/page.tsx").notConverted).toEqual([]);
    // Inline, directly after the opening tag.
    const inline = `<ConsentGate service="google-analytics-4"><Script src="${GTAG}" /></ConsentGate>`;
    expect(convert(inline, "app/page.tsx").notConverted).toEqual([]);
    // Next writes no preload for the Pages Router, and the runtime holds the script.
    const plain = `<Script src="${GTAG}" />`;
    expect(convert(plain, "pages/index.tsx").notConverted).toEqual([]);
    expect(convert(plain, "src/pages/index.tsx").notConverted).toEqual([]);
    // Elsewhere it is reported.
    const [left] = convert(plain, "app/page.tsx").notConverted;
    expect(left).toMatchObject({ reason: "component" });
    // A gate that closed before it does not cover it.
    const after = `<ConsentGate service="x"></ConsentGate>\n<Script src="${GTAG}" />`;
    expect(convert(after, "app/page.tsx").notConverted).toHaveLength(1);
  });

  it("reports an address built at render time only when its start names a service's host", () => {
    const source = [
      `<script src="https://www.googletagmanager.com/gtag/js?id=<?= $id ?>"></script>`,
      '<script src="{{ asset("app.js") }}"></script>',
      '<script src="https://cdn.other.test/<?= $v ?>.js"></script>',
      '<script src={base + "/app.js"}></script>',
    ].join("\n");
    const result = convert(source, "layout.php");
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      { reason: "dynamic-url", line: 1 },
    ]);
  });

  it("leaves a tag whose services do not all need consent", () => {
    const services = [
      ...SERVICES,
      service("lib-cdn", {
        requiresConsent: false,
        resources: ["https://www.googletagmanager.com/gtag/js*"],
      }),
    ];
    const source = `<script src="${GTAG}"></script>`;
    const result = convertSource(source, "index.html", services);
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      { reason: "ambiguous", services: ["google-analytics-4", "lib-cdn"] },
    ]);
  });

  it("leaves a pixel the configuration drops for good", () => {
    const source = '<img src="https://www.facebook.com/tr?id=1&ev=PageView">';
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      { reason: "dropped", services: ["meta-pixel"] },
    ]);
  });

  it("leaves an image with srcset, and a script some other tool typed text/plain", () => {
    const image =
      '<img src="https://px.example-ads.test/p.gif" srcset="https://px.example-ads.test/p2.gif 2x">';
    const held = `<script type="text/plain" data-category="marketing" src="${PIXEL}"></script>`;
    const expression = `<script type={kind} src="${PIXEL}"></script>`;
    for (const source of [image, held, expression]) {
      const result = convert(source, "page.tsx");
      expect(result.content).toBe(source);
      expect(result.converted).toEqual([]);
      expect(result.notConverted).toHaveLength(1);
    }
    expect(convert(held).notConverted[0]?.reason).toBe("script-type");
  });

  it("converts none of the markup with which another consent tool holds a script or embed back", () => {
    for (const source of [
      `<script type="text/plain" data-cookieconsent="statistics" src="${GTAG}"></script>`,
      `<script type="text/plain" data-category="analytics" data-src="${GTAG}"></script>`,
      `<script type="text/plain" data-type="application/javascript" data-name="gtag" data-src="${GTAG}"></script>`,
      `<iframe uc-src="${YOUTUBE}"></iframe>`,
      `<iframe data-src="${YOUTUBE}" class="optanon-category-C0004"></iframe>`,
    ]) {
      const result = convert(source);
      expect(result.content, source).toBe(source);
      expect(result.converted, source).toEqual([]);
    }
    // A script it can see by its src is reported as typed by another tool.
    expect(
      convert(
        `<script type="text/plain" data-cookieconsent="statistics" src="${GTAG}"></script>`,
      ).notConverted,
    ).toMatchObject([{ reason: "script-type" }]);
    // One whose address is in another tool's attribute it does not see at all.
    expect(
      convert(`<iframe uc-src="${YOUTUBE}"></iframe>`).notConverted,
    ).toEqual([]);
  });

  it("does not take <Img> or <Link> components for elements", () => {
    const source = `<Img src="https://px.example-ads.test/p.gif" />\n<Link rel="stylesheet" href="${FONTS}" />`;
    const result = convert(source, "page.tsx");
    expect(result.content).toBe(source);
    expect(result).toMatchObject({ converted: [], notConverted: [] });
  });
});

describe("convertSource: tags written inside strings of code", () => {
  it("adds attributes in the quote the address is written with", () => {
    const php = `<?php echo "<script async src='${GTAG}'></script>"; ?>`;
    expect(convert(php, "footer.php").content).toBe(
      `<?php echo "<script type='text/plain' data-okc-service='google-analytics-4' async data-okc-src='${GTAG}'></script>"; ?>`,
    );
    const js = `$("body").append("<iframe src='${YOUTUBE}' title='v'></iframe>");`;
    expect(convert(js, "assets/app.js").content).toBe(
      `$("body").append("<iframe data-okc-service='youtube' data-okc-src='${YOUTUBE}' title='v'></iframe>");`,
    );
    const jsx = `<div dangerouslySetInnerHTML={{ __html: "<iframe src='${YOUTUBE}'></iframe>" }} />`;
    expect(convert(jsx, "components/Video.jsx").content).toBe(
      `<div dangerouslySetInnerHTML={{ __html: "<iframe data-okc-service='youtube' data-okc-src='${YOUTUBE}'></iframe>" }} />`,
    );
    // The other way round: single quotes around the string, double ones in the tag.
    const single = `echo '<script src="${GTAG}"></script>';`;
    expect(convert(single, "footer.php").content).toBe(
      `echo '<script type="text/plain" data-okc-service="google-analytics-4" data-okc-src="${GTAG}"></script>';`,
    );
  });

  it("reports an unquoted address, or one in escaped quotes, outside HTML files", () => {
    const unquoted = `<?php echo "<script src=${GTAG}></script>"; ?>`;
    const escaped = `el.innerHTML = "<iframe src=\\"${YOUTUBE}\\"></iframe>";`;
    for (const [source, file] of [
      [unquoted, "footer.php"],
      [escaped, "app.js"],
    ] as const) {
      const result = convert(source, file);
      expect(result.content, file).toBe(source);
      expect(result.converted, file).toEqual([]);
      expect(result.notConverted, file).toMatchObject([
        { reason: "unquoted-url" },
      ]);
    }
  });

  it("converts an unquoted address in an HTML file", () => {
    const result = convert(`<iframe src=${YOUTUBE}></iframe>`);
    expect(result.content).toBe(
      `<iframe data-okc-service="youtube" data-okc-src=${YOUTUBE}></iframe>`,
    );
  });
});

describe("convertSource: addresses built at render time", () => {
  const PREFIX = "https://www.googletagmanager.com/gtag/js?id=";
  /** A template literal's placeholder, built so that it is not one in this file. */
  const hole = (expression: string) => ["$", "{", expression, "}"].join("");

  it("reports a template literal or a concatenation by its static start, and never converts it", () => {
    const source = [
      "const id = props.id;",
      `<script src={\`${PREFIX}${hole("id")}\`} />`,
      `<script async src={"${PREFIX}" + id} />`,
      `<script async src={'${PREFIX}' + id}></script>`,
    ].join("\n");
    const result = convert(source, "app/layout.jsx");
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
    expect(result.notConverted).toMatchObject([
      { reason: "dynamic-url", url: PREFIX, line: 2 },
      { reason: "dynamic-url", url: PREFIX, line: 3 },
      { reason: "dynamic-url", url: PREFIX, line: 4 },
    ]);
  });

  it("reports next/script's <Script> the same way", () => {
    const source = `<Script src={\`${PREFIX}${hole("id")}\`} strategy="lazyOnload" />`;
    const result = convert(source, "app/layout.tsx");
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      { reason: "dynamic-url", element: "Script", url: PREFIX },
    ]);
  });

  it("is silent about an expression that starts elsewhere", () => {
    const source = [
      `<script src={\`${hole("base")}/app.js\`} />`,
      '<script src={base + "/app.js"} />',
      `<script src={\`https://cdn.other.test/${hole("v")}.js\`} />`,
    ].join("\n");
    const result = convert(source, "app/layout.jsx");
    expect(result).toMatchObject({ converted: [], notConverted: [] });
  });
});

describe("convertSource: head objects in typed sources", () => {
  it("reports what the types of the head would reject", () => {
    const script = `useHead({ script: [{ src: "${GTAG}", async: true }] });`;
    const stylesheet = `export const links: LinksFunction = () => [\n  { rel: "stylesheet", href: "${FONTS}" },\n];`;
    const vue = `<script setup lang="ts">\nuseHead({ script: [{ src: "${GTAG}" }] });\n</script>`;
    for (const [source, file, element] of [
      [script, "app/app.ts", "script"],
      [stylesheet, "app/root.tsx", "link"],
      [vue, "app.vue", "script"],
    ] as const) {
      const result = convert(source, file);
      expect(result.content, file).toBe(source);
      expect(result.converted, file).toEqual([]);
      expect(result.notConverted, file).toMatchObject([
        { reason: "typed-source", element },
      ]);
    }
  });

  it("still converts the same entries in JavaScript, and tags in the markup of a typed file", () => {
    const script = `useHead({ script: [{ src: "${GTAG}", async: true }] });`;
    expect(convert(script, "app/app.js").converted).toHaveLength(1);
    const markup = `export const Head = () => <script async src="${GTAG}" />;`;
    expect(convert(markup, "app/head.tsx").converted).toHaveLength(1);
  });
});

describe("convertSource: a script that an inline script follows", () => {
  it("reports a synchronous script directly followed by an inline script", () => {
    const source = `<script src="${PIXEL}"></script>\n<!-- start -->\n<script>fbq('init', '1');</script>`;
    const result = convert(source);
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
    expect(result.notConverted).toMatchObject([
      { reason: "dependent-inline", services: ["meta-pixel"], line: 1 },
    ]);
  });

  it("converts an async or deferred script, and one followed by something else", () => {
    for (const source of [
      `<script async src="${GTAG}"></script>\n<script>gtag('js', new Date());</script>`,
      `<script defer src="${PIXEL}"></script>\n<script>fbq('init', '1');</script>`,
      `<script src="${PIXEL}"></script>\n<script src="/app.js"></script>`,
      `<script src="${PIXEL}"></script>\n<script type="application/json">{}</script>`,
      `<script src="${PIXEL}"></script>\n<p>text</p>\n<script>init();</script>`,
    ]) {
      const result = convert(source);
      expect(result.converted, source).toHaveLength(1);
      expect(result.notConverted, source).toEqual([]);
    }
  });
});

describe("convertSource: self-closing and commented tags", () => {
  it("a self-closing <noscript /> is empty and swallows nothing", () => {
    const source = [
      '<noscript id="gtm" />',
      `<iframe src="${YOUTUBE}" title="v" />`,
    ].join("\n");
    const result = convert(source, "app/layout.jsx");
    expect(result.converted).toMatchObject([{ element: "iframe", line: 2 }]);
    expect(result.notConverted).toEqual([]);
  });

  it("the GTM noscript snippet of JSX is reported, and what follows it converts", () => {
    const source = [
      "<>",
      "  <noscript>",
      '    <iframe src="https://www.googletagmanager.com/ns.html?id=GTM-X" height="0" width="0" />',
      "  </noscript>",
      `  <iframe src="${YOUTUBE}" title="v" />`,
      "</>",
    ].join("\n");
    const services = [
      ...SERVICES,
      service("google-tag-manager", {
        iframeUrls: ["https://www.googletagmanager.com/ns.html*"],
      }),
    ];
    const result = convertSource(source, "app/layout.jsx", services);
    expect(result.notConverted).toMatchObject([
      { reason: "noscript", services: ["google-tag-manager"] },
    ]);
    expect(result.converted).toMatchObject([{ element: "iframe", line: 5 }]);
  });

  it("neither converts nor counts a commented-out tag, in any comment style", () => {
    const source = [
      `// <script src="${GTAG}"></script>`,
      `/* <iframe src="${YOUTUBE}"></iframe> */`,
      `{/* <img src="https://px.example-ads.test/p.gif" /> */}`,
      `/*`,
      ` * <link rel="stylesheet" href="${FONTS}">`,
      ` */`,
      `const a = 1; // <script src="${PIXEL}"></script>`,
      `<!-- <script src="${GTAG}"></script> -->`,
    ].join("\n");
    const result = convert(source, "app/layout.jsx");
    expect(result.content).toBe(source);
    expect(result).toMatchObject({ converted: [], notConverted: [] });
  });

  it("does not mistake the // of an address for a comment", () => {
    const source = `<script src="${GTAG}"></script>`;
    expect(convert(source, "app/layout.jsx").converted).toHaveLength(1);
    const protocolRelative = `<script src='//www.googletagmanager.com/gtag/js?id=G-1'></script>`;
    expect(convert(protocolRelative, "footer.php").converted).toHaveLength(1);
  });
});

describe("convertSource: `//` and `/*` that are no comment", () => {
  const tag = `<script async src="${GTAG}"></script>`;
  const converted = `<script type="text/plain" data-okc-service="google-analytics-4" async data-okc-src="${GTAG}"></script>`;

  it("a `//` in an attribute value does not end a tag early, nor touch the next script", () => {
    const next = '<script type="module" src="/app.js"></script>';
    const source = `<script title="a // b" src="${GTAG}"></script>\n${next}`;
    const result = convert(source);
    expect(result.converted).toHaveLength(1);
    expect(result.content).toBe(
      `<script type="text/plain" data-okc-service="google-analytics-4" title="a // b" data-okc-src="${GTAG}"></script>\n${next}`,
    );
  });

  it("a `//` comment in a script ends at </script>: the CDATA idiom, a trailing comment", () => {
    const cdata = `<script>\n//<![CDATA[\nvar a = 1;\n//]]></script>\n${tag}`;
    expect(convert(cdata).content).toBe(cdata.replace(tag, converted));
    const trailing = `<script>var a = 1; // no flash</script>\n${tag}`;
    expect(convert(trailing).content).toBe(trailing.replace(tag, converted));
    // The comment in the script is still a comment.
    const commented = `<script>\n// <img src="https://px.example-ads.test/p.gif">\n</script>`;
    expect(convert(commented)).toMatchObject({
      converted: [],
      notConverted: [],
    });
  });

  it("a `//` comment in a <?php block ends at ?>", () => {
    const source = `<?php // x ?>${tag}\n<?php // <script async src="${GTAG}"></script> ?>`;
    const result = convert(source, "footer.php");
    expect(result.converted).toHaveLength(1);
    expect(result.content).toBe(source.replace(tag, converted));
  });

  it("CSS is not scanned: `url(//…)` holds no comment, an unterminated /* ends with the script", () => {
    const style = `<style>.a { background: url(//fonts.example/x.png) }</style>\n${tag}`;
    expect(convert(style).content).toBe(style.replace(tag, converted));
    const open = `<script>/* never closed\n</script>\n${tag}\n<script>/* x */</script>`;
    expect(convert(open).converted).toHaveLength(1);
  });

  it('strings hold no comment: `"…/*"` before a `*/`, `{"a // b"}` in JSX text', () => {
    const blocks = [
      'const open = "/*";',
      `<script async src={"${GTAG}"} />`,
      'const close = "*/";',
    ].join("\n");
    expect(convert(blocks, "app/layout.jsx").converted).toHaveLength(1);
    const text = `<p>{"a // b"}</p><script async src={"${GTAG}"} />`;
    expect(convert(text, "app/layout.jsx").converted).toHaveLength(1);
    const prose = `<p>1 // 2</p><script async src={"${GTAG}"} />`;
    expect(convert(prose, "app/layout.jsx").converted).toHaveLength(1);
    const template = `const html = \`// not a comment\`; /* real */ <script async src={"${GTAG}"} />`;
    expect(convert(template, "app/layout.jsx").converted).toHaveLength(1);
  });

  it("ranges are read from the source: `//` in the tag of a noscript or a gate", () => {
    const noscript = `<noscript title="a // b"><img src="https://px.example-ads.test/p.gif"></noscript>`;
    expect(convert(noscript).notConverted).toMatchObject([
      { reason: "noscript" },
    ]);
    const gated = `<ConsentGate service="google-analytics-4" data-note="a // b"><Script src="${GTAG}" /></ConsentGate>`;
    expect(convert(gated, "app/page.tsx").notConverted).toEqual([]);
    const picture = `<picture title="a // b"><img src="https://px.example-ads.test/p.gif"></picture>`;
    expect(convert(picture).notConverted).toMatchObject([
      { reason: "picture" },
    ]);
  });

  it("the mask keeps the length and the lines, and blanks only real comments", () => {
    const source = `// a\nconst b = "// c"; /* d\ne */ f(); // g\n<p>1 // 2</p>\n`;
    const masked = maskAllComments(source, "app/layout.jsx");
    expect(masked).toHaveLength(source.length);
    expect(masked.split("\n")).toHaveLength(source.split("\n").length);
    expect(masked).toBe(
      `    \nconst b = "// c";     \n     f();     \n<p>1 // 2</p>\n`,
    );
    // Not code: the text of a page holds no JavaScript comment.
    const page = `<p>a // b /* c */ d</p>`;
    expect(maskAllComments(page, "index.html")).toBe(page);
  });
});

describe("convertSource: a block comment in braces", () => {
  const iframe = `<iframe src="${YOUTUBE}" title="v"></iframe>`;
  const convertedIframe =
    `<iframe data-okc-service="youtube" src="${YOUTUBE}" title="v"></iframe>`.replace(
      `src="${YOUTUBE}"`,
      `data-okc-src="${YOUTUBE}"`,
    );

  it("does not run to a later `*/}`: single-file components with CSS comments", () => {
    for (const file of ["Video.vue", "Video.svelte"]) {
      const source = [
        "<script setup>",
        "defineProps({ /* the video id */ id: String });",
        "</script>",
        "",
        "<template>",
        `  ${iframe}`,
        "</template>",
        "",
        "<style>",
        ".v { aspect-ratio: 16 / 9; /* keep ratio */ }",
        "</style>",
      ].join("\n");
      const result = convert(source, file);
      expect(result.converted, file).toHaveLength(1);
      expect(result.content, file).toContain(convertedIframe);
    }
  });

  it("does not run to a later `*/}` in HTML with two styles", () => {
    const source = `<style>.a {/* reset */ margin: 0 }</style>\n${iframe}\n<style>.b {/* x */}</style>`;
    const result = convert(source);
    expect(result.converted).toHaveLength(1);
    expect(result.content).toContain(convertedIframe);
  });

  it("still masks the comment in braces of a template, on one line or several", () => {
    const one = `{/* note */}<iframe src="${YOUTUBE}" />`;
    const several = `{ /* a\n  b */ }\n<iframe src="${YOUTUBE}" />`;
    const commented = `{/* <iframe src="${YOUTUBE}" /> */}`;
    expect(
      maskAllComments(one, "Video.svelte").startsWith(" ".repeat(11)),
    ).toBe(true);
    expect(maskAllComments(several, "Video.svelte")).toBe(
      `${" ".repeat(6)}\n${" ".repeat(8)}\n<iframe src="${YOUTUBE}" />`,
    );
    expect(convert(commented, "Video.svelte")).toMatchObject({
      converted: [],
      notConverted: [],
    });
  });
});

describe("readAttributes", () => {
  it("stops at the first `>` between attributes", () => {
    const names = (tag: string) =>
      readAttributes(tag, 1 + "script".length).map((a) => a.name);
    expect(names('<script async src="a.js"><script defer type="x">')).toEqual([
      "async",
      "src",
    ]);
    // A `>` in a value or an expression does not end it.
    expect(names('<script title="a > b" data-x={y > 1} src="a.js">')).toEqual([
      "title",
      "data-x",
      "src",
    ]);
  });
});

describe("convertSource: images in <picture>", () => {
  it("reports an image next to <source srcset>, and converts one outside", () => {
    const url = "https://px.example-ads.test/p.gif";
    const inside = `<picture>\n  <source srcset="/p.webp" type="image/webp">\n  <img src="${url}" alt="">\n</picture>`;
    const result = convert(inside);
    expect(result.content).toBe(inside);
    expect(result.notConverted).toMatchObject([{ reason: "picture", line: 3 }]);
    const outside = `<picture></picture>\n<img src="${url}" alt="">`;
    expect(convert(outside).converted).toHaveLength(1);
  });
});

describe("convertSource: line numbers", () => {
  it("count the lines of the file as written, after the edits", () => {
    // The attributes of a tag on several lines are added on lines of their own.
    const source = [
      "<script",
      "  async",
      `  src="${GTAG}"`,
      "></script>",
      `<iframe src="${YOUTUBE}" title="v"></iframe>`,
      '<noscript><img src="https://px.example-ads.test/p.gif"></noscript>',
    ].join("\n");
    const result = convert(source);
    const lines = result.content.split("\n");
    const at = (needle: string) =>
      lines.findIndex((line) => line.includes(needle)) + 1;
    expect(result.converted.map((tag) => tag.line)).toEqual([
      at("<script"),
      at("<iframe"),
    ]);
    expect(result.notConverted.map((tag) => tag.line)).toEqual([
      at("<noscript"),
    ]);
  });
});

describe("tagServices", () => {
  it("reads the services of a configuration, defensively", () => {
    expect(
      tagServices({
        services: [
          {
            id: "a",
            requiresConsent: true,
            block: {
              action: "drop",
              resources: [{ pattern: "https://a.test/*" }, { nope: 1 }],
              network: [
                { pattern: "https://b.test/*" },
                { pattern: "https://c.test/*", action: "queue" },
              ],
            },
            embed: { iframeUrls: ["https://a.test/embed/*", 5] },
          },
          { id: "b" },
          { nope: true },
          "text",
        ],
      }),
    ).toEqual([
      {
        id: "a",
        requiresConsent: true,
        resources: ["https://a.test/*"],
        iframeUrls: ["https://a.test/embed/*"],
        network: [
          { pattern: "https://b.test/*", drop: true },
          { pattern: "https://c.test/*", drop: false },
        ],
      },
      {
        id: "b",
        requiresConsent: false,
        resources: [],
        iframeUrls: [],
        network: [],
      },
    ]);
    expect(tagServices(null)).toEqual([]);
    expect(tagServices({ services: "x" })).toEqual([]);
  });
});

describe("planConversions", () => {
  async function project(files: Record<string, string>) {
    const root = await makeTempDir("okc-convert-");
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content, "utf8");
    }
    return root;
  }

  it("covers pages, templates and components, and skips dependencies and build output", async () => {
    const tag = `<script src="${GTAG}"></script>`;
    const root = await project({
      "index.html": `<head>${tag}</head>`,
      "src/components/Video.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "views/layout.php": tag,
      "node_modules/lib/index.html": tag,
      "dist/index.html": tag,
      "vendor/x.html": tag,
      "notes.md": tag,
      "src/vendor.min.js": `document.write('${tag}')`,
    });
    const plan = await planConversions(root, SERVICES);
    expect(plan.map((file) => file.path)).toEqual([
      "index.html",
      "src/components/Video.tsx",
      "views/layout.php",
    ]);
    await writeConversions(root, plan);
    expect(await readFile(join(root, "index.html"), "utf8")).toContain(
      "data-okc-src",
    );
    expect(await readFile(join(root, "notes.md"), "utf8")).toBe(tag);
    expect(await planConversions(root, SERVICES)).toEqual([]);
  });

  it("does not read third-party code, minified bundles and tests, and counts them", async () => {
    const tag = `<script src="${GTAG}"></script>`;
    const root = await project({
      "package.json": "{}",
      "index.html": tag,
      "wp-content/plugins/seo/footer.php": tag,
      "wp-content/plugins/seo/inc/more.php": tag,
      "wp-content/themes/mine/footer.php": tag,
      "assets/app.min.js": `document.write('${tag}')`,
      "tests/page.html": tag,
      "e2e/page.html": tag,
      "src/__tests__/Video.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "src/Video.test.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "src/Video.spec.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "src/Video.stories.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "src/login.cy.tsx": `export const V = () => <iframe src="${YOUTUBE}" />;`,
      "cypress/support/page.html": tag,
      "testimonials.html": tag,
    });
    const { files, skipped } = await planProject(root, SERVICES);
    expect(files.map((file) => file.path).sort()).toEqual([
      "index.html",
      "testimonials.html",
      "wp-content/themes/mine/footer.php",
    ]);
    expect(skipped).toEqual({ "third-party": 2, minified: 1, test: 8 });
    expect(await readFile(join(root, "tests/page.html"), "utf8")).toBe(tag);
  });

  it("reads real routes and sections named like test folders", async () => {
    const tag = `<script src="${GTAG}"></script>`;
    const routes = {
      "src/routes/test/index.html": tag,
      "src/routes/fixtures/index.html": tag,
      "src/pages/spec/index.html": tag,
      "src/e2e/index.html": tag,
      "views/tests/layout.erb": tag,
    };
    // At the root of a project with a package.json, test, tests and e2e are test folders...
    const node = await project({
      "package.json": "{}",
      ...routes,
      "test/a.html": tag,
      "tests/a.html": tag,
      "e2e/a.html": tag,
    });
    const found = await planProject(node, SERVICES);
    expect(found.files.map((file) => file.path).sort()).toEqual(
      Object.keys(routes).sort(),
    );
    expect(found.skipped.test).toBe(3);
    // ...elsewhere, and without a package.json, they are pages.
    const site = await project({ "tests/a.html": tag, "spec/b.erb": tag });
    const plain = await planProject(site, SERVICES);
    expect(plain.files.map((file) => file.path).sort()).toEqual([
      "spec/b.erb",
      "tests/a.html",
    ]);
    expect(plain.skipped.test).toBe(0);
  });

  it("does nothing without a service that needs consent", async () => {
    const root = await project({
      "index.html": `<script src="${GTAG}"></script>`,
    });
    expect(
      await planConversions(root, [service("x", { requiresConsent: false })]),
    ).toEqual([]);
    expect(await planConversions(root, [])).toEqual([]);
  });
});
