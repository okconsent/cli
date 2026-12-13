import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../testing/run";
import { type TagService, tagServices } from "./convert";
import { detectProject } from "./frameworks";
import {
  gateSource,
  gateSourceText,
  hookSourceText,
  planNextGate,
  writeNextGate,
} from "./next-gate";

afterEach(cleanupTempDirs);

const GTAG = "https://www.googletagmanager.com/gtag/js?id=G-TEST000000";

const service = (
  id: string,
  rest: Partial<Omit<TagService, "id">> = {},
): TagService => ({
  id,
  requiresConsent: true,
  resources: [],
  iframeUrls: [],
  network: [],
  ...rest,
});

const SERVICES: TagService[] = [
  service("google-analytics-4", {
    resources: ["https://www.googletagmanager.com/gtag/js*"],
  }),
  service("google-tag-manager", {
    resources: ["https://www.googletagmanager.com/gtm.js*"],
  }),
  service("own-stats", {
    requiresConsent: false,
    resources: ["https://stats.example.com/*"],
  }),
  service("shared-a", { resources: ["https://shared.example.com/s.js"] }),
  service("shared-b", { resources: ["https://shared.example.com/s.js"] }),
  service("mixed-consent", { resources: ["https://mixed.example.com/*"] }),
  service("mixed-free", {
    requiresConsent: false,
    resources: ["https://mixed.example.com/*"],
  }),
];

const gate = (source: string, file = "app/page.js", path = "./consent-gate") =>
  gateSource(source, file, SERVICES, path);

