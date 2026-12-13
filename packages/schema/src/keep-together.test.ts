import { describe, expect, it } from "vitest";
import { keepTogether } from "./keep-together";

/** The parts kept on one line. */
const whole = (text: string) =>
  keepTogether(text)
    .filter((part) => part.whole)
    .map((part) => part.text);

describe("keepTogether", () => {
  it("keeps a citation whole, with its law", () => {
    expect(whole("nach § 13 BGB und §§ 312g, 355 BGB")).toEqual([
      "§ 13 BGB",
      "§§ 312g",
      "355 BGB",
    ]);
    expect(whole("auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO.")).toEqual([
      "Art. 6 Abs. 1 lit. f DSGVO",
    ]);
    expect(whole("under Art. 6(1)(b) GDPR, as")).toEqual(["Art. 6(1)(b) GDPR"]);
    expect(whole("(Section 25(2) No. 2 TDDDG).")).toEqual([
      "Section 25(2) No. 2 TDDDG",
    ]);
  });

  it("keeps „Buchst.“ with its letters like „lit.“, a list of letters too", () => {
    expect(
      whole(
        "nach Art. 6 Abs. 1 Buchst. c DSGVO und Art. 6 Abs. 1 Buchst. b und f DSGVO.",
      ),
    ).toEqual([
      "Art. 6 Abs. 1 Buchst. c DSGVO",
      "Art. 6 Abs. 1 Buchst. b und f DSGVO",
    ]);
    // The English sources write the list with "and" (the same bug).
    expect(whole("under Art. 6 Abs. 1 lit. a and f GDPR.")).toEqual([
      "Art. 6 Abs. 1 lit. a and f GDPR",
    ]);
  });

  it("keeps a date, a count and an amount whole", () => {
    expect(whole("bis zum 5. Januar 2027, 13:51 Uhr")).toEqual([
      "5. Januar 2027",
      "13:51 Uhr",
    ]);
    expect(whole("until 5 January 2027 for 3 sites")).toEqual([
      "5 January 2027",
      "3 sites",
    ]);
    expect(whole("Preis: 39,00 € im Jahr")).toEqual(["39,00 €"]);
  });

  // „25 012 800 s“ broke inside the number on a phone.
  it("keeps a number with its thousands parted by spaces whole, not two numbers side by side", () => {
    expect(whole("64,00 € × 25 012 800 s ÷ 31 536 000 s")).toEqual([
      "64,00 €",
      "25 012 800 s",
      "31 536 000 s",
    ]);
    expect(whole("Telefon: +49 151 29460247, E-Mail")).toEqual(["E-Mail"]);
  });

  it("keeps a hyphen with its word", () => {
    expect(whole("YouTube-Videos und -Playlists")).toEqual(["-Playlists"]);
    expect(whole("Ihre E-Mail-Adresse und ein Opt-in")).toEqual([
      "E-Mail",
      "Opt-in",
    ]);
  });

  // „C-673/17“ broke after its hyphen in a guide's source on a phone.
  it("keeps a case number of the EU's courts whole, and nothing that only looks like one", () => {
    expect(
      whole("EuGH, Urteil vom 1. Oktober 2019, C-673/17 (Planet49), EUR-Lex"),
    ).toEqual(["1. Oktober 2019", "C-673/17"]);
    expect(whole("(C-40/17, Fashion ID) und T-604/18.")).toEqual([
      "C-40/17",
      "T-604/18",
    ]);
    expect(whole("ABC-673/17, C-673/170, X-673/17, C-673")).toEqual([]);
  });

  it("leaves the rest to break as it may, and the text as it was", () => {
    const text =
      "Wir verarbeiten Ihre E-Mail-Adresse nach Art. 6 Abs. 1 lit. b DSGVO bis zum 5. Januar 2027.";
    expect(
      keepTogether(text)
        .map((part) => part.text)
        .join(""),
    ).toBe(text);
    // A long word after a number is not held: it may need hyphenation.
    expect(whole("3 Einwilligungsnachweisen")).toEqual([]);
    expect(whole("Version 2, ersetzt")).toEqual([]);
    expect(whole("YouTube-Videos")).toEqual([]);
  });
});
