// The site's TypeScript, which its build bundles.
declare global {
  interface Window {
    CookieConsent: { showPreferences(): void };
  }
}

export function openCookieSettings(): void {
  window.CookieConsent.showPreferences();
}
