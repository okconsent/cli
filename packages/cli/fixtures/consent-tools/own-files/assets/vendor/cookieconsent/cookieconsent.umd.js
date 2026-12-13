/* A stand-in for vanilla-cookieconsent's own file, hosted on the site: it shows a banner. */
(() => {
  window.CookieConsent = {
    run: () => {
      const show = () => {
        const banner = document.createElement("div");
        banner.id = "cc-main";
        banner.textContent = "We use cookies.";
        document.body.appendChild(banner);
      };
      if (document.body) show();
      else document.addEventListener("DOMContentLoaded", show);
    },
    showPreferences: () => {},
  };
})();
