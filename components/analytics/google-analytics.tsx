import Script from "next/script";

/**
 * Google Analytics 4.
 *
 * Renders nothing unless NEXT_PUBLIC_GA_MEASUREMENT_ID is set, so a local or
 * preview environment without the id ships no tag at all and never pollutes
 * the property with developer traffic — set the id per environment instead of
 * branching on NODE_ENV here.
 *
 * Route changes are NOT tracked by hand. GA4 Enhanced Measurement ("Page
 * changes based on browser history events", on by default) already fires a
 * page_view on the App Router's pushState navigations; adding a manual sender
 * on top of it double-counts every client-side navigation.
 */
export function GoogleAnalytics() {
  const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();

  if (!measurementId) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', ${JSON.stringify(measurementId)});`}
      </Script>
    </>
  );
}