describe("gateSource: next/script", () => {
  it("wraps a <Script src> a service that needs consent owns, and adds the import after the others", () => {
    const source = `import Script from "next/script";
import { Analytics } from "./analytics";

export default function Page() {
  return (
    <main>
      <Script src="${GTAG}" strategy="afterInteractive" />
      <p>x</p>
    </main>
  );
}
`;
    const result = gate(source);
    expect(result.content).toBe(`import Script from "next/script";
import { Analytics } from "./analytics";
import { ConsentGate } from "./consent-gate";

export default function Page() {
  return (
    <main>
      <ConsentGate service="google-analytics-4">
        <Script src="${GTAG}" strategy="afterInteractive" />
      </ConsentGate>
      <p>x</p>
    </main>
  );
}
`);
    expect(result.converted).toEqual([
      {
        file: "app/page.js",
        line: 8,
        element: "Script",
        url: GTAG,
        services: ["google-analytics-4"],
      },
    ]);
    expect(result.notConverted).toEqual([]);
  });

  it("keeps the shape of the element: several lines, children, tabs, CRLF", () => {
    const multi = `import Script from "next/script";
export const A = () => (
  <>
    <Script
      id="ga"
      src="${GTAG}"
    >
      {"window.dataLayer = [];"}
    </Script>
  </>
);
`;
    expect(gate(multi).content).toBe(`import Script from "next/script";
import { ConsentGate } from "./consent-gate";
export const A = () => (
  <>
    <ConsentGate service="google-analytics-4">
      <Script
        id="ga"
        src="${GTAG}"
      >
        {"window.dataLayer = [];"}
      </Script>
    </ConsentGate>
  </>
);
`);

    // A template literal inside keeps its own lines as they are.
    const template = `import Script from "next/script";
export const A = () => (
  <Script id="x" src="${GTAG}">{\`
    line
  \`}</Script>
);
`;
    expect(gate(template).content).toContain(
      `  <ConsentGate service="google-analytics-4">
    <Script id="x" src="${GTAG}">{\`
    line
  \`}</Script>
  </ConsentGate>`,
    );

    const tabs = `import Script from "next/script";\nexport const A = () => (\n\t<Script src="${GTAG}" />\n);\n`;
    expect(gate(tabs).content).toContain(
      `\t<ConsentGate service="google-analytics-4">\n\t\t<Script src="${GTAG}" />\n\t</ConsentGate>`,
    );

    const crlf = `import Script from "next/script";\r\nexport const A = () => (\r\n  <Script src="${GTAG}" />\r\n);\r\n`;
    const wrapped = gate(crlf).content;
    expect(wrapped).toContain(
      `import { ConsentGate } from "./consent-gate";\r\n`,
    );
    expect(wrapped).toContain(
      `  <ConsentGate service="google-analytics-4">\r\n    <Script src="${GTAG}" />\r\n  </ConsentGate>`,
    );
    expect(wrapped.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("wraps inline when other code stands before it on the line", () => {
    const source = `import Script from "next/script";
export default function P({ on }) {
  return on && <Script src="${GTAG}" />;
}
`;
    expect(gate(source).content).toContain(
      `return on && <ConsentGate service="google-analytics-4"><Script src="${GTAG}" /></ConsentGate>;`,
    );
  });

  it("follows the file's quotes and semicolons, and an aliased import", () => {
    const source = `import NextScript from 'next/script'\nimport x from 'x'\n\nexport const A = () => <NextScript src='${GTAG}' />\n`;
    const result = gate(source);
    expect(result.content).toContain(
      `import x from 'x'\nimport { ConsentGate } from './consent-gate'\n`,
    );
    expect(result.content).toContain("<ConsentGate service=");
    expect(result.converted).toHaveLength(1);
  });

  it("puts the import after the directive when the file has no import", () => {
    const source = `"use client";\n\nimport Script from "next/script";\n`;
    // An import is there: after it.
    expect(
      gate(`${source}export const A = () => <Script src="${GTAG}" />;\n`)
        .content,
    ).toContain(
      `import Script from "next/script";\nimport { ConsentGate } from "./consent-gate";`,
    );
    // `next/script` as a require: no import to follow; the directive does.
    const none = `"use client";\n\nconst Script = require("next/script");\nimport Script2 from "next/script";\n`;
    expect(gate(none).converted).toEqual([]);
  });

  it("wraps a nested tie in one gate per service, so every one must allow it", () => {
    const source = `import Script from "next/script";\nexport const A = () => (\n  <Script src="https://shared.example.com/s.js" />\n);\n`;
    const result = gate(source);
    expect(result.content).toContain(
      `  <ConsentGate service="shared-a">
    <ConsentGate service="shared-b">
      <Script src="https://shared.example.com/s.js" />
    </ConsentGate>
  </ConsentGate>`,
    );
    expect(result.converted[0]?.services).toEqual(["shared-a", "shared-b"]);
  });

  it("changes nothing a second time", () => {
    const source = `import Script from "next/script";\nexport const A = () => (\n  <Script src="${GTAG}" />\n);\n`;
    const once = gate(source);
    const twice = gate(once.content);
    expect(twice.content).toBe(once.content);
    expect(twice.converted).toEqual([]);
    expect(twice.notConverted).toEqual([]);
  });

  it("leaves an element that already stands in a gate, also one the author wrapped around several", () => {
    const source = `import Script from "next/script";
import { ConsentGate } from "@/gate";
export const A = () => (
  <ConsentGate service="google-analytics-4">
    <Script id="a" src="${GTAG}" />
    <Script id="b" src="${GTAG}&x=1" />
  </ConsentGate>
);
`;
    const result = gate(source);
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
  });

  it("leaves what is not a tracker of a service that needs consent, silently", () => {
    const untouched = (source: string) => {
      const result = gate(`import Script from "next/script";\n${source}`);
      expect(result.converted, source).toEqual([]);
      expect(result.notConverted, source).toEqual([]);
      expect(result.content).toBe(
        `import Script from "next/script";\n${source}`,
      );
    };
    // A service that needs no consent; an unknown address; a host no service names.
    untouched(
      `export const A = () => <Script src="https://stats.example.com/a.js" />;\n`,
    );
    untouched(
      `export const A = () => <Script src="https://cdn.other.test/a.js" />;\n`,
    );
    untouched(
      `export const A = ({ id }) => <Script src={\`https://cdn.other.test/\${id}.js\`} />;\n`,
    );
    // An inline script has no address.
    untouched(`export const A = () => <Script id="x">{"gtag()"}</Script>;\n`);
  });

  it("lists what it cannot place with certainty", () => {
    const left = (source: string) => {
      const result = gate(`import Script from "next/script";\n${source}`);
      expect(result.converted, source).toEqual([]);
      expect(result.content).toBe(
        `import Script from "next/script";\n${source}`,
      );
      return result.notConverted;
    };
    // An address built at render time, in a layout too: its start names a host.
    const dynamic = `export default function Layout({ id }) {\n  return <Script src={\`https://www.googletagmanager.com/gtag/js?id=\${id}\`} />;\n}\n`;
    const [built] = gate(
      `import Script from "next/script";\n${dynamic}`,
      "app/layout.tsx",
    ).notConverted;
    expect(built).toMatchObject({
      file: "app/layout.tsx",
      element: "Script",
      reason: "dynamic-url",
      url: "https://www.googletagmanager.com/gtag/js?id=",
      line: 3,
    });
    expect(
      left(
        `export const A = ({ id }) => <Script src={"https://www.googletagmanager.com/gtag/js?id=" + id} />;\n`,
      ),
    ).toMatchObject([{ reason: "dynamic-url" }]);

    // An address that services of which not all need consent share.
    expect(
      left(
        `export const A = () => <Script src="https://mixed.example.com/a.js" />;\n`,
      ),
    ).toMatchObject([
      { reason: "ambiguous", services: ["mixed-consent", "mixed-free"] },
    ]);

    // A key would have to move to the gate.
    const [keyed] = left(
      `export const A = () => [<Script key="k" src="${GTAG}" />];\n`,
    );
    expect(keyed).toMatchObject({
      reason: "component",
      services: ["google-analytics-4"],
    });
  });

  it("wraps only a <Script> a gate can hold: no strategy, afterInteractive, lazyOnload", () => {
    const strategy = (value: string) =>
      gate(
        `import Script from "next/script";\nexport const A = () => <Script src="${GTAG}" ${value} />;\n`,
      );
    for (const value of [
      "",
      'strategy="afterInteractive"',
      'strategy="lazyOnload"',
      'strategy={"lazyOnload"}',
    ]) {
      const result = strategy(value);
      expect(result.converted, value).toHaveLength(1);
      expect(result.notConverted, value).toEqual([]);
      expect(result.content, value).toContain("<ConsentGate");
    }
    // beforeInteractive and worker are in the HTML the server sends: rendered
    // after consent they would never run, so they are listed, not wrapped.
    for (const value of ["beforeInteractive", "worker"]) {
      const result = strategy(`strategy="${value}"`);
      expect(result.converted, value).toEqual([]);
      expect(result.content, value).not.toContain("ConsentGate");
      expect(result.notConverted, value).toMatchObject([
        {
          element: "Script",
          reason: "component",
          services: ["google-analytics-4"],
        },
      ]);
    }
    // An expression, or a strategy of the future, is not guessed.
    for (const value of ["strategy={mode}", 'strategy="idle"']) {
      const result = strategy(value);
      expect(result.converted, value).toEqual([]);
      expect(result.notConverted, value).toMatchObject([
        { reason: "component" },
      ]);
    }
  });

  it("lists a <Script> of a file that does not import next/script, and wraps none", () => {
    const source = `import Script from "./my-script";\nexport const A = () => <Script src="${GTAG}" />;\n`;
    const result = gate(source);
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
    expect(result.notConverted).toMatchObject([
      { element: "Script", reason: "component" },
    ]);
    // Not a Script, no list.
    const other = `import Tag from "./tag";\nexport const A = () => <Tag src="${GTAG}" />;\n`;
    expect(gate(other)).toEqual({
      content: other,
      converted: [],
      notConverted: [],
    });
  });

  it("does not wrap, count or import for a commented-out tag or import", () => {
    const comments = [
      `// <Script src="${GTAG}" />`,
      `/* <Script src="${GTAG}" /> */`,
      `/*\n * <Script src="${GTAG}" />\n */`,
      `export const B = () => <div>{/* <Script src="${GTAG}" /> */}</div>;`,
      `<!-- <Script src="${GTAG}" /> -->`,
    ];
    for (const comment of comments) {
      const source = `import Script from "next/script";\nexport const A = () => <p />;\n${comment}\n`;
      const result = gate(source);
      expect(result.content, comment).toBe(source);
      expect(result.converted, comment).toEqual([]);
      expect(result.notConverted, comment).toEqual([]);
    }
    // A commented-out import does not make a Script of another origin next/script's.
    const imported = `// import Script from "next/script";\nimport Script from "./my-script";\nexport const A = () => <Script src="${GTAG}" />;\n`;
    expect(gate(imported).converted).toEqual([]);
    // A real tag next to a commented-out one: one conversion, one import.
    const mixed = `import Script from "next/script";\nexport const A = () => (\n  <>\n    {/* <Script src="${GTAG}&old=1" /> */}\n    <Script src="${GTAG}" />\n  </>\n);\n`;
    const result = gate(mixed);
    expect(result.converted).toHaveLength(1);
    expect(result.content.match(/import \{ ConsentGate \}/g)).toHaveLength(1);
    expect(result.content).toContain(`{/* <Script src="${GTAG}&old=1" /> */}`);
    // A commented-out gate import does not stop the real one.
    const gateComment = `import Script from "next/script";\n// import { ConsentGate } from "./consent-gate";\nexport const A = () => <Script src="${GTAG}" />;\n`;
    expect(gate(gateComment).content).toContain(
      `import { ConsentGate } from "./consent-gate";\nexport const A`,
    );
  });
});

describe("gateSource: a `//` that is no comment", () => {
  const wrap = (body: string) =>
    `import Script from "next/script";\nexport const A = () => (\n  <>\n${body}\n  </>\n);\n`;

  it("wraps a <Script> with `//` in an attribute value", () => {
    const result = gate(
      wrap(`    <Script src="${GTAG}" data-note="ga // main" />`),
    );
    expect(result.converted).toHaveLength(1);
    expect(result.content).toContain(
      `<ConsentGate service="google-analytics-4">`,
    );
    expect(result.content).toContain(`data-note="ga // main" />`);
  });

  it("wraps a <Script> after JSX text that holds `//` on its line", () => {
    const result = gate(wrap(`    <p>1 // 2</p><Script src="${GTAG}" />`));
    expect(result.converted).toHaveLength(1);
    expect(result.content).toContain("</ConsentGate>");
  });

  it("wraps a <Script> between a string with `/*` and a string with `*/`", () => {
    const result = gate(
      wrap(`    {"a /* b"}\n    <Script src="${GTAG}" />\n    {"c */ d"}`),
    );
    expect(result.converted).toHaveLength(1);
  });

  it("knows a gate whose tag has `//` in an attribute, and leaves what stands in it", () => {
    const source = wrap(
      `    <ConsentGate service="google-analytics-4" data-note="a // b">\n      <Script src="${GTAG}" />\n    </ConsentGate>`,
    );
    const result = gate(source);
    expect(result.converted).toEqual([]);
    expect(result.notConverted).toEqual([]);
  });
});

describe("gateSource: @next/third-parties", () => {
  it("wraps GoogleTagManager and GoogleAnalytics, aliased or not", () => {
    const source = `import { GoogleTagManager as GTM, GoogleAnalytics } from "@next/third-parties/google";

export default function Layout({ children }) {
  return (
    <html>
      <body>
        {children}
        <GTM gtmId={process.env.GTM_ID} />
        <GoogleAnalytics gaId="G-TEST000000" />
      </body>
    </html>
  );
}
`;
    const result = gate(source, "app/layout.js", "./consent-gate");
    expect(
      result.content,
    ).toBe(`import { GoogleTagManager as GTM, GoogleAnalytics } from "@next/third-parties/google";
import { ConsentGate } from "./consent-gate";

export default function Layout({ children }) {
  return (
    <html>
      <body>
        {children}
        <ConsentGate service="google-tag-manager">
          <GTM gtmId={process.env.GTM_ID} />
        </ConsentGate>
        <ConsentGate service="google-analytics-4">
          <GoogleAnalytics gaId="G-TEST000000" />
        </ConsentGate>
      </body>
    </html>
  );
}
`);
    expect(
      result.converted.map((tag) => [tag.element, tag.services, tag.line]),
    ).toEqual([
      ["GoogleTagManager", ["google-tag-manager"], 9],
      ["GoogleAnalytics", ["google-analytics-4"], 12],
    ]);
  });

  it("leaves other components of the package, and a gtmScriptUrl that is not a service's", () => {
    const source = `import { GoogleTagManager, YouTubeEmbed } from "@next/third-parties/google";
export const A = () => (
  <>
    <YouTubeEmbed videoid="x" />
    <GoogleTagManager gtmId="GTM-X" gtmScriptUrl="https://gtm.first-party.test/gtm.js" />
  </>
);
`;
    const result = gate(source);
    expect(result.content).toBe(source);
    expect(result.converted).toEqual([]);
    expect(result.notConverted).toEqual([]);
  });

  it("lists a component it cannot wrap: an expression for the address, a key", () => {
    const source = `import { GoogleTagManager, GoogleAnalytics } from "@next/third-parties/google";
export const A = ({ url }) => (
  <>
    <GoogleTagManager gtmId="GTM-X" gtmScriptUrl={url} />
    {[<GoogleAnalytics key="a" gaId="G-X" />]}
  </>
);
`;
    const result = gate(source);
    expect(result.content).toBe(source);
    expect(result.notConverted).toMatchObject([
      {
        element: "GoogleTagManager",
        reason: "component",
        services: ["google-tag-manager"],
        line: 4,
      },
      {
        element: "GoogleAnalytics",
        reason: "component",
        services: ["google-analytics-4"],
        line: 5,
      },
    ]);
  });

  it("is idempotent here too", () => {
    const source = `import { GoogleAnalytics } from "@next/third-parties/google";\nexport const A = () => <GoogleAnalytics gaId="G-1" />;\n`;
    const once = gate(source);
    expect(once.converted).toHaveLength(1);
    expect(gate(once.content).content).toBe(once.content);
  });
});

describe("planNextGate", () => {
  const write = async (root: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content, "utf8");
    }
  };
  const read = (root: string, path: string) =>
    readFile(join(root, path), "utf8");
  const NEXT = '{"dependencies":{"next":"16.0.0"}}';
  const LAYOUT = `export default function Root({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`;
  const PAGE = `import Script from "next/script";

export default function Page() {
  return <Script src="${GTAG}" />;
}
`;
  const detect = async (root: string) => {
    const detection = await detectProject(root);
    if (!detection) throw new Error("not detected");
    return detection;
  };

  it("JavaScript, app router: generates the gate and the hook next to the layout and wraps the page", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/blog/page.js": PAGE,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.js",
      "app/use-consent.js",
    ]);
    expect(plan.edits.map((edit) => edit.path)).toEqual(["app/blog/page.js"]);
    await writeNextGate(root, plan);
    expect(await read(root, "app/blog/page.js")).toContain(
      'import { ConsentGate } from "../consent-gate";',
    );
    expect(await read(root, "app/consent-gate.js")).toBe(
      gateSourceText(false, "./use-consent"),
    );
    expect(await read(root, "app/use-consent.js")).toBe(hookSourceText(false));

    // Planned again: nothing to do, nothing to generate.
    const again = await planNextGate(root, await detect(root), SERVICES);
    expect(again).toEqual({
      edits: [],
      generated: [],
      converted: [],
      notConverted: [],
    });
  });

  it("TypeScript under src/app: .tsx and .ts files, imports relative to each file", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "tsconfig.json": "{}",
      "src/app/layout.tsx": LAYOUT,
      "src/app/shop/page.tsx": PAGE,
      "src/components/Tracking.tsx": `import { GoogleAnalytics } from "@next/third-parties/google";
export const Tracking = () => <GoogleAnalytics gaId="G-1" />;
`,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "src/app/consent-gate.tsx",
      "src/app/use-consent.ts",
    ]);
    await writeNextGate(root, plan);
    expect(await read(root, "src/app/shop/page.tsx")).toContain(
      'import { ConsentGate } from "../consent-gate";',
    );
    expect(await read(root, "src/components/Tracking.tsx")).toContain(
      'import { ConsentGate } from "../app/consent-gate";',
    );
    expect(await read(root, "src/app/consent-gate.tsx")).toContain(
      "children: ReactNode",
    );
  });

  it("uses a useConsent the project has for the runtime, and an existing ConsentGate", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
      "lib/consent.js": `export function useConsent(name) { return window.okconsent.has(name); }\n`,
    });
    const first = await planNextGate(root, await detect(root), SERVICES);
    expect(first.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.js",
    ]);
    expect(first.generated[0]?.content).toContain('from "../lib/consent"');

    // A hook of the same name that is not for the runtime is not taken for it.
    await write(root, {
      "lib/consent.js": `export function useConsent() { return useContext(OtherBanner); }\n`,
    });
    const other = await planNextGate(root, await detect(root), SERVICES);
    expect(other.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.js",
      "app/use-consent.js",
    ]);

    // A gate that takes `service` is imported, not generated again.
    await write(root, {
      "components/gate.js": `export function ConsentGate({ service, children }) { return children; }\n`,
    });
    const own = await planNextGate(root, await detect(root), SERVICES);
    expect(own.generated.map((file) => file.path)).toEqual([
      "app/use-consent.js",
    ]);
    expect(own.edits[0]?.content).toContain(
      'import { ConsentGate } from "../components/gate";',
    );

    // One that takes no `service` (another library's, a gate of a category) is not ours.
    await write(root, {
      "components/gate.js": `export function ConsentGate({ category, children }) { return children; }\n`,
    });
    const foreign = await planNextGate(root, await detect(root), SERVICES);
    expect(foreign.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.js",
      "app/use-consent.js",
    ]);
  });

  it("never overwrites a file of the project: it takes a free name, and finds its own again", async () => {
    const root = await makeTempDir();
    const cookiebotHook = `"use client";\nimport { useEffect, useState } from "react";\nexport function useConsent() {\n  const [c, set] = useState(false);\n  useEffect(() => { set(!!window.Cookiebot?.consent?.statistics); }, []);\n  return c;\n}\n`;
    const defaultGate = `export default function ConsentGate({ children }) { return children; }\n`;
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/blog/page.js": PAGE,
      "app/use-consent.ts": cookiebotHook,
      "app/consent-gate.jsx": defaultGate,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/okconsent-gate.js",
      "app/use-okconsent.js",
    ]);
    expect(plan.generated[0]?.content).toContain(
      'import { useConsent } from "./use-okconsent";',
    );
    expect(plan.edits[0]?.content).toContain(
      'import { ConsentGate } from "../okconsent-gate";',
    );
    await writeNextGate(root, plan);
    // The project's files are as they were.
    expect(await read(root, "app/use-consent.ts")).toBe(cookiebotHook);
    expect(await read(root, "app/consent-gate.jsx")).toBe(defaultGate);
    expect(await read(root, "app/okconsent-gate.js")).toContain(
      "export function ConsentGate",
    );

    // Planned again: the files it wrote are found and reused, nothing new.
    const again = await planNextGate(root, await detect(root), SERVICES);
    expect(again.generated).toEqual([]);
    expect(again.edits).toEqual([]);

    // A page that appears later gets the same files.
    await write(root, { "app/shop/page.js": PAGE });
    const later = await planNextGate(root, await detect(root), SERVICES);
    expect(later.generated).toEqual([]);
    expect(later.edits[0]?.content).toContain(
      'import { ConsentGate } from "../okconsent-gate";',
    );
  });

  it("looks at every code extension, and numbers the name when the second is taken too", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "tsconfig.json": "{}",
      "app/layout.tsx": LAYOUT,
      "app/page.tsx": PAGE,
      "app/consent-gate.js": "export default 1;\n",
      "app/okconsent-gate.mjs": "export default 1;\n",
      "app/use-consent.tsx": "export const x = 1;\n",
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/okconsent-gate-2.tsx",
      "app/use-okconsent.ts",
    ]);
  });

  it("does not overwrite a file that appeared after the plan was made", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    await write(root, { "app/consent-gate.js": "export const mine = 1;\n" });
    await writeNextGate(root, plan);
    expect(await read(root, "app/consent-gate.js")).toBe(
      "export const mine = 1;\n",
    );
    // What was not in the way is written.
    expect(await read(root, "app/use-consent.js")).toBe(hookSourceText(false));
  });

  it("does not take a mock, a story or a test double for the project's gate or hook", async () => {
    const root = await makeTempDir();
    const mock = `export function ConsentGate({ service, children }) { return children; }\n`;
    await write(root, {
      "package.json": NEXT,
      "tsconfig.json": "{}",
      "app/layout.tsx": LAYOUT,
      "app/page.tsx": "export default () => null;\n",
      // Doubles that render their children or say "always allowed".
      "app/__mocks__/consent-gate.tsx": mock,
      "app/__mocks__/use-consent.ts": `export function useConsent() { return window.okconsent ? true : true; }\n`,
      "components/ConsentGate.stories.tsx": mock,
      "components/gate.test.tsx": mock,
      "__tests__/gate.tsx": mock,
      "app/blog/page.tsx": PAGE,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    // Ours are generated, the page imports them, not the mock.
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.tsx",
      "app/use-consent.ts",
    ]);
    expect(plan.edits).toHaveLength(1);
    expect(plan.edits[0]?.content).toContain(
      'import { ConsentGate } from "../consent-gate";',
    );
    expect(plan.generated[0]?.content).toContain(
      'import { useConsent } from "./use-consent";',
    );

    // Written, then planned again with a new page: ours is found, not the mock.
    await writeNextGate(root, plan);
    await write(root, { "app/shop/page.tsx": PAGE });
    const later = await planNextGate(root, await detect(root), SERVICES);
    expect(later.generated).toEqual([]);
    expect(later.edits[0]?.content).toContain(
      'import { ConsentGate } from "../consent-gate";',
    );
  });

  it("prefers a gate that carries the marker init writes over one in another folder", async () => {
    const root = await makeTempDir();
    const mock = `export function ConsentGate({ service, children }) { return children; }\n`;
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
      // Sorts before the real one and is no test folder by its name.
      "app/mocks/consent-gate.js": mock,
      "app/ui/consent-gate.js": gateSourceText(false, "./use-consent"),
      "src/mocks/gate.js": mock,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.edits[0]?.content).toContain(
      'import { ConsentGate } from "./ui/consent-gate";',
    );
  });

  it("prefers the gate in the app directory over one elsewhere in the project", async () => {
    const root = await makeTempDir();
    const gate = `export function ConsentGate({ service, children }) { return children; }\n`;
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
      "app/gates/consent.js": gate,
      "components/a-gate.js": gate,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.edits[0]?.content).toContain(
      'import { ConsentGate } from "./gates/consent";',
    );
  });

  it("takes a directory module as occupying the name", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
      "app/consent-gate/index.js": "export default 1;\n",
      "app/use-consent/index.ts": "export const x = 1;\n",
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/okconsent-gate.js",
      "app/use-okconsent.js",
    ]);
  });

  it("skips tests and third-party code", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": "export default () => null;\n",
      "app/page.test.js": PAGE,
      "__tests__/page.js": PAGE,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan).toEqual({
      edits: [],
      generated: [],
      converted: [],
      notConverted: [],
    });
  });

  it("does nothing for the Pages Router, which writes no preload, nor for a project with nothing to wrap", async () => {
    const pagesOnly = await makeTempDir();
    await write(pagesOnly, {
      "package.json": NEXT,
      "pages/index.js": PAGE,
    });
    expect(
      (await planNextGate(pagesOnly, await detect(pagesOnly), SERVICES)).edits,
    ).toEqual([]);

    const both = await makeTempDir();
    await write(both, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": "export default () => null;\n",
      "pages/legacy.js": PAGE,
    });
    const plan = await planNextGate(both, await detect(both), SERVICES);
    expect(plan).toEqual({
      edits: [],
      generated: [],
      converted: [],
      notConverted: [],
    });
    expect(await read(both, "pages/legacy.js")).toBe(PAGE);

    const free = await makeTempDir();
    await write(free, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": PAGE,
    });
    const none = SERVICES.map((s) => ({ ...s, requiresConsent: false }));
    expect((await planNextGate(free, await detect(free), none)).edits).toEqual(
      [],
    );
  });

  it("generates the gate for a tag it only lists, so the advice in the listing can be followed", async () => {
    const root = await makeTempDir();
    await write(root, {
      "package.json": NEXT,
      "app/layout.js": LAYOUT,
      "app/page.js": `import { GoogleAnalytics } from "@next/third-parties/google";
export default () => <GoogleAnalytics key="x" gaId="G-1" />;
`,
    });
    const plan = await planNextGate(root, await detect(root), SERVICES);
    expect(plan.converted).toEqual([]);
    expect(plan.notConverted).toMatchObject([{ element: "GoogleAnalytics" }]);
    expect(plan.generated.map((file) => file.path)).toEqual([
      "app/consent-gate.js",
      "app/use-consent.js",
    ]);
  });

  it("reads the services of a configuration as the CLI gets them", async () => {
    const services = tagServices({
      services: [
        {
          id: "google-analytics-4",
          requiresConsent: true,
          block: {
            action: "queue",
            resources: [
              { pattern: "https://www.googletagmanager.com/gtag/js*" },
            ],
          },
        },
      ],
    });
    const result = gateSource(PAGE, "app/p.js", services, "../consent-gate");
    expect(result.converted).toMatchObject([
      { services: ["google-analytics-4"] },
    ]);
  });
});
