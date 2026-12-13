/**
 * Where a line must not break, in German and English running text: a citation („§ 13 BGB“, „Art. 6 Abs. 1 lit. b DSGVO“, "Art. 6(1)(b)
 * GDPR"), a date („5. Januar 2027“, "5 January 2027"), a number and the word
 * it counts („3 Websites“, „39,00 €“, „13:51 Uhr“), a word that starts with a
 * hyphen („und -Playlists“), a hyphen with one or two letters on a side
 * („E-Mail“, "Opt-in") and a case number of the EU's courts („C-673/17“). The
 * text itself is not changed: a renderer keeps each
 * `whole` part on one line (in HTML, a span with `white-space: nowrap`), so the
 * text copies and searches as it was written. Without Zod: the legal pages,
 * the emails and the website use it.
 */
export interface TextPart {
  text: string;
  /** Kept on one line. */
  whole: boolean;
}

const NOT_LETTER = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";

/**
 * „§ 13“, „Art. 6“, „Abs. 1“, „lit. b“, „Buchst. b und f“, "lit. a and f",
 * "Art. 6(1)(b)", "Section 25(2)", "No. 2": a mark and its number, or its
 * letters.
 */
const PART = `(?:(?:§§?|Art\\.|Abs\\.|UAbs\\.|Nr\\.|Satz|S\\.|Section|No\\.)\\s+\\d+[a-z]?(?:\\(\\d+[a-z]?\\)|\\([a-z]\\))*|(?:lit\\.|Buchst\\.)\\s+[a-z](?:(?:,|\\s+und|\\s+and)\\s+[a-z]${END})*)`;
/** A law's abbreviation after the citation: BGB, DSGVO, GDPR, UStG, TDDDG. */
const LAW = `(?:\\s+[A-ZÄÖÜ][A-Za-zäöü]*[A-Z]${END})`;
const CITATION = `${PART}(?:\\s+${PART})*${LAW}?`;

const MONTHS_DE =
  "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember";
const MONTHS_EN =
  "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const DATE = `\\d{1,2}\\.\\s+(?:${MONTHS_DE})(?:\\s+\\d{4})?${END}|\\d{1,2}\\s+(?:${MONTHS_EN})(?:\\s+\\d{4})?${END}`;

/**
 * A number and the word after it, if that word is short enough not to need
 * hyphenation (a part on one line is not hyphenated): „3 Websites“. A number
 * may have its thousands parted by a space („25 012 800 s“): one to three
 * digits, then groups of exactly three, so two numbers side by side
 * („+49 151 29460247“) are not taken for one.
 */
const COUNT = `(?:\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,:]\\d+)*\\s+(?:€|%|\\p{L}{1,14}${END})`;

const HYPHENS = `(?<=^|\\s)-\\p{L}+|\\p{L}{1,2}-\\p{L}+|\\p{L}+-\\p{L}{1,2}${END}`;

/**
 * A case number of the EU's courts, „C-673/17“, "T-604/18": it
 * broke after its hyphen, „C-“ | „673/17“.
 */
const CASE = `[CT]-\\d{1,4}\\/\\d{2}${END}`;

const WHOLE = new RegExp(
  `${NOT_LETTER}(?:${CITATION}|${DATE}|${COUNT}|${HYPHENS}|${CASE})`,
  "gu",
);

/** The text in parts, each `whole` one to be kept on one line. */
export function keepTogether(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(WHOLE)) {
    const at = match.index ?? 0;
    // A run with no space or hyphen to break at needs nothing.
    if (!/[\s-]/.test(match[0])) continue;
    if (at > last) parts.push({ text: text.slice(last, at), whole: false });
    parts.push({ text: match[0], whole: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), whole: false });
  return parts;
}
