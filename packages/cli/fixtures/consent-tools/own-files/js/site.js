// The site's own script, with vanilla-cookieconsent's set-up in it.
document.documentElement.dataset.ownerCode = "ran";

CookieConsent.run({
  categories: { necessary: { enabled: true, readOnly: true } },
  language: { default: "en", translations: { en: {} } },
});

window.dataLayer = window.dataLayer || [];
window.dataLayer.push({ event: "site-ready" });
