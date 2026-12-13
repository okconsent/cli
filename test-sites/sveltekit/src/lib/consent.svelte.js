import { onMount } from "svelte";

/** `allowed` is true once the visitor allowed `name` (a category or a service ID). */
export function consentState(name) {
  let allowed = $state(false);
  onMount(() => {
    const consent = window.okconsent;
    if (!consent) return;
    allowed = consent.has(name);
    return consent.on("change", () => {
      allowed = consent.has(name);
    });
  });
  return {
    get allowed() {
      return allowed;
    },
  };
}
