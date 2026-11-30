'use client';

import Script from 'next/script';

/**
 * Meta + TikTok advertising pixels for the paid funnel.
 *
 * Fully env-gated: each pixel only injects when its ID is set in Render, so
 * this is a complete no-op on the live site until the operator pastes IDs
 * from each Ads Manager. Fires PageView on load; the top-of-funnel `Lead`
 * event is fired from the /access Enter click via lib/analytics → trackLead().
 *
 *   NEXT_PUBLIC_META_PIXEL_ID     — Meta Pixel ID (Events Manager)
 *   NEXT_PUBLIC_TIKTOK_PIXEL_ID   — TikTok Pixel ID (Events Manager)
 */
// Meta pixel defaults to "Merit Sciences's pixel" (the live dataset, ~7.4K
// events) — a pixel ID is a public client-side value, so it's safe in code.
// Override via NEXT_PUBLIC_META_PIXEL_ID in Render if it ever changes.
const META = process.env.NEXT_PUBLIC_META_PIXEL_ID || '1012608588376068';
const TIKTOK = process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID;
// Google Ads global site tag, needed for conversion attribution (it sets the
// _gcl click cookie). This said AW-18210986525, which is the account Shopify's
// Google channel created and which runs no campaigns. The live account, and the
// one the labels in lib/analytics now belong to, is AW-18408760902.
const GOOGLE_ADS = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID || 'AW-18408760902';
// Optional second Google Ads tag, derived from a purchase send_to in env. The
// account that used this (699-437-8305) was cancelled on 2026-11-29, so it is
// empty unless a new one is configured.
const GOOGLE_ADS_B = (process.env.NEXT_PUBLIC_GADS_PURCHASE_SEND_TO_B || '').split('/')[0];

export function MarketingPixels() {
  return (
    <>
      {META && (
        <Script
          id="meta-pixel"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            // First: adopt Meta's browser/click ids handed over from the
            // storefront (?fbp= / ?fbc=) so the checkout domain's pixel is the
            // same browser to Meta. Overwrites: the storefront's ids belong to
            // this journey (the ad click), a stale checkout-domain one does not.
            __html: `(function(){try{var q=new URLSearchParams(location.search);[['fbp','_fbp'],['fbc','_fbc']].forEach(function(p){var v=q.get(p[0]);if(v&&/^fb\\.[0-9]\\.[0-9]+\\.[\\w.-]+$/.test(v)){var h=location.hostname,d=/^[0-9.]+$|^localhost$/.test(h)?'':';domain=.'+h.split('.').slice(-2).join('.');document.cookie=p[1]+'='+v+';path=/'+d+';max-age=7776000;SameSite=Lax;Secure';}});}catch(e){}})();!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${META}');fbq('track','PageView');`,
          }}
        />
      )}
      {TIKTOK && (
        <Script
          id="tiktok-pixel"
          strategy="lazyOnload"
          dangerouslySetInnerHTML={{
            __html: `!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=d.createElement("script");n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=d.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};ttq.load('${TIKTOK}');ttq.page();}(window,document,'ttq');`,
          }}
        />
      )}
      {GOOGLE_ADS && (
        <>
          <Script
            id="gads-lib"
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS}`}
          />
          <Script
            id="gads-init"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              // Idempotent with lib/analytics gtagQueue(), which may already have
              // queued js/config plus a conversion before this runs.
              __html: `window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){dataLayer.push(arguments);};if(!window.__meritGtagInit){window.__meritGtagInit=true;gtag('set','linker',{accept_incoming:true,domains:['meritsciences.com','meritcheckout.com']});gtag('js',new Date());gtag('config','${GOOGLE_ADS}');${GOOGLE_ADS_B ? `gtag('config','${GOOGLE_ADS_B}');` : ''}}`,
            }}
          />
        </>
      )}
    </>
  );
}
