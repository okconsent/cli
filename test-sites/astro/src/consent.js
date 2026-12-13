/**
 * Calls `callback` once the visitor allowed `name` (a category or a service ID):
 * now if they already did, otherwise when a decision allows it. Returns a
 * function that cancels the wait. Without the runtime, `callback` never runs.
 */
export function whenAllowed(name, callback) {
  const consent = window.okconsent;
  if (!consent) return () => {};
  if (consent.has(name)) {
    callback();
    return () => {};
  }
  const stop = consent.on("change", () => {
    if (!consent.has(name)) return;
    stop();
    callback();
  });
  return stop;
}
