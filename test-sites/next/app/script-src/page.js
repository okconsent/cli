import Script from "next/script";

// What the docs recommend for a tracker: next/script with a src and the default
// strategy. React writes a preload for it early in <head>; the script runs
// after hydration. Used by the scanner's execution-order tests.
export default function Page() {
  return (
    <main>
      <h1>next/script with a src</h1>
      <Script src="https://www.googletagmanager.com/gtag/js?id=G-TEST000001" />
    </main>
  );
}
