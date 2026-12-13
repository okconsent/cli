// Stands in for the site's own analytics code: it only records what it was asked to do.
const record = (entry) => {
  window.ownCodeLog = [...(window.ownCodeLog ?? []), entry];
};

export const start = () => record("start");
export const pageView = (path) => record(`pageview ${path}`);
