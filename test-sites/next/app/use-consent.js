"use client";

import { useEffect, useState } from "react";

/** True once the visitor allowed `name` (a category or a service ID). */
export function useConsent(name) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const consent = window.okconsent;
    if (!consent) return;
    setAllowed(consent.has(name));
    return consent.on("change", () => setAllowed(consent.has(name)));
  }, [name]);
  return allowed;
}
