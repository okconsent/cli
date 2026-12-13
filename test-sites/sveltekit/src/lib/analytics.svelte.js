import { page } from "$app/state";
import { consentState } from "./consent.svelte.js";
import { pageView, start } from "./own-analytics.js";

/** Runs the site's own analytics code once the visitor allowed analytics. */
export function useAnalytics() {
  const analytics = consentState("analytics");

  $effect(() => {
    if (analytics.allowed) start();
  });
  // Every page after consent, and the page the visitor accepted on.
  $effect(() => {
    if (analytics.allowed) pageView(page.url.pathname);
  });
}
