import { describe, expect, it } from "vitest";
import { fillInLines } from "./fill-in-lines";

describe("fillInLines", () => {
  it("draws a form's lines to fill in as a mark that keeps the word before it", () => {
    expect(
      fillInLines(
        "<li>Datum: ____________________</li><li>auf Papier): ____</li><li><strong>Name</strong> ______</li>",
      ),
    ).toBe(
      '<li><span class="fill-in">Datum: <span data-fill-in></span></span></li><li>auf Papier): ____</li><li><strong>Name</strong> <span class="fill-in"><span data-fill-in></span></span></li>',
    );
  });
});
