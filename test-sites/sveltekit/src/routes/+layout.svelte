<script>
import { afterNavigate } from "$app/navigation";
import { useAnalytics } from "../lib/analytics.svelte.js";

let { children } = $props();

useAnalytics();

// Report every client-side navigation (including the first) to PostHog.
afterNavigate(() => {
  window.posthog?.capture("$pageview");
});
</script>

<main>
  <h1>SvelteKit test site</h1>
  <p>Umami and PostHog, two routes, client-side navigation.</p>
  {@render children()}
</main>
<footer>
  <a href="/datenschutz">Datenschutz</a> · <a href="/impressum">Impressum</a>
</footer>
