// First-party traffic attribution.
//
// Captured on the FIRST ad-tagged landing (middleware sets the `merit_attr`
// cookie, first-touch — we don't overwrite), then attached to each order at
// checkout (create-order writes an OrderAttribution row keyed by the PayPal
// order id). Powers per-order source tracking + revenue-by-channel for ROAS.
//
// First-touch (not last) is deliberate: the funnel is ad → /access → email →
// catalog-via-email → purchase (often a later, "direct" session). The ad that
// ACQUIRED the visitor should get the credit, so we lock attribution on the
// first paid/tagged touch and carry it through.

export const ATTR_COOKIE = 'merit_attr';
export const ATTR_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

export type Attribution = {
  source?: string | null; // utm_source — meta, tiktok, google, ig, affiliate…
  medium?: string | null; // utm_medium — cpc, paid_social, email, organic…
  campaign?: string | null; // utm_campaign
  content?: string | null; // utm_content — ad / creative id
  term?: string | null; // utm_term
  clickId?: string | null; // fbclid / ttclid / gclid (platform click id)
  clickIdKey?: string | null; // the param it arrived on: gclid, gbraid, wbraid…
  referrer?: string | null; // referring host at first touch
  landing?: string | null; // first landing path
  ts?: number; // first-touch timestamp (ms)
  direct?: boolean; // first visit carried no params, no referrer, no app UA
};

/**
 * A first touch that told us nothing about the source: typed URL, bookmark,
 * a stripped referrer. Recorded (2026-11-30) so a "direct" order is a
 * measured fact with a landing path and a timestamp, not a missing row; 54 of
 * the 83 paid orders in the prior 30 days had no attribution row at all and
 * the report could only call them "untracked". A later tagged or referred
 * visit still overwrites it (see middleware), so paid first touch keeps its
 * credit.
 */
export function buildDirectAttribution(pathname: string, nowMs: number): Attribution {
  return { source: null, referrer: null, landing: clip(pathname, 200), ts: nowMs, direct: true };
}

export function isDirectOnly(a: Attribution | null | undefined): boolean {
  return !!a && !a.source && !a.referrer && !a.clickId;
}

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
/** Platform click-id params. Exported so anything that needs to recognise a
 *  paid click (without treating organic UTM traffic as paid) can match this
 *  list instead of keeping a second, driftable copy. */
export const CLICK_ID_KEYS = ['fbclid', 'ttclid', 'gclid', 'gbraid', 'wbraid', 'msclkid'];

export function hasAttributionParams(sp: URLSearchParams): boolean {
  return UTM_KEYS.some((k) => sp.has(k)) || CLICK_ID_KEYS.some((k) => sp.has(k));
}

// Own properties — a hop between these is navigation, not acquisition.
const INTERNAL_HOSTS = /(^|\.)meritsciences\.com$|(^|\.)meritcheckout\.com$|(^|\.)onrender\.com$|(^|\.)trymerit\.co$|^localhost$/i;
// Tools that bounce people back to the site without being how they found it:
// Stripe Connect onboarding returns affiliates to /affiliate/dashboard, and
// Google Tag Assistant is us testing tags. Both were stamping first touch.
const NON_ACQUISITION_HOSTS = /(^|\.)stripe\.com$|^tagassistant\.google\.com$/i;

/**
 * True when the request arrived from somewhere that tells us something —
 * an external site (Google, ChatGPT, Reddit, a blog) rather than our own
 * pages or an empty referrer.
 *
 * This exists because the first-touch stamp originally required UTM/click-id
 * params, which only paid traffic carries. Organic and AI-assistant arrivals
 * — the channels that actually convert for Merit — landed with a referrer
 * and nothing else, so 172 of the first 175 paid orders had no attribution
 * at all. Referrer-only first touch closes that hole.
 */
export function isExternalReferrer(referer: string | null): boolean {
  if (!referer) return false;
  try {
    const host = new URL(referer).hostname;
    return !!host && !INTERNAL_HOSTS.test(host) && !NON_ACQUISITION_HOSTS.test(host);
  } catch {
    return false;
  }
}

/**
 * The app whose built-in browser opened the page, from its user agent.
 * In-app browsers send no referrer, so a tap on a link in an Instagram bio, a
 * TikTok comment or the Google app used to land as a black hole. Only apps
 * that announce themselves in the UA are listed; Reddit, Gmail and Messages
 * open links in a plain Safari/Chrome view and stay undetectable.
 */
export function inAppSource(ua: string | null): string | null {
  if (!ua) return null;
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS|\[FB/i.test(ua)) return 'facebook';
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'tiktok';
  if (/Snapchat/i.test(ua)) return 'snapchat';
  if (/LinkedInApp/i.test(ua)) return 'linkedin';
  if (/Pinterest/i.test(ua)) return 'pinterest';
  if (/Twitter/i.test(ua)) return 'x';
  if (/\bGSA\/\d/.test(ua)) return 'google-app';
  return null;
}

