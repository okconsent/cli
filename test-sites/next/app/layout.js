import Script from "next/script";
import { Analytics } from "./analytics";

export const metadata = { title: "Next.js test site" };

const gtm = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-TEST000');`;

// First-party script that keeps a tracking id in localStorage.
const tracker = `localStorage.setItem('fp_tracking_id', 'fp-next-0000-test');`;

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Analytics />
        <Script id="gtm" strategy="afterInteractive">
          {gtm}
        </Script>
        <Script id="fp-tracker" strategy="afterInteractive">
          {tracker}
        </Script>
      </body>
    </html>
  );
}
