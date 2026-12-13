export default function Page() {
  return (
    <>
      <main>
        <h1>Next.js test site</h1>
        <p>
          Google Tag Manager loading GA4, a Google Maps embed and a localStorage
          tracker.
        </p>
        <iframe
          title="Map"
          width="560"
          height="315"
          src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2428!2d13.4!3d52.52"
          loading="eager"
        />
      </main>
      <footer>
        <a href="/privacy-policy">Privacy</a> · <a href="/imprint">Imprint</a>
      </footer>
    </>
  );
}
