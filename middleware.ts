import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  ATTR_COOKIE,
  ATTR_COOKIE_MAX_AGE,
  buildAttribution,
  buildDirectAttribution,
  decodeAttrCookie,
  isDirectOnly,
  buildInAppAttribution,
  encodeAttrCookie,
  hasAttributionParams,
  inAppSource,
  isExternalReferrer,
} from '@/lib/attribution';
import {
  isCheckoutHostname,
  isPaymentPath,
  isSupplyPath,
  checkoutOrigin,
} from '@/lib/checkout-domain';
import { isRetiredNamePath, legacyPathTarget } from '@/lib/legacy-domain';
import { normalizeClickGoId } from '@/lib/clickgo';
import { WELCOME_CODE, WELCOME_COOKIE, WELCOME_COOKIE_MAX_AGE, REFERRED_COOKIE } from '@/lib/welcome-offer';

/**
 * Affiliate click tracking.
 *
 * When any storefront URL is hit with `?ref=SLUG`:
 *   1. Validate the slug format (don't trust URLs)
 *   2. Set the `merit_ref` cookie (30-day TTL, HttpOnly, SameSite=Lax)
 *   3. Fire-and-forget POST to /api/affiliate/track-click to log the
 *      click row in Postgres (for stats + fraud detection)
 *   4. Redirect (307) to the same URL without the `?ref=` param
 *
 * The cookie value is the slug (not the affiliate.id) so we can attribute
 * at checkout with one Prisma lookup. The cookie is HttpOnly to protect
 * against XSS-driven re-attribution.
 *
 * After the cookie is set, every subsequent storefront request from this
 * browser carries the affiliate context for the next 30 days — without
 * needing the middleware to run again.
 */

const COOKIE_NAME = 'merit_ref';
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

// Slug format must match what we enforce at sign-up:
//   lowercase alphanumeric + hyphen, 3-30 chars, must start/end alphanumeric.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])?$/;

// Clean-room ad-gate domain(s). Traffic on these hosts NEVER reaches the catalog:
// every page path is rewritten to the static /gate.html email wall, so Meta's
// crawler hitting the ad's destination can't surface a single compound name. The
// real store stays on meritsciences.com. Set GATE_HOST (comma-separated) in
// Render to the clean ad domain(s) — e.g. a fresh Cloudflare domain pointed at
// Render. Deliberately NOT the onrender URL: it shares the store's backend and
// reads as "merit-sciences" — the gate belongs on a clean, separate domain.
const GATE_HOSTS = (process.env.GATE_HOST || 'trymerit.co')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

// Landing host: shop.meritsciences.com, served by this same app.
//
// It exists to host ONE page. Everything else on it 308s to the canonical
// store, because a second host serving the whole catalog is a duplicate copy
// of every product page and splits their ranking. SHOP_LANDING_PATH is the
// route served at shop.meritsciences.com/; while it is null the host is
// parked and "/" redirects too, so the DNS record can go live before the page
// exists without exposing anything.
const SHOP_HOSTS = ['shop.meritsciences.com'];
const SHOP_LANDING_PATH: string | null = '/lp-shop';

function isShopHost(host: string): boolean {
  return SHOP_HOSTS.includes(host.toLowerCase().split(':')[0]);
}

// Attribution and affiliate cookies are scoped to the parent domain so a click
// captured on shop.meritsciences.com is still there when the buyer reaches the
// store on meritsciences.com. Host-only cookies stay on the host that set them,
// so every paid click routed through a subdomain would lose its source.
// (meritcheckout.com is a different site entirely; the handoff carries these
// across that boundary, not the cookie.)
const COOKIE_PARENT = 'meritsciences.com';
function sharedCookieDomain(host: string): string | undefined {
  const h = host.toLowerCase().split(':')[0];
  return h === COOKIE_PARENT || h.endsWith(`.${COOKIE_PARENT}`) ? `.${COOKIE_PARENT}` : undefined;
}

// Readable "1" alongside the HttpOnly merit_ref, same lifetime and domain.
function setReferredFlag(res: NextResponse, host: string): void {
  res.cookies.set(REFERRED_COOKIE, '1', {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
    domain: sharedCookieDomain(host),
  });
}

function isGateHost(host: string): boolean {
  const h = host.toLowerCase().split(':')[0]; // strip any port
  return GATE_HOSTS.some((g) => h === g || h === `www.${g}`);
}