export function buildInAppAttribution(app: string, pathname: string, nowMs: number): Attribution {
  return { source: app, medium: 'in-app', landing: clip(pathname, 200), ts: nowMs };
}

function clip(v: string | null, n = 120): string | null {
  if (!v) return null;
  const s = v.trim();
  return s ? s.slice(0, n) : null;
}

function refererHost(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname.replace(/^www\./, '').slice(0, 120);
  } catch {
    return null;
  }
}

export function buildAttribution(
  sp: URLSearchParams,
  referer: string | null,
  pathname: string,
  nowMs: number,
): Attribution {
  const clickIdKey = CLICK_ID_KEYS.find((k) => sp.get(k)) ?? null;
  const clickId = clickIdKey ? sp.get(clickIdKey) : null;
  // Infer source from the click id when utm_source is absent (a raw fbclid
  // with no UTMs still tells us it's a Meta click).
  let source = clip(sp.get('utm_source'));
  if (!source && clickId) {
    if (sp.has('fbclid')) source = 'meta';
    else if (sp.has('ttclid')) source = 'tiktok';
    else if (sp.has('gclid') || sp.has('gbraid') || sp.has('wbraid')) source = 'google';
    else if (sp.has('msclkid')) source = 'bing';
  }
  return {
    source,
    medium: clip(sp.get('utm_medium')),
    campaign: clip(sp.get('utm_campaign')),
    content: clip(sp.get('utm_content')),
    term: clip(sp.get('utm_term')),
    clickId: clip(clickId, 255),
    clickIdKey,
    referrer: refererHost(referer),
    landing: clip(pathname, 200),
    ts: nowMs,
  };
}

/**
 * The OrderAttribution fields for an order, or null when there is nothing to
 * record. A vendor (ClickGo/BHS) click is the order's source outright: the
 * vendor's rep is paid on it, so it outranks whatever first touch the cookie
 * holds.
 */
export function orderAttributionFields(attr: Attribution | null, clickGoId: string | null) {
  if (clickGoId) {
    return {
      source: 'bhs',
      medium: 'vendor',
      campaign: attr?.campaign ?? null,
      content: attr?.content ?? null,
      term: attr?.term ?? null,
      clickId: clickGoId,
      referrer: attr?.referrer ?? null,
      landing: attr?.landing ?? null,
    };
  }
  if (!attr) return null;
  if (!(attr.source || attr.referrer || attr.clickId)) {
    // A recorded direct first touch: keep the landing page and say so.
    if (!attr.direct) return null;
    return {
      source: 'direct',
      medium: 'none',
      campaign: null,
      content: null,
      term: null,
      clickId: null,
      referrer: null,
      landing: attr.landing ?? null,
    };
  }
  return {
    source: attr.source ?? null,
    medium: attr.medium ?? null,
    campaign: attr.campaign ?? null,
    content: attr.content ?? null,
    term: attr.term ?? null,
    clickId: attr.clickId ?? null,
    referrer: attr.referrer ?? null,
    landing: attr.landing ?? null,
  };
}

/**
 * The Google click id and the parameter it must travel under. Google matches
 * a sale to an ad click only when the id comes back under its own name:
 * iPhone traffic arrives with `gbraid`/`wbraid`, not `gclid`, and a gbraid
 * handed over as `gclid=` matches nothing (the 2026-10-21 cmpd-test-b order
 * was lost that way). Cookies written before clickIdKey existed are inferred
 * from the value: gbraid/wbraid ids start "0AAAAA", gclids never do.
 */
export function googleClickParam(a: Attribution | null): { key: 'gclid' | 'gbraid' | 'wbraid'; value: string } | null {
  if (!a?.clickId || (a.source ?? '').toLowerCase() !== 'google') return null;
  const k = a.clickIdKey;
  if (k === 'gclid' || k === 'gbraid' || k === 'wbraid') return { key: k, value: a.clickId };
  if (k) return null; // a non-Google id on a google-sourced visit: never hand it to Google
  return { key: a.clickId.startsWith('0AAAAA') ? 'gbraid' : 'gclid', value: a.clickId };
}

export function encodeAttrCookie(a: Attribution): string {
  return encodeURIComponent(JSON.stringify(a));
}

export function decodeAttrCookie(value: string | undefined | null): Attribution | null {
  if (!value) return null;
  // Robust to 0–2 layers of URL-encoding: our encode adds one, the cookie
  // serializer may add another, and runtimes differ on whether `.value` is
  // already decoded on read. Peel until it parses as JSON.
  let v = value;
  for (let i = 0; i < 3; i++) {
    try {
      const obj = JSON.parse(v);
      if (obj && typeof obj === 'object') return obj as Attribution;
    } catch {
      /* not JSON at this layer — peel one more below */
    }
    let dec: string;
    try {
      dec = decodeURIComponent(v);
    } catch {
      break;
    }
    if (dec === v) break;
    v = dec;
  }
  return null;
}
