/**
 * A form's lines to fill in (a run of underscores, „Datum: ______“) as an
 * empty mark that a renderer draws as a line, together with the word before
 * it, so that the line never wraps onto a line of its own: Prose `document`
 * on the website and the stored legal files' page. Expects HTML from a
 * trusted renderer. Without Zod.
 */
export function fillInLines(html: string): string {
  return html.replace(
    /([^\s<>_]+[ \t]*)?_{5,}/g,
    (_, word: string | undefined) =>
      `<span class="fill-in">${word ?? ""}<span data-fill-in></span></span>`,
  );
}