// ── Split checkout domain (PayPal requirement) ─────────────────────────────
// The checkout host is a PAYMENT SURFACE ONLY. Without this fence the new
// domain serves the entire storefront — a second indexable copy of the store,
// with the catalog sitting on the domain PayPal is watching.
//
// Armed by CHECKOUT_HOST (or derived from CHECKOUT_ORIGIN). See
// lib/checkout-domain.ts for why those are two separate switches.

// Paid-platform ad/link crawlers (Meta + ByteDance/TikTok). When reviewing an
// ad they crawl its destination — and would otherwise reach the compound
// catalog on meritsciences.com and reject the ad under the drug policy. We
// rewrite them to the clean /access gate on any non-clean path (below).
// Deliberately UA-specific: real browsers (incl. the TikTok in-app webview) and
// Google/Bing are NOT matched, so the site stays fully indexable for SEO.
const AD_CRAWLER_RE =
  /facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|facebookbot|facebot|bytespider/i;

// Paths that are already compliant (chrome-stripped, no compounds) — a crawler
// may see these as-is so it can validate an ad's actual destination.
function isCleanPath(p: string): boolean {
  return p === '/access' || p.startsWith('/access/') || p === '/lp' || p.startsWith('/lp/');
}

export async function middleware(req: NextRequest) {
  const reqHostLegacy = (req.headers.get('host') || '').toLowerCase().split(':')[0];
  // ── Stripe payment APIs are checkout-domain ONLY ───────────────────────
  // The pages that mount Stripe.js are already fenced (/checkout bridge,
  // /card 308, /pay redirect) — this closes the API layer underneath them, so
  // even a future page mistake can't START a payment from the storefront
  // origin. Same dead-end treatment as the page fences: a 404, never a
  // redirect that names the other domain.
  //
  // MUST run before the canonical-host redirect: /api/stripe/webhook has to
  // answer on EVERY host (Stripe delivers to whatever URL is configured and
  // does not follow redirects), and /api was historically excluded from the
  // matcher entirely for the same reason.
  {
    const p = req.nextUrl.pathname;
    if (p.startsWith('/api/')) {
      const host = (req.headers.get('host') || '').toLowerCase().split(':')[0];
      const isStripeSurfaceApi =
        (p.startsWith('/api/stripe/') && p !== '/api/stripe/webhook') ||
        p === '/api/practitioner/card/setup-intent' ||
        p === '/api/practitioner/card/save';
      if (isStripeSurfaceApi && checkoutOrigin() && !isCheckoutHostname(host)) {
        return new NextResponse('Not found', {
          status: 404,
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'x-robots-tag': 'noindex, nofollow, noarchive',
          },
        });
      }
      // API requests never run the page logic below (cookies, fences, gates).
      return NextResponse.next();
    }
  }

  // ── Legacy domain: meritpeptides.com → meritsciences.com ───────────────
  // The Shopify-era domain carries every pre-rebrand backlink and citation.
  // PER-URL 301s (not a blanket homepage redirect, which Google reads as a
  // soft-404 and largely refuses to pass signal through). Runs before every
  // other rule so no legacy request can be swallowed by another fence.
  if (reqHostLegacy === 'meritpeptides.com' || reqHostLegacy === 'www.meritpeptides.com') {
    const target = new URL(req.nextUrl.toString());
    target.protocol = 'https:';
    target.host = 'meritsciences.com';
    target.port = '';
    target.pathname = legacyPathTarget(req.nextUrl.pathname);
    return NextResponse.redirect(target, 301);
  }

  // ── Canonical-host redirect: onrender.com → meritsciences.com ──────────
  // The Render subdomain serves the same app and was getting indexed as a
  // duplicate site, splitting SEO authority. 301 every page request to the
  // canonical domain (path + query preserved). /api/* is excluded by the
  // matcher, so ShipStation/PayPal/cron integrations pointed at the onrender
  // URL keep working — and the Render health probe lives at /api/health.
  const reqHost = (req.headers.get('host') || '').toLowerCase().split(':')[0];
  if (reqHost === 'merit-sciences.onrender.com') {
    const canonical = req.nextUrl.clone();
    canonical.protocol = 'https:';
    canonical.host = 'meritsciences.com';
    canonical.port = '';
    return NextResponse.redirect(canonical, 301);
  }

  // ── Split checkout domain: payment paths only ──────────────────────────
  // Anything else that lands here (crawler, stray link, someone typing the
  // bare domain) goes back to the storefront, so the checkout host never
  // exposes catalog content and can't be indexed as a duplicate store.
  if (isCheckoutHostname(reqHost)) {
    // Root → the supply storefront home. Rewritten (not redirected) so the URL
    // stays meritcheckout.com/ and nothing points elsewhere. It can't live at
    // app/(pay)/page.tsx because the storefront homepage owns "/".
    if (req.nextUrl.pathname === '/') {
      const home = req.nextUrl.clone();
      // Always /supply. That page renders the storefront when a catalog exists
      // and the payment landing when it doesn't — the decision belongs with the
      // data, not with an env var somebody has to remember to flip.
      home.pathname = '/supply';
      return NextResponse.rewrite(home);
    }
    if (!isPaymentPath(req.nextUrl.pathname) && !isSupplyPath(req.nextUrl.pathname)) {
      // DEAD-END, not a redirect home.
      //
      // This used to 301 to meritsciences.com, which defeated the point: a
      // crawler (or anyone) hitting any path here was handed the storefront
      // address, making the association machine-discoverable from the payment
      // domain itself. The checkout host must terminate — it never names or
      // points at the store.
      return new NextResponse('Not found', {
        status: 404,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'x-robots-tag': 'noindex, nofollow, noarchive',
          'referrer-policy': 'no-referrer',
        },
      });
    }
    // Payment path — serve it, and skip the affiliate/attribution cookie
    // logic below: those cookies belong to the storefront origin and are
    // carried across by the handoff row instead (lib/checkout-handoff.ts).
    return NextResponse.next();
  }

  // ── Supply line is checkout-domain ONLY ────────────────────────────────
  // The mirror of the fence above. Route groups isolate layouts, not hosts, so
  // app/(pay)/shop/... would otherwise answer on meritsciences.com too and put
  // a clinic wound-care catalog on the peptide brand. Same dead-end treatment:
  // no redirect, because a redirect would name the other domain.
  if (isSupplyPath(req.nextUrl.pathname)) {
    return new NextResponse('Not found', {
      status: 404,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'x-robots-tag': 'noindex, nofollow, noarchive',
      },
    });
  }

  // ── Clean-room gate domain (e.g. trymerit.co) ──────────────────────────
  // Serve the static email wall for EVERY page path on this host. /api/* and
  // dotted asset paths (incl. /gate.html itself) are excluded by the matcher,
  // so the form POST → /api/gate-enter and the asset itself pass through.
  if (isGateHost(req.headers.get('host') || '')) {
    const gateUrl = req.nextUrl.clone();
    gateUrl.pathname = '/gate.html';
    return NextResponse.rewrite(gateUrl);
  }

  // ── Block paid-platform crawlers from the catalog (SEO-safe) ───────────
  // A Meta/ByteDance crawler on any non-clean path is served the chrome-stripped
  // /access gate instead of the real page, so it can never surface a compound —
  // no matter which URL it tries. Real users and Google/Bing are never matched,
  // so meritsciences.com stays fully indexable.
  if (AD_CRAWLER_RE.test(req.headers.get('user-agent') || '') && !isCleanPath(req.nextUrl.pathname)) {
    const gate = req.nextUrl.clone();
    gate.pathname = '/access';
    gate.search = '';
    return NextResponse.rewrite(gate);
  }

  const { searchParams, pathname } = req.nextUrl;

  // ── Retired product names → /catalog ───────────────────────────────────
  // Old RT3/TZ2 URLs are still linked and still cited by AI assistants. They
  // go to the catalog, query string intact so the visit is still attributed.
  if (isRetiredNamePath(pathname)) {
    const catalog = req.nextUrl.clone();
    catalog.pathname = '/catalog';
    return NextResponse.redirect(catalog, 308);
  }

  // ── First-touch traffic attribution → merit_attr cookie ────────────────
  // If this landing carries UTMs / a paid-click id OR arrived from an
  // external site (Google, ChatGPT, Reddit…) and attribution isn't already
  // locked, stamp a first-touch cookie. Checkout reads it and writes an
  // OrderAttribution row keyed by the processor order id.
  //
  // The external-referrer clause was added 2026-08-24: requiring UTMs meant
  // only paid clicks were ever attributed, and Merit's converting channels
  // (organic + AI assistants) carry no UTMs — 172 of the first 175 paid
  // orders had no attribution row.
  //
  // No params and no referrer: if an app's built-in browser opened the page
  // (Instagram, TikTok, the Google app…) its user agent still names the app.
  // A direct-only stamp (typed URL, no referrer) is the one kind of first
  // touch a later tagged or referred visit may replace: it records that the
  // visit happened, not where it came from.
  const existingAttr = decodeAttrCookie(req.cookies.get(ATTR_COOKIE)?.value);
  const hasAttrCookie = !!existingAttr && !isDirectOnly(existingAttr);
  const referer = req.headers.get('referer');
  const inApp = !referer ? inAppSource(req.headers.get('user-agent')) : null;
  const attrValue = hasAttrCookie
    ? null
    : hasAttributionParams(searchParams) || isExternalReferrer(referer)
      ? encodeAttrCookie(buildAttribution(searchParams, referer, pathname, Date.now()))
      : inApp
        ? encodeAttrCookie(buildInAppAttribution(inApp, pathname, Date.now()))
        : existingAttr || referer
          ? null // already stamped direct, or an internal hop: nothing new to say
          : encodeAttrCookie(buildDirectAttribution(pathname, Date.now()));
  const withAttr = (res: NextResponse): NextResponse => {
    // Backfill the readable referral flag for visitors who got merit_ref
    // before the flag existed, so the welcome offer hides for them too.
    if (req.cookies.get(COOKIE_NAME) && !req.cookies.get(REFERRED_COOKIE)) {
      setReferredFlag(res, reqHost);
    }
    if (attrValue) {
      res.cookies.set(ATTR_COOKIE, attrValue, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: ATTR_COOKIE_MAX_AGE,
        domain: sharedCookieDomain(reqHost),
      });
    }
    return res;
  };

  // ── Landing host: shop.meritsciences.com ───────────────────────────────
  // Runs after the ad-crawler fence on purpose: Meta and TikTok crawlers get
  // the /access gate here exactly as they do on the store. Whether a given
  // landing page should be shown to them is decided when that page exists.
  if (isShopHost(reqHost)) {
    // Landing on the ad host IS the offer. Stamp the welcome code as a cookie
    // on the parent domain so it follows the visitor to the store whatever
    // they click, and the store applies it without them typing anything.
    // Readable by JS on purpose: it is a promo code, not a secret, and the
    // store's client-side capture copies it into the slot checkout reads.
    // A visitor on the ad vendor's (BHS) click gets no welcome code: their rep
    // earns a first-order commission and the two offers don't stack.
    const sp = req.nextUrl.searchParams;
    const vendorClick =
      !!req.cookies.get('_cg_click') ||
      [sp.get('clickid'), sp.get('click_id'), sp.get('uid')].some((v) => !!normalizeClickGoId(v));
    const withWelcome = (res: NextResponse): NextResponse => {
      // Same for an affiliate visitor: they get the affiliate's code instead.
      const referred = !!req.cookies.get(COOKIE_NAME);
      if (!req.cookies.get(WELCOME_COOKIE) && !vendorClick && !referred) {
        res.cookies.set(WELCOME_COOKIE, WELCOME_CODE, {
          httpOnly: false,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: WELCOME_COOKIE_MAX_AGE,
          domain: sharedCookieDomain(reqHost),
        });
      }
      return withAttr(res);
    };
    // An affiliate link can land here too. Let the ?ref= handler below stamp
    // the cookie and bounce to the clean URL; that request comes back through.
    const refSlug = (searchParams.get('ref') || '').trim().toLowerCase();
    if (!(refSlug && SLUG_RE.test(refSlug))) {
      // The lander's copy promises the welcome offer. An affiliate's visitor
      // (merit_ref already stamped) never sees it: they go to the store, where
      // every offer surface checks the referral cookie.
      if (pathname === '/' && req.cookies.get(COOKIE_NAME)) {
        const store = req.nextUrl.clone();
        store.protocol = 'https:';
        store.host = 'meritsciences.com';
        store.port = '';
        store.pathname = '/catalog';
        return withAttr(NextResponse.redirect(store, 307));
      }
      if (pathname === '/' && SHOP_LANDING_PATH) {
        const landing = req.nextUrl.clone();
        landing.pathname = SHOP_LANDING_PATH;
        const res = NextResponse.rewrite(landing);
        // The landing duplicates store content; the store is the page to rank.
        res.headers.set('X-Robots-Tag', 'noindex, follow');
        return withWelcome(res);
      }
      // Everything else, and "/" while parked, lives on the store. Path and
      // query survive, so a gclid or UTM on a shop link still arrives; the
      // cookies are stamped on this response as well, domain-wide.
      const store = req.nextUrl.clone();
      store.protocol = 'https:';
      store.host = 'meritsciences.com';
      store.port = '';
      return withWelcome(NextResponse.redirect(store, 308));
    }
  }

  // ── /card is checkout-domain ONLY ───────────────────────────────────────
  // The page loads Stripe Elements, so whichever host serves it is a host
  // Stripe sees. The whole point of the split domain is that meritsciences.com
  // is never that host. The portal already links straight to the checkout
  // origin, so nobody should arrive here — this is the fence for when someone
  // does, by typing it or following a stale link.
  if (pathname === '/card' && checkoutOrigin() && !isCheckoutHostname(reqHost)) {
    const target = new URL(`${checkoutOrigin()}/card`);
    const t = searchParams.get('t');
    if (t) target.searchParams.set('t', t);
    const res = NextResponse.redirect(target, 308);
    res.headers.set('Referrer-Policy', 'no-referrer');
    return res;
  }

  // ── Bridge page: suppress the Referer on the hop to the checkout domain ──
  // /checkout on the STOREFRONT renders CheckoutBridge, which forwards to the
  // checkout domain. Sending this header lets the bridge use
  // location.replace() — which leaves NO history entry, so Back from checkout
  // returns the buyer to the product page instead of hitting the bridge and
  // being auto-forwarded again (a trap: they could never get back to the
  // store) — while still leaking no referrer.
  if (pathname === '/checkout' && checkoutOrigin() && !isCheckoutHostname(reqHost)) {
    const res = NextResponse.next();
    res.headers.set('Referrer-Policy', 'no-referrer');
    return withAttr(res);
  }

  const ref = searchParams.get('ref');

  // Pass through if no ?ref= param. (The vast majority of requests.)
  if (!ref) return withAttr(NextResponse.next());

  // Normalize + validate. Bad slugs just pass through — we don't want to
  // surface "invalid ref" errors to the user.
  const slug = ref.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return withAttr(NextResponse.next());

  // Build the redirect URL without the ?ref= param. Any other query
  // params (utm_*, etc.) are preserved.
  const cleanUrl = req.nextUrl.clone();
  cleanUrl.searchParams.delete('ref');

  // 307 preserves the request method (matters for any POST-with-ref edge
  // case) and is the correct status for "redirect, but this is the same
  // resource you wanted, just at a cleaner URL."
  const response = NextResponse.redirect(cleanUrl, 307);

  response.cookies.set(COOKIE_NAME, slug, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
    domain: sharedCookieDomain(reqHost),
  });

  setReferredFlag(response, reqHost);

  // Click log. Awaited with a short timeout: an un-awaited fetch is dropped
  // when middleware returns, which is why no click was ever recorded. A
  // failure or timeout still lets the redirect through with the cookie set.
  // Cookie = source of truth for attribution; click log is for stats only.
  const ipHeader = req.headers.get('x-forwarded-for');
  const ipAddress = ipHeader ? ipHeader.split(',')[0].trim() : null;
  // Self-hosted behind Caddy: call the app directly, not back through the
  // public hostname (nextUrl.origin there is http://, which Caddy bounces).
  const internalOrigin = process.env.PORT
    ? `http://127.0.0.1:${process.env.PORT}`
    : req.nextUrl.origin;
  try {
    await fetch(new URL('/api/affiliate/track-click', internalOrigin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug,
        ipAddress,
        userAgent:   req.headers.get('user-agent'),
        referrer:    req.headers.get('referer'),
        landingPath: pathname,
      }),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // Never block the user redirect on logging
  }

  return withAttr(response);
}

export const config = {
  // Match all storefront paths. Skip Next internals, static assets, and
  // /api/* routes (the track-click route would otherwise self-loop).
  matcher: [
    '/((?!api|_next/static|_next/image|favicon|robots\\.txt|sitemap\\.xml|.*\\..*).*)',
    // Explicitly matched so the checkout-domain fence can 404 them. They are
    // excluded from the pattern above (it skips any dotted path), which meant
    // meritcheckout.com/sitemap.xml served the FULL storefront sitemap —
    // every product URL — straight off the payment domain. Same for
    // robots.txt and llms.txt, which enumerate the library.
    // On the storefront these fall through untouched.
    '/sitemap.xml',
    '/robots.txt',
    '/llms.txt',
    // Stripe payment APIs — matched so the top-of-middleware host fence can
    // refuse them off the checkout domain. All other /api/* stays excluded.
    '/api/stripe/:path*',
    '/api/practitioner/card/setup-intent',
    '/api/practitioner/card/save',
  ],
};
