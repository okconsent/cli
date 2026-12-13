"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageView, start } from "./own-analytics";
import { useConsent } from "./use-consent";

/** Runs the site's own analytics code once the visitor allowed analytics. */
export function Analytics() {
  const allowed = useConsent("analytics");
  const pathname = usePathname();

  useEffect(() => {
    if (allowed) start();
  }, [allowed]);
  // Every page after consent, and the page the visitor accepted on.
  useEffect(() => {
    if (allowed) pageView(pathname);
  }, [allowed, pathname]);

  return null;
}
