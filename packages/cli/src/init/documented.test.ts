import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, copyFixture } from "../testing/run";
import { applyEdits } from "./remove";
import { detectConsentTools, scanProject } from "./tools";

afterEach(cleanupTempDirs);

/**
 * Each page of `fixtures/consent-tools/documented/` holds the snippet a
 * vendor's documentation tells owners to paste, and nothing else of the
 * site's. Every edit is automatic, and after the removal no script or
 * stylesheet of the tool is left on the page.
 */
const PAGES: Record<string, string> = {
  "vanilla-cookieconsent.html": "vanilla-cookieconsent",
  "cookiebot.html": "cookiebot",
  "usercentrics.html": "usercentrics",
  "consentmanager.html": "consentmanager",
  "complianz.html": "complianz",
  "cookieyes.html": "cookieyes",
  "iubenda.html": "iubenda",
  "onetrust.html": "onetrust",
  "klaro.html": "klaro",
  "osano.html": "osano",
  "termly.html": "termly",
};

describe("the snippet each vendor documents", () => {
  it("is removed automatically, page by page", async () => {
    const root = await copyFixture("documented");
    const tools = await detectConsentTools(root);
    for (const [page, id] of Object.entries(PAGES)) {
      const edits = tools.flatMap((tool) =>
        tool.edits
          .filter((edit) => edit.file === page)
          .map((edit) => ({ tool: tool.id, ...edit })),
      );
      expect(edits.length, page).toBeGreaterThan(0);
      expect(
        edits.filter((edit) => edit.tool !== id || !edit.automatic),
        page,
      ).toEqual([]);
    }

    await applyEdits(
      root,
      (await scanProject(root)).flatMap(({ edits }) => edits),
    );
    expect(await detectConsentTools(root)).toEqual([]);
    for (const page of Object.keys(PAGES)) {
      const after = await readFile(join(root, page), "utf8");
      expect(after, page).not.toMatch(/<script|<link/);
      expect(after, page).toMatch(/<\/head>[\s\S]*<h1>[\s\S]*<\/html>/);
    }
  });
});
