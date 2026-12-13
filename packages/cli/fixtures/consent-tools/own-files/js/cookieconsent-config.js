// vanilla-cookieconsent's set-up, in the file its documentation suggests.
import "../assets/vendor/cookieconsent/cookieconsent.umd.js";

CookieConsent.run({
  categories: { necessary: { enabled: true, readOnly: true } },
});
