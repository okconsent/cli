/** The services and addresses the conversion tests convert tags of. */
import type { TagService } from "../init/convert";

export const GTAG = "https://www.googletagmanager.com/gtag/js?id=G-TEST000000";
export const PIXEL = "https://connect.facebook.net/en_US/fbevents.js";
export const YOUTUBE = "https://www.youtube.com/embed/aqz-KE-bpKQ";
export const FONTS =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap";

export const service = (
  id: string,
  rest: Partial<Omit<TagService, "id">> = {},
): TagService => ({
  id,
  requiresConsent: true,
  resources: [],
  iframeUrls: [],
  network: [],
  ...rest,
});

export const SERVICES: TagService[] = [
  service("google-analytics-4", {
    resources: ["https://www.googletagmanager.com/gtag/js*"],
    network: [{ pattern: "https://*.google-analytics.com/*", drop: true }],
  }),
  service("meta-pixel", {
    resources: [PIXEL],
    network: [{ pattern: "https://www.facebook.com/tr*", drop: true }],
  }),
  service("youtube", {
    resources: [],
    iframeUrls: ["https://www.youtube.com/embed/*"],
  }),
  service("google-fonts", { resources: ["https://fonts.googleapis.com/*"] }),
  service("pixel-img", {
    network: [{ pattern: "https://px.example-ads.test/*", drop: false }],
  }),
  service("own-stats", {
    requiresConsent: false,
    resources: ["https://stats.example.com/*"],
  }),
];
