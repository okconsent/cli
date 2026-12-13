/**
 * The neutral looks „Hell“ (`light`) and „Dunkel“ (`dark`), as `ui.theme`
 * colours: buttons in the text colour, black on white or white on near-black.
 * The Banner page offers them, and a site whose colours
 * the setup scan cannot read starts with one: „Dunkel“ where its page is dark
 * (the scanner's `extractTheme`). Kept here, in the open-source schema, so the
 * dashboard, the scanner and the runtime's sample site take the same values.
 * The schema's default theme is OKConsent's own look (`DEFAULT_THEME`).
 */
type Colors = {
  primaryColor: string;
  backgroundColor: string;
  textColor: string;
};

/**
 * The look a scan's theme is: „Hell“'s or „Dunkel“'s colours without dark
 * colours of the site's own are what a scan that cannot read a site's look
 * proposes (`light`, `dark`); any other theme is the
 * site's own (`site`). The scanner keeps it in its proposal (`ui.look`); a
 * proposal from before that is read by this rule too.
 */
export function lookOfReading(
  theme: Colors & { dark?: unknown },
): "site" | "light" | "dark" {
  if (theme.dark !== undefined) return "site";
  const same = (colors: Colors) =>
    theme.primaryColor.toLowerCase() === colors.primaryColor.toLowerCase() &&
    theme.backgroundColor.toLowerCase() ===
      colors.backgroundColor.toLowerCase() &&
    theme.textColor.toLowerCase() === colors.textColor.toLowerCase();
  if (same(THEME_PRESETS.light)) return "light";
  if (same(THEME_PRESETS.dark)) return "dark";
  return "site";
}

export const THEME_PRESETS = {
  light: {
    primaryColor: "#111827",
    backgroundColor: "#ffffff",
    textColor: "#111827",
  },
  dark: {
    primaryColor: "#f9fafb",
    backgroundColor: "#111827",
    textColor: "#f9fafb",
  },
} as const;
