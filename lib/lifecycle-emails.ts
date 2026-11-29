/**
 * Merit's consumer emails, as pure render functions.
 *
 *   NEW SIGNUP      5 emails over 14 days   signupWelcome → signupLastNote
 *   NURTURE         2 emails, day 21 and 28 nurtureReliable, nurturePick
 *   ABANDONED CART  3 emails over 3 days    cartSaved → cartNext → cartLastNote
 *   THE ORDER       3 emails                orderReceipt (paid), orderShipped (label
 *                                           prints), orderDelivered (thank-you code)
 *   POST-PURCHASE   4 emails over 90 days  
 *                                           orderReorder (day 20), orderPairs (42),
 *                                           orderReady (60), orderLastNote (90)
 *   SALE            4 emails over 8 days    saleLaunch → saleLastDay
 *
 * Copy rules these follow (do not relax without asking Parker):
 *   · A headline with some life in it, then plain facts. Positive, never a
 *     dig at anyone else, never a scold.
 *   · Lead with price, speed of delivery and reliability (Parker, 2026-11-29).
 *     Lab testing gets a line where it helps, never the headline.
 *   · No preparation, reconstitution or dosing content. Research use only.
 *   · No "pharmacy" or grade framing. No invented deadlines: the welcome
 *     code has none, and a sale names its real end date.
 *   · Every fact matches the published policies: carrier handoff in 1 to 2
 *     business days, tracked (never name the carrier), free standard
 *     shipping at $300, replace or refund within 7 days of delivery.
 *
 * Each function returns { subject, preheader, html, text }. The headline of
 * each email lives in its art (public/brand/email/art-*.jpg) and in the alt.
 */
import { WELCOME_PCT } from './welcome-offer';
import { wrapLifecycleEmail, kit, THEMES, money, esc, SITE, type ItemRow, type Card, type LabRow } from './lifecycle-email-shell';

// Mirrors FREE_SHIPPING_CENTS_THRESHOLD in lib/checkout-pricing.ts (server-only).
const FREE_SHIP_CENTS = 30_000;
// Mirrors FLAT_SHIPPING_CENTS there.
const FLAT_SHIP_CENTS = 999;

const CATALOG = `${SITE}/catalog`;
const COA = `${SITE}/coa`;
const RETURNS = `${SITE}/returns`;
const STRIP = '/brand/email/strip-';

/** Carry the code on the link so checkout applies it without typing. */
const withCode = (base: string, code: string) => `${base}${base.includes('?') ? '&' : '?'}code=${encodeURIComponent(code)}`;

export type Rendered = { subject: string; preheader: string; html: string; text: string };

const SIGNUP_REASON = 'You are getting this because you signed up at meritsciences.com.';
const CART_REASON = 'You are getting this because you started an order at meritsciences.com.';
const ORDER_REASON = 'You are getting this because you ordered from Merit Sciences.';
const SALE_REASON = 'You are getting this because you signed up or ordered at meritsciences.com.';
const SIGN = `\n\nMerit Sciences\nFor research use only. Not for human or veterinary use.`;

const THE_BASICS: [string, string][] = [
  ['1 to 2', 'business days to ship'],
  ['$9.99', 'flat shipping, free at $300'],
  ['Tracked', 'from our door to yours'],
];

/* ════════════════════════════════════════════════════════════════════════
   1 · NEW SIGNUP  (cobalt)
   ════════════════════════════════════════════════════════════════════════ */

export type SignupData = { code: string; unsubscribeUrl?: string };

/** Sent the moment someone signs up. */
export function signupWelcome(d: SignupData): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const subject = `Well, hello. Here's ${WELCOME_PCT}% off.`;
  const preheader = 'Your code is inside, and the button applies it at checkout.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'Well, hello.', tone: `Here&rsquo;s ${WELCOME_PCT}% off.`, sub: 'Your first order, with the code already applied.', cta: { label: `Shop with ${WELCOME_PCT}% off`, href: shop }, img: { src: `${STRIP}s1.jpg`, alt: 'A Merit vial' }, href: shop },
      body:
        k.sec(
          k.lede(`You are on the list, and ${WELCOME_PCT}% off your first order is yours.`) +
            k.p('Tap the button and the code goes to checkout with you. You do not have to type it.') +
            k.coupon(d.code, WELCOME_PCT, 'Good on your first order. It does not expire.') +
            k.button(`Shop with ${WELCOME_PCT}% off`, shop),
        ) +
        k.stats(THE_BASICS) +
        k.sec(k.p('A question before you order? Reply to this email. A person answers.'), undefined, '28px 40px 20px'),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `Well, hello. You are on the list, and ${WELCOME_PCT}% off your first order is yours.

Code: ${d.code}. This link applies it for you:
${shop}

Ships in 1 to 2 business days. Shipping is a flat $9.99, free at $300.

A question before you order? Reply to this email. A person answers.${SIGN}`,
  };
}

/** The price per vial for a single, a 3-pack and a 6-pack. Mirrors deriveBundles(). */
function packLadder(k: ReturnType<typeof kit>, x: LineupProduct): string {
  const each3 = Math.round(x.priceCents * 0.95);
  const each6 = Math.round(x.priceCents * 0.9);
  return k.ladder([
    { label: 'Single', note: 'One vial', each: money(x.priceCents) },
    { label: '3-Pack', note: 'Three vials, 5% off', each: money(each3) },
    { label: '6-Pack', note: `Six vials, 10% off. You keep ${money((x.priceCents - each6) * 6)}.`, each: money(each6), best: true },
  ]);
}

/** Day 2. Price: the three ways an order costs less. */
export function signupPricing(d: SignupData & { product?: LineupProduct | null }): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const subject = 'Three ways to pay less';
  const preheader = `Your ${WELCOME_PCT}% code, pack pricing, and free shipping at $300.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'Three ways', tone: 'to pay less.', sub: 'Your code is only the first one.', cta: { label: `Shop with ${WELCOME_PCT}% off`, href: shop }, img: { src: `${STRIP}s2.jpg`, alt: 'Rows of Merit vials' }, href: shop },
      body:
        k.sec(
          k.lede('The price on the page is the price. Here is how to bring it down.') +
            k.steps([
              [`${WELCOME_PCT}% off your first order`, `Your code, ${esc(d.code)}, is already on the button. It works on single vials.`],
              ['Packs', 'A 3-pack takes 5% off every vial. A 6-pack takes 10%. No code needed.'],
              ['Free shipping at $300', 'Under that, standard shipping is a flat $9.99. Nothing else is added at checkout.'],
            ]),
          undefined,
          '42px 40px 30px',
        ) +
        (d.product
          ? k.sec(k.p(`Here is the math on ${esc(d.product.title)}, the most ordered item in the catalog:`) + packLadder(k, d.product), undefined, '0 40px 8px')
          : '') +
        k.sec(k.button(`Shop with ${WELCOME_PCT}% off`, shop) + k.small('Ships in 1 to 2 business days, tracked.'), undefined, '0 40px 38px'),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `Three ways to pay less.

1. ${WELCOME_PCT}% off your first order. Your code, ${d.code}, works on single vials.
2. Packs. A 3-pack takes 5% off every vial. A 6-pack takes 10%. No code needed.
3. Free shipping at $300. Under that, standard shipping is a flat $9.99.

Shop with the code applied: ${shop}${SIGN}`,
  };
}

/** Day 5. What the order looks like when it lands. */
export function signupWhatArrives(d: SignupData): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const subject = 'From Texas, with tracking';
  const preheader = 'What is in the box, how fast it moves, and what happens if something is off.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'From Texas,', tone: 'with tracking.', sub: 'Out the door in 1 to 2 business days.', cta: { label: 'Shop the catalog', href: shop }, img: { src: `${STRIP}s3.jpg`, alt: 'A Merit vial' }, href: shop },
      body:
        k.sec(k.lede('Here is exactly what shows up, and when.'), undefined, '38px 40px 14px') +
        k.stats(THE_BASICS) +
        k.sec(
          k.qa([
            ['In the box', 'Sealed glass vials of freeze-dried powder, packed for the trip.'],
            ['What shipping costs', 'A flat $9.99, and free on orders of $300 or more.'],
            ['On the way', 'Tracked from our door to yours.'],
            ['If something is off', `Reply to any email from us and we will replace it or refund it. ${k.link('The policy', RETURNS)} is short.`],
          ]) +
            k.button('Shop the catalog', shop) +
            k.small(`${esc(d.code)} still takes ${WELCOME_PCT}% off your first order.`),
          undefined,
          '18px 40px 34px',
        ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `From Texas, with tracking.

Ships in 1 to 2 business days. Standard shipping is free at $300.

In the box: sealed glass vials of freeze-dried powder, packed for the trip.
What shipping costs: a flat $9.99, and free on orders of $300 or more.
On the way: tracked from our door to yours.
If something is off: reply to any email from us and we will replace it or refund it. ${RETURNS}

Shop the catalog (${d.code} applies itself): ${shop}${SIGN}`,
  };
}

export type LineupProduct = { title: string; priceCents: number; handle: string; imageUrl?: string | null };

function lineup(products: LineupProduct[], code: string, pctOff = 0): Card[] {
  return products.slice(0, 4).map((x) => ({
    title: x.title,
    price: money(Math.round(x.priceCents * (1 - pctOff / 100))),
    was: pctOff ? money(x.priceCents) : undefined,
    imageUrl: x.imageUrl,
    href: withCode(`${SITE}/products/${x.handle}`, code),
  }));
}

/** Day 9. The products people order most, live from the store. */
export function signupMostOrdered(d: SignupData & { products: LineupProduct[] }): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const subject = 'Crowd favorites';
  const preheader = 'The four compounds ordered most, with prices.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'Crowd', tone: 'favorites.', sub: 'What gets ordered most, live from the store.', cta: { label: 'See the full catalog', href: shop }, img: { src: `${STRIP}s4.jpg`, alt: 'Three Merit vials' }, href: shop },
      body: k.sec(
        k.lede('Not sure where to start? Start where most people do.') +
          k.p('These four have been ordered more than anything else over the last two months. Each has its own page and its price, and ships in 1 to 2 business days.') +
          k.cards(lineup(d.products, d.code)) +
          k.button('See the full catalog', shop) +
          k.small(`Prices shown before your ${WELCOME_PCT}%. ${esc(d.code)} comes off at checkout.`),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `Crowd favorites.

The four compounds ordered most over the last two months:
${d.products.slice(0, 4).map((x) => `- ${x.title}, ${money(x.priceCents)}: ${SITE}/products/${x.handle}`).join('\n')}

Full catalog (${d.code} applies itself): ${shop}${SIGN}`,
  };
}

/** Day 14. The last note in the series. No invented deadline. */
export function signupLastNote(d: SignupData): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const subject = `Still holding your ${WELCOME_PCT}%`;
  const preheader = 'It does not expire. Use it whenever you are ready.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'Still holding', tone: `your ${WELCOME_PCT}%.`, sub: 'It does not expire.', cta: { label: `Shop with ${WELCOME_PCT}% off`, href: shop }, img: { src: `${STRIP}s5.jpg`, alt: 'A Merit vial' }, href: shop },
      body: k.sec(
        k.lede(`Your ${WELCOME_PCT}% is still here, and it does not expire.`) +
          k.coupon(d.code, WELCOME_PCT, 'Good on your first order, whenever that is.') +
          k.button(`Shop with ${WELCOME_PCT}% off`, shop) +
          k.p('<br>If a question kept you from ordering, reply to this email and ask it. A person answers.') +
          k.small('This is the last reminder about your code.'),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `Still holding your ${WELCOME_PCT}%. It does not expire.

${d.code} works on your first order whenever you are ready:
${shop}

If a question kept you from ordering, reply to this email and ask it. A person answers.${SIGN}`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   1b · NURTURE  (cobalt)

   Two more emails for subscribers who have not ordered, at day 21 and 28.
   Merit's own data: 93% of subscribers who buy do it within 30 days of
   signing up, so the series ends there. It stops the moment they order.
   ════════════════════════════════════════════════════════════════════════ */

/** What Merit has actually done so far, counted from its own orders by the engine. */
export type TrackRecord = {
  /** Orders shipped to date, rounded down to the ten. */
  ordersShipped?: number;
  /** Of every 10 recent orders, how many shipped within two days. */
  shippedFastIn10?: number;
  /** Of every 10 customers, how many have ordered more than once. */
  repeatIn10?: number;
};

function recordStats(r?: TrackRecord | null): [string, string][] {
  const out: [string, string][] = [];
  if (r?.ordersShipped && r.ordersShipped >= 100) out.push([`${r.ordersShipped}+`, 'orders shipped so far']);
  if (r?.shippedFastIn10 && r.shippedFastIn10 >= 8) out.push([`${r.shippedFastIn10} in 10`, 'orders ship within two days']);
  if (r?.repeatIn10 && r.repeatIn10 >= 3) out.push([`${r.repeatIn10} in 10`, 'customers order again']);
  return out;
}

/** Day 21. Reliability: it ships when we say, it shows up, someone answers. */
export function nurtureReliable(d: SignupData & { record?: TrackRecord | null }): Rendered {
  const k = kit(THEMES.signup);
  const shop = withCode(CATALOG, d.code);
  const stats = recordStats(d.record);
  const subject = 'Boring, in the best way';
  const preheader = 'It ships when we say, it shows up, and someone answers.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'Boring,', tone: 'in the best way.', sub: 'It ships when we say. It shows up. Someone answers.', cta: { label: 'Shop the catalog', href: shop }, img: { src: `${STRIP}n1.jpg`, alt: 'Rows of Merit vials' }, href: shop },
      body:
        k.sec(k.lede('Ordering here should be uneventful. So far, it has been.'), undefined, stats.length ? '38px 40px 14px' : '38px 40px 0') +
        (stats.length ? k.stats(stats) : '') +
        k.sec(
          k.qa([
            ['When it ships', 'On its way in 1 to 2 business days, with tracking sent to your inbox.'],
            ['What it costs', 'The price on the page, plus a flat $9.99 for shipping. Free at $300.'],
            ['If something goes wrong', `We replace it or refund it. ${k.link('The policy', RETURNS)} is short.`],
            ['If you have a question', 'Reply to any email from us. A person answers.'],
          ]) +
            k.button('Shop the catalog', shop) +
            k.small(`${esc(d.code)} still takes ${WELCOME_PCT}% off your first order.`),
          undefined,
          '18px 40px 34px',
        ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `Boring, in the best way.

${stats.map(([n, l]) => `${n} ${l}.`).join('\n')}

When it ships: on its way in 1 to 2 business days, tracked.
What it costs: the price on the page, plus a flat $9.99 for shipping. Free at $300.
If something goes wrong: we replace it or refund it. ${RETURNS}
If you have a question: reply to any email from us. A person answers.

Shop the catalog (${d.code} applies itself): ${shop}${SIGN}`,
  };
}

/** Day 28. The last email in the series: one tap tells us what to send next, and the code is restated. */
export function nurturePick(d: SignupData & { lanes: { label: string; sub: string; href: string }[] }): Rendered {
  const k = kit(THEMES.signup);
  const subject = 'What are you working on?';
  const preheader = 'One tap, and the next few emails are about that.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.signup,
      subject,
      preheader,
      hero: { title: 'What are you', tone: 'working on?', sub: 'Pick one, and we will write to you about that.', img: { src: `${STRIP}n4.jpg`, alt: 'Rows of Merit vials' }, href: CATALOG },
      body: k.sec(
        k.lede('Tell us what you are working on and we will stay on it.') +
          k.p('Tap an area and the next few emails stay on it: what is in the catalog, what it costs, and what has been published.') +
          k.choices(d.lanes) +
          k.small(`Not sure yet? Skip it. Your ${WELCOME_PCT}% code, ${esc(d.code)}, still works on a first order whenever you want it. This is the last email in this series.`),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SIGNUP_REASON,
    }),
    text: `What are you working on?

Pick one and the next few emails stay on it:
${d.lanes.map((l) => `- ${l.label} (${l.sub}): ${l.href}`).join('\n')}${SIGN}`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   2 · ABANDONED CART  (orange)

   Three emails: 1 hour, 24 hours, 72 hours after the cart goes quiet.
   The cart itself is the content. A live sale shows in all three; the
   first-order code shows only in the last one.
   ════════════════════════════════════════════════════════════════════════ */

export type CartLineData = {
  title: string;
  bundleLabel?: string;
  qty: number;
  unitCents: number;
  imageUrl?: string | null;
};
/** A code the reader can use on this cart. */
export type CartOffer = {
  code: string;
  pct: number;
  /** 'sale' is a dated sitewide sale; 'welcome' is the first-order code; 'loyalty' is a returning customer's thank-you code. */
  kind: 'sale' | 'welcome' | 'loyalty';
  /** How the end date is written, e.g. "Friday, December 4". Sale and loyalty codes have one. */
  endsLabel?: string;
  /** What the code takes off this cart, priced by the checkout's own rules. */
  savingsCents?: number;
};
export type CartData = {
  lines: CartLineData[];
  subtotalCents: number;
  /** Signed /cart/recover/<token> link that rebuilds the cart. */
  recoverUrl: string;
  /** A code already attached to the cart (affiliate or house), if any. */
  appliedCode?: string | null;
  offer?: CartOffer | null;
  unsubscribeUrl?: string;
};

function cartRow(l: CartLineData, href?: string): ItemRow {
  return {
    href,
    title: l.title,
    meta: [l.bundleLabel && l.bundleLabel !== 'Single' ? l.bundleLabel : null, `Qty ${l.qty}`].filter(Boolean).join(' · '),
    price: money(l.unitCents * l.qty),
    imageUrl: l.imageUrl,
  };
}

function cartText(d: CartData): string {
  return `${d.lines.map((l) => `- ${l.title} x${l.qty}, ${money(l.unitCents * l.qty)}`).join('\n')}\nSubtotal: ${money(d.subtotalCents)}`;
}

/** The offer that applies, unless the cart already carries a code (one code per order). */
function offerFor(d: CartData): CartOffer | null {
  return d.offer && !d.appliedCode ? d.offer : null;
}

/** A sale gets a band at the top of every cart email. */
function saleBand(k: ReturnType<typeof kit>, d: CartData): string {
  const o = offerFor(d);
  if (!o || o.kind !== 'sale') return '';
  return k.banner(`${o.pct}% off is on${o.endsLabel ? ` through ${esc(o.endsLabel)}` : ''}. The button puts ${esc(o.code)} on this cart.`);
}

function cartUrl(d: CartData, includeWelcome = false): string {
  const o = offerFor(d);
  return o && (o.kind === 'sale' || includeWelcome) ? withCode(d.recoverUrl, o.code) : d.recoverUrl;
}

/** What the cart comes to once a sale code is on it. Free shipping is judged on this figure. */
function netCents(d: CartData): number {
  const o = offerFor(d);
  return d.subtotalCents - (o && o.kind === 'sale' ? o.savingsCents ?? 0 : 0);
}

/** The cart, drawn: lead item large, the rest as rows. */
function cartBlock(k: ReturnType<typeof kit>, d: CartData): string {
  const [first, ...rest] = d.lines;
  if (!first) return '';
  const href = cartUrl(d, true);
  return k.spotlight(cartRow(first, href)) + (rest.length ? k.items(rest.map((l) => cartRow(l, href))) : '');
}

/** 1 hour after the cart goes quiet. */
export function cartSaved(d: CartData): Rendered {
  const k = kit(THEMES.cart);
  const url = cartUrl(d);
  const subject = 'We saved your spot';
  const preheader = 'Your cart is right where you left it. One tap brings it back.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.cart,
      subject,
      preheader,
      hero: { title: 'We saved', tone: 'your spot.', sub: 'Your cart is right where you left it.', cta: { label: 'Pick up where I left off', href: url }, img: { src: `${STRIP}c1.jpg`, alt: 'A Merit vial' }, href: url },
      body:
        saleBand(k, d) +
        k.sec(
          k.lede('One tap puts it back together.') +
            k.p('The button works on any device, so you can finish wherever you are.') +
            cartBlock(k, d) +
            k.sums([], ['Subtotal', money(d.subtotalCents)]) +
            k.meter(netCents(d), FREE_SHIP_CENTS, FLAT_SHIP_CENTS) +
            k.button('Pick up where I left off', url) +
            (d.appliedCode ? k.small(`Your code ${esc(d.appliedCode)} comes back with the cart.`) : ''),
        ) +
        k.stats(THE_BASICS),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: CART_REASON,
    }),
    text: `We saved your spot. Your cart is right where you left it.

${cartText(d)}

Pick up where I left off: ${url}${SIGN}`,
  };
}

/** 24 hours. What happens after they pay, and the whole total with shipping in it. */
export function cartNext(d: CartData): Rendered {
  const k = kit(THEMES.cart);
  const url = cartUrl(d);
  const o = offerFor(d);
  const sale = o && o.kind === 'sale' && o.savingsCents ? o : null;
  const net = netCents(d);
  const ship = net >= FREE_SHIP_CENTS ? 0 : FLAT_SHIP_CENTS;
  const subject = 'What happens after you order';
  const preheader = 'When it ships, what it costs all in, and what we do if anything goes wrong.';
  const rows: [string, string][] = [['Subtotal', money(d.subtotalCents)]];
  if (sale) rows.push([esc(sale.code), `&minus;${money(sale.savingsCents!)}`]);
  rows.push(['Shipping', ship ? money(ship) : 'Free']);
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.cart,
      subject,
      preheader,
      hero: { title: 'What happens', tone: 'after you click.', sub: 'Paid today. On its way in 1 to 2 business days.', cta: { label: 'Back to my cart', href: url }, img: { src: `${STRIP}c2.jpg`, alt: 'Rows of Merit vials' }, href: url },
      body:
        saleBand(k, d) +
        k.sec(
          k.lede('Here is what happens, in three steps.') +
            k.steps([
              ['You pay by card', 'Visa, Mastercard, Amex or Discover. The total below is the whole total.'],
              ['We ship it', 'Within 1 to 2 business days. Your tracking number lands in your inbox.'],
              ['It arrives, or we fix it', `If anything is wrong, damaged or missing, we replace it or refund it. ${k.link('The policy', RETURNS)} is short.`],
            ]),
          undefined,
          '42px 40px 34px',
        ) +
        k.sec(
          k.items(d.lines.map((l) => cartRow(l, url))) +
            k.sums(rows, ['Total, shipping included', money(net + ship)]) +
            k.button('Back to my cart', url) +
            k.small(`A question first? Reply to this email and a person will answer. Every batch is tested by an independent lab, and ${k.link('the reports are public', COA)}.`),
          THEMES.cart.tile,
          '20px 40px 36px',
        ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: CART_REASON,
    }),
    text: `What happens after you order.

1. You pay by card. Visa, Mastercard, Amex or Discover.
2. We ship it within 1 to 2 business days, tracked.
3. It arrives, or we fix it. If anything is wrong, we replace it or refund it. ${RETURNS}

${cartText(d)}
Shipping: ${ship ? money(ship) : 'Free'}
Total, shipping included: ${money(net + ship)}

Back to my cart: ${url}${SIGN}`,
  };
}

/** 72 hours. The last one, with whatever code the reader can use. */
export function cartLastNote(d: CartData): Rendered {
  const k = kit(THEMES.cart);
  const o = offerFor(d);
  const url = cartUrl(d, true);
  const subject = o ? `${o.pct}% off the cart you left` : 'Last one from us about your cart';
  const preheader = o
    ? o.kind === 'sale'
      ? `${o.code} is on your cart${o.endsLabel ? ` through ${o.endsLabel}` : ''}.`
      : o.kind === 'loyalty'
        ? `A thank-you for coming back: ${o.code} takes ${o.pct}% off.`
        : `First order with Merit? ${o.code} takes ${o.pct}% off.`
    : 'Your cart is still saved. Then we go quiet.';
  const sums = o?.savingsCents
    ? k.sums(
        [
          ['Subtotal', money(d.subtotalCents)],
          [`${esc(o.code)}`, `&minus;${money(o.savingsCents)}`],
        ],
        ['Before shipping', money(d.subtotalCents - o.savingsCents)],
      )
    : k.sums([], ['Subtotal', money(d.subtotalCents)]);
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.cart,
      subject,
      preheader,
      hero: { title: 'Last one', tone: 'from us.', sub: o ? `${o.pct}% off the cart you left.` : 'Your cart is still saved.', cta: { label: o ? `Finish with ${o.pct}% off` : 'Back to my cart', href: url }, img: { src: `${STRIP}c3.jpg`, alt: 'Rows of Merit vials' }, href: url },
      body: k.sec(
        (o
          ? k.lede(
              o.kind === 'sale'
                ? `${o.pct}% off this cart${o.endsLabel ? `, through ${esc(o.endsLabel)}` : ''}.`
                : o.kind === 'loyalty'
                  ? `Welcome back. Take ${o.pct}% off this cart.`
                  : `First order? Take ${o.pct}% off this cart.`,
            ) +
            k.p('The button brings your cart back with the code already on it.') +
            k.coupon(
              o.code,
              o.pct,
              o.kind === 'sale' ? 'On this cart, while the sale runs.' : o.kind === 'loyalty' ? `A thank-you for ordering before. Yours through ${esc(o.endsLabel ?? '')}.` : 'Good on your first order.',
            )
          : k.lede('Your cart is still saved. This is our last note about it.')) +
          cartBlock(k, d) +
          sums +
          k.button(o ? `Finish with ${o.pct}% off` : 'Back to my cart', url) +
          k.small('This is the last email about this cart. If you have a question, reply and a person will answer.'),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: CART_REASON,
    }),
    text: `Last one from us about your cart.

${o ? `${o.code} takes ${o.pct}% off it.\n\n` : ''}${cartText(d)}

${o ? 'Finish with the code applied' : 'Back to my cart'}: ${url}

This is the last email about this cart.${SIGN}`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   3 · POST-PURCHASE  (ink and cream)
   ════════════════════════════════════════════════════════════════════════ */

export type OrderEmailData = {
  firstName: string;
  /** Headline item of the order this email refers to. */
  primaryProductTitle: string;
  productImageUrl?: string | null;
  /** How many other line items the order had, for "and 2 more". */
  otherItemCount?: number;
  /** Signed order page link (details and tracking). */
  orderUrl: string;
  /** Signed /reorder/<token> link that rebuilds the order at current prices. */
  reorderUrl: string;
  /** The order's lead product at today's price, for the pack math in the reorder email. */
  pack?: LineupProduct | null;
  /** What other buyers of this product most often order with it. */
  pairs?: LineupProduct[];
  /** Their unused thank-you code, if they have one. The reorder email restates it. */
  loyalty?: { code: string; pct: number; endsLabel: string } | null;
  unsubscribeUrl?: string;
};

function orderRow(d: OrderEmailData): ItemRow[] {
  const more = d.otherItemCount && d.otherItemCount > 0 ? `and ${d.otherItemCount} more in this order` : 'Your last order';
  return [{ title: d.primaryProductTitle, meta: more, imageUrl: d.productImageUrl }];
}

/* ── The order itself: three emails, one job each ─────────────────────────
     orderReceipt    the moment it is paid      thanks + what was ordered
     orderShipped    when the label prints      tracking + what to expect
     orderDelivered  on delivery                check in + a thank-you code
   The first two are transactional (no unsubscribe link, no offer).        */

export type OrderReceiptData = {
  firstName: string;
  /** The reference the buyer sees. */
  orderRef: string;
  /** Signed order page link (details and tracking). */
  orderUrl: string;
  lines: CartLineData[];
  subtotalCents: number;
  discountCents: number;
  discountCode?: string | null;
  shippingCents: number;
  totalCents: number;
  /** Address lines, name first. */
  shipTo: string[];
};

const eyebrow = (text: string, top = 0) =>
  `<p style="margin:${top}px 0 0;font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#6A7080;">${text}</p>`;

/** Paid. Thanks, and exactly what was ordered. */
export function orderReceipt(d: OrderReceiptData): Rendered {
  const k = kit(THEMES.order);
  const subject = 'Thank you. Your order is confirmed.';
  const preheader = 'Your receipt and what you ordered. Tracking comes next.';
  const rows: [string, string][] = [['Subtotal', money(d.subtotalCents)]];
  if (d.discountCents > 0) rows.push([d.discountCode ? esc(d.discountCode.toUpperCase()) : 'Discount', `&minus;${money(d.discountCents)}`]);
  rows.push(['Shipping', d.shippingCents ? money(d.shippingCents) : 'Free']);
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'Thank you,', tone: `${esc(d.firstName)}.`, sub: 'Your order is confirmed.', cta: { label: 'View my order', href: d.orderUrl }, img: { src: `${STRIP}r1.jpg`, alt: 'A Merit vial on a stone' }, href: d.orderUrl },
      body:
        k.sec(
          k.lede('We have it from here. This is what you ordered.') +
            k.items(d.lines.map((l) => cartRow(l))) +
            k.sums(rows, ['Total paid', money(d.totalCents)]) +
            `<p style="margin:24px 0 0;font-size:14px;line-height:22px;color:#262B36;"><strong style="color:#0B0F19;">Ships to</strong><br>${d.shipTo.map(esc).join('<br>')}</p>` +
            k.small(`Order reference: ${esc(d.orderRef)}`),
        ) +
        k.sec(
          eyebrow('Next') +
            `<p style="margin:8px 0 0;font-size:18px;line-height:26px;font-weight:700;letter-spacing:-0.01em;color:#0B0F19;">A second email with your tracking number, within 1 to 2 business days.</p>` +
            k.small('If something needs to change, reply to this email right away. A person answers.'),
          THEMES.order.tile,
          '28px 40px 30px',
        ),
      reason: ORDER_REASON,
    }),
    text: `Thank you, ${d.firstName}. Your order is confirmed.
Order reference: ${d.orderRef}

${d.lines.map((l) => `- ${l.title} x${l.qty}, ${money(l.unitCents * l.qty)}`).join('\n')}
Shipping: ${d.shippingCents ? money(d.shippingCents) : 'Free'}
Total paid: ${money(d.totalCents)}

Ships to:
${d.shipTo.join('\n')}

Next: a second email with your tracking number, within 1 to 2 business days.
View my order: ${d.orderUrl}

If something needs to change, reply to this email right away.${SIGN}`,
  };
}

/** Storage and stability pages on Merit's own library (reference, not procedure). */
const STORAGE_GUIDES = [
  { label: 'From delivery to vial', sub: 'How to store a freeze-dried vial when it arrives', href: `${SITE}/library/cold-chain-handling` },
  { label: 'Freeze-drying and stability', sub: 'Why it ships as a powder, and how long it keeps', href: `${SITE}/library/lyophilization-and-stability` },
];

/**
 * Laboratory references for reconstitution, from two general lab suppliers
 * that do not sell against Merit. Merit publishes no preparation procedure
 * of its own (removed from the site 2026-07-23); these are links out, and
 * the email adds no steps, volumes or amounts. Parker asked for them on
 * 2026-11-29 and had the first pair swapped. Both read live that day, and
 * both are written for laboratory research.
 */
const RECON_REFERENCES = [
  { label: 'Peptide storage and dissolution', sub: 'Thermo Fisher Scientific', href: 'https://documents.thermofisher.com/TFS-Assets/LSG/manuals/custompeptide_man.pdf' },
  { label: 'How to dissolve peptides', sub: 'R&D Systems', href: 'https://www.rndsystems.com/resources/technical-information/peptides' },
];

export type OrderShippedData = {
  firstName: string;
  orderRef: string;
  orderUrl: string;
  trackingNumber: string;
  /** The tracking page. Falls back to the order page. */
  trackingUrl?: string | null;
  /** How the expected arrival is written, e.g. "Thursday, December 3", when known. */
  expectedLabel?: string | null;
  /** Merit's reference page for the order's lead compound, when one exists. */
  compound?: { title: string; href: string } | null;
};

/** Shipped. The tracking number and what to expect. The carrier is never named. */
export function orderShipped(d: OrderShippedData): Rendered {
  const k = kit(THEMES.order);
  const track = d.trackingUrl || d.orderUrl;
  const subject = 'Your order is on the way';
  const preheader = 'Your tracking number, what to expect, and a few things worth having on hand.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'It&rsquo;s on', tone: 'the move.', sub: 'Your order just left.', cta: { label: 'Track my package', href: track }, img: { src: `${STRIP}r2.jpg`, alt: 'A Merit vial at dusk' }, href: track },
      body:
        k.sec(
          `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${THEMES.order.tile}" style="background:${THEMES.order.tile};border-radius:12px;"><tr><td style="padding:20px 22px;">
            ${eyebrow('Tracking number')}
            <div style="margin-top:6px;font-family:'SF Mono',Menlo,Consolas,'Courier New',monospace;font-size:20px;line-height:26px;font-weight:700;letter-spacing:0.04em;"><a href="${esc(track)}" style="color:#0B0F19;text-decoration:none;">${esc(d.trackingNumber)}</a></div>
          </td></tr></table>` +
            `<p style="margin:30px 0 0;font-size:22px;line-height:30px;font-weight:700;letter-spacing:-0.012em;color:#0B0F19;">What to expect.</p>` +
            k.steps([
              ['Tracking wakes up', 'The link can take a few hours to show its first scan.'],
              ['It arrives', `${d.expectedLabel ? `Expected ${esc(d.expectedLabel)}. ` : ''}Tracked the whole way. Inside: sealed glass vials of freeze-dried powder, packed for the trip.`],
              ['If anything is off', 'Reply to this email and we will replace it or refund it.'],
            ]),
          undefined,
          '38px 40px 30px',
        ) +
        k.sec(
          k.lede('Worth having on hand.') +
            k.p('A short reading list for while the box is in transit.') +
            eyebrow('When it arrives', 6) +
            k.choices(STORAGE_GUIDES) +
            eyebrow('Reconstitution references', 24) +
            k.choices(RECON_REFERENCES) +
            k.small('Independent laboratory references. Merit products are for research use only.') +
            eyebrow('About your order', 24) +
            k.choices([
              ...(d.compound ? [{ label: d.compound.title, sub: 'What it is and what has been published', href: d.compound.href }] : []),
              { label: 'The research library', sub: 'Reference pages for every compound we carry', href: `${SITE}/library` },
            ]) +
            k.button('Track my package', track) +
            k.small(`Order reference: ${esc(d.orderRef)}`),
          undefined,
          '10px 40px 38px',
        ),
      reason: ORDER_REASON,
    }),
    text: `It's on the move. Your order just left.
Order reference: ${d.orderRef}

Tracking number: ${d.trackingNumber}
Track my package: ${track}

What to expect:
1. The link can take a few hours to show its first scan.
2. ${d.expectedLabel ? `Expected ${d.expectedLabel}. ` : ''}Tracked the whole way. Inside: sealed glass vials of freeze-dried powder.
3. If anything is off, reply to this email and we will replace it or refund it.

Worth having on hand:
${[...STORAGE_GUIDES, ...RECON_REFERENCES].map((g) => `- ${g.label} (${g.sub}): ${g.href}`).join('\n')}${d.compound ? `\n- ${d.compound.title}: ${d.compound.href}` : ''}
- The research library: ${SITE}/library${SIGN}`,
  };
}

export type OrderDeliveredData = OrderEmailData & {
  /** True when the delivery was confirmed; false when it is an estimate from the ship date. */
  confirmed: boolean;
  /** The customer's thank-you code, when one could be issued. */
  loyalty?: { code: string; pct: number; endsLabel: string } | null;
};

/** Delivered. Check that it landed right, and hand over the thank-you code. */
export function orderDelivered(d: OrderDeliveredData): Rendered {
  const k = kit(THEMES.order);
  const o = d.loyalty ?? null;
  const reorder = o ? withCode(d.reorderUrl, o.code) : d.reorderUrl;
  const subject = o ? `${d.confirmed ? 'It landed' : 'Landed yet'}${d.confirmed ? '.' : '?'} Here's ${o.pct}% off the next one.` : d.confirmed ? 'It landed. Everything look right?' : 'Did it land right?';
  const preheader = o ? `A thank-you code for your next order, good through ${o.endsLabel}.` : 'If anything is off, reply and we will fix it.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: {
        title: d.confirmed ? 'It landed.' : 'Landed yet?',
        tone: o ? `Here&rsquo;s ${o.pct}% off the next one.` : 'Everything look right?',
        sub: o ? 'A thank-you for your order.' : d.confirmed ? 'Your order was delivered.' : 'Your order should be with you by now.',
        cta: { label: o ? `Reorder with ${o.pct}% off` : 'View my order', href: o ? reorder : d.orderUrl },
        img: { src: `${STRIP}r3.jpg`, alt: 'Rows of Merit vials' },
        href: o ? reorder : d.orderUrl,
      },
      body:
        k.sec(
          k.lede(d.confirmed ? `${esc(d.firstName)}, your order was delivered.` : `${esc(d.firstName)}, your order should have arrived by now.`) +
            k.p(
              d.confirmed
                ? 'We hope it arrived in good shape. If anything is wrong, damaged or missing, reply to this email and we will replace it or refund it.'
                : 'If it has not, or if anything is wrong, damaged or missing, reply to this email. We will find it, replace it or refund it.',
            ),
          undefined,
          o ? '42px 40px 22px' : '42px 40px 30px',
        ) +
        (o
          ? k.sec(
              eyebrow('A thank-you') +
                `<p style="margin:8px 0 14px;font-size:22px;line-height:30px;font-weight:700;letter-spacing:-0.012em;color:#0B0F19;">${o.pct}% off your next order.</p>` +
                k.coupon(o.code, o.pct, `Yours through ${esc(o.endsLabel)}.`) +
                k.items(orderRow(d)) +
                k.button(`Reorder with ${o.pct}% off`, reorder) +
                k.small(`The code works once, on single vials, for this email address. Packs keep their own discount. ${k.link('View this order', d.orderUrl)}.`),
              THEMES.order.tile,
              '30px 40px 34px',
            )
          : k.sec(k.button('View my order', d.orderUrl), undefined, '0 40px 36px')),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: ORDER_REASON,
    }),
    text: `${d.confirmed ? 'It landed.' : 'Landed yet?'}

${d.firstName}, ${d.confirmed ? 'your order was delivered' : 'your order should have arrived by now'}. If anything is wrong, damaged or missing, reply to this email and we will replace it or refund it.
${o ? `\nA thank-you: ${o.pct}% off your next order with ${o.code}, through ${o.endsLabel}. The code works once, on single vials, for this email address.\nReorder with it applied: ${reorder}\n` : ''}
Your order: ${d.orderUrl}${SIGN}`,
  };
}

/** 20 days after the order (Merit's median second order comes at day 24). One job: the one-click reorder. */
export function orderReorder(d: OrderEmailData): Rendered {
  const k = kit(THEMES.order);
  const subject = 'Running low?';
  const preheader = `Your last order, rebuilt in one click. ${d.primaryProductTitle} included.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'Running', tone: 'low?', sub: 'Same order. One click.', cta: { label: d.loyalty ? `Reorder with ${d.loyalty.pct}% off` : 'Reorder', href: d.loyalty ? withCode(d.reorderUrl, d.loyalty.code) : d.reorderUrl }, img: { src: `${STRIP}o2.jpg`, alt: 'A row of vials' }, href: d.reorderUrl },
      body: k.sec(
        k.lede(`${esc(d.firstName)}, your last order is one click from checkout.`) +
          k.p('The button rebuilds the same cart, so you do not have to find anything again.') +
          k.items(orderRow(d)) +
          k.button(d.loyalty ? `Reorder with ${d.loyalty.pct}% off` : 'Reorder', d.loyalty ? withCode(d.reorderUrl, d.loyalty.code) : d.reorderUrl) +
          k.small((d.loyalty ? `Your thank-you code, ${esc(d.loyalty.code)}, is on the button. It is good through ${esc(d.loyalty.endsLabel)}. ` : '') + 'The cart is rebuilt at today’s prices and ships in 1 to 2 business days. Change anything you like before you pay.'),
      ) +
      (d.pack ? k.sec(k.p(`<strong style="color:#0B0F19;">Ordering more than one?</strong> The price per vial drops as the pack grows.`) + packLadder(k, d.pack) + k.small(`Packs are on ${k.link(`the ${esc(d.pack.title)} page`, `${SITE}/products/${d.pack.handle}`)}.`), undefined, '0 40px 36px') : ''),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: ORDER_REASON,
    }),
    text: `Running low?

${d.firstName}, this link rebuilds your last order (${d.primaryProductTitle}) and takes you straight to checkout:
${d.reorderUrl}

The cart is rebuilt at today's prices and ships in 1 to 2 business days. Change anything you like before you pay.${SIGN}`,
  };
}

/** 42 days after the order, for anyone who has not reordered. What gets ordered with theirs. */
export function orderPairs(d: OrderEmailData): Rendered {
  const k = kit(THEMES.order);
  const list = d.pairs ?? [];
  const subject = 'Better together';
  const preheader = `What other people order with ${d.primaryProductTitle}.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'Better', tone: 'together.', sub: 'What gets ordered alongside yours.', cta: { label: 'Rebuild my last order', href: d.reorderUrl }, img: { src: `${STRIP}o4.jpg`, alt: 'Rows of Merit vials' }, href: d.reorderUrl },
      body: k.sec(
        k.lede(`${esc(d.firstName)}, here is what people who order ${esc(d.primaryProductTitle)} add to the box.`) +
          k.p('Each has its own page and its price. Your last order is still one click away.') +
          k.cards(list.slice(0, 4).map((x) => ({ title: x.title, price: money(x.priceCents), imageUrl: x.imageUrl, href: `${SITE}/products/${x.handle}` }))) +
          k.button('Rebuild my last order', d.reorderUrl) +
          k.small(`Or ${k.link('see the stacks', `${SITE}/stacks`)}: sets that ship together and cost less than their parts.`),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: ORDER_REASON,
    }),
    text: `Better together.

${d.firstName}, here is what people who order ${d.primaryProductTitle} add to the box:
${list.slice(0, 4).map((x) => `- ${x.title}, ${money(x.priceCents)}: ${SITE}/products/${x.handle}`).join('\n')}

Rebuild my last order: ${d.reorderUrl}
Stacks: ${SITE}/stacks${SIGN}`,
  };
}

/** 60 days after the last order, the point by which 90% of second orders have come in. Speed and the one-click reorder. */
export function orderReady(d: OrderEmailData): Rendered {
  const k = kit(THEMES.order);
  const subject = 'Ready when you are';
  const preheader = 'Your last order, one click, out the door in 1 to 2 business days.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'Ready when', tone: 'you are.', sub: 'One click. Out the door in 1 to 2 business days.', cta: { label: 'Rebuild my last order', href: d.reorderUrl }, img: { src: `${STRIP}o3.jpg`, alt: 'Three Merit vials on a bench' }, href: d.reorderUrl },
      body:
        k.sec(
          k.lede(`${esc(d.firstName)}, your last order is still one click away.`) +
            k.p('Same items, today&rsquo;s prices, and on its way in 1 to 2 business days.') +
            k.items(orderRow(d)) +
            k.button('Rebuild my last order', d.reorderUrl) +
            k.small(`Want something different this time? ${k.link('Browse the catalog', CATALOG)}.`),
        ) + k.stats(THE_BASICS),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: ORDER_REASON,
    }),
    text: `Ready when you are.

${d.firstName}, one click rebuilds your last order at today's prices, and it is on its way in 1 to 2 business days:
${d.reorderUrl}

Or browse the catalog: ${CATALOG}${SIGN}`,
  };
}

/** 90 days after the last order. The last note for a while. */
export function orderLastNote(d: OrderEmailData): Rendered {
  const k = kit(THEMES.order);
  const subject = 'Still here when you need us';
  const preheader = 'One last note, then we go quiet.';
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.order,
      subject,
      preheader,
      hero: { title: 'Still here', tone: 'when you need us.', sub: 'One last note, then we go quiet.', cta: { label: 'Rebuild my last order', href: d.reorderUrl }, img: { src: `${STRIP}o5.jpg`, alt: 'Rows of Merit vials' }, href: d.reorderUrl },
      body:
        k.sec(
          k.lede(`${esc(d.firstName)}, it has been about three months.`) +
            k.p('If you need anything again, your last order rebuilds in one click, at today&rsquo;s prices.') +
            k.items(orderRow(d)) +
            k.button('Rebuild my last order', d.reorderUrl) +
            k.small(`If we could have done something better, reply and tell us. You can also ${k.link('browse the catalog', CATALOG)}.`),
        ) + k.stats(THE_BASICS),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: ORDER_REASON,
    }),
    text: `Still here when you need us.

${d.firstName}, it has been about three months. If you need anything again, this link rebuilds your last order at today's prices:
${d.reorderUrl}

If we could have done something better, reply and tell us.${SIGN}`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   4 · SALE  (black)

   Black Friday 2026: code BLACKFRIDAY, 30% off everything, Friday Nov 27
   through Friday Dec 4 at 11:59 pm Central. Sends: launch (Fri), reminder
   (Mon), favorites (Wed), last day (Fri). Anyone who has used the code
   should be dropped from the remaining sends.
   ════════════════════════════════════════════════════════════════════════ */

export type SaleData = {
  code: string;
  pct: number;
  /** How the end date is written, e.g. "Friday, December 4". */
  endsLabel: string;
  products?: LineupProduct[];
  unsubscribeUrl?: string;
};

const saleFine = (d: SaleData) => `${esc(d.code)} takes ${d.pct}% off through ${d.endsLabel} at 11:59 pm Central. One code per order, one use per customer. It applies to one-time purchases, single vials and multi-packs.`;

/** Friday. The sale opens. */
export function saleLaunch(d: SaleData): Rendered {
  const k = kit(THEMES.promo);
  const shop = withCode(CATALOG, d.code);
  const subject = `${d.pct}% off everything. Black Friday is on.`;
  const preheader = `Code ${d.code}, through ${d.endsLabel}.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.promo,
      subject,
      preheader,
      hero: { title: `${d.pct}% off`, tone: 'everything.', sub: `Code ${esc(d.code)}, through ${esc(d.endsLabel)}.`, cta: { label: `Shop ${d.pct}% off`, href: shop }, img: { src: `${STRIP}bf1.jpg`, alt: 'Rows of Merit vials' }, href: shop },
      body:
        k.sec(
          k.lede(`One week. One code. ${d.pct}% off the whole catalog.`) +
            k.p('Every compound in the catalog, single vials and multi-packs. Tap the button and the code is already on your cart.') +
            k.coupon(d.code, d.pct, `Everything, through ${d.endsLabel}.`) +
            k.button(`Shop ${d.pct}% off`, shop),
        ) +
        k.stats(THE_BASICS) +
        k.sec(k.small(saleFine(d)), undefined, '10px 40px 26px'),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SALE_REASON,
    }),
    text: `Black Friday: ${d.pct}% off everything.

Code ${d.code}, through ${d.endsLabel} at 11:59 pm Central. This link applies it for you:
${shop}

Ships in 1 to 2 business days. Standard shipping is free at $300.${SIGN}`,
  };
}

/** Monday. Short reminder. */
export function saleReminder(d: SaleData): Rendered {
  const k = kit(THEMES.promo);
  const shop = withCode(CATALOG, d.code);
  const subject = `It's Monday. Still ${d.pct}% off.`;
  const preheader = `Same code, same ${d.pct}%, through ${d.endsLabel}.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.promo,
      subject,
      preheader,
      hero: { title: 'It&rsquo;s Monday.', tone: `Still ${d.pct}% off.`, sub: `Same code, through ${esc(d.endsLabel)}.`, cta: { label: `Shop ${d.pct}% off`, href: shop }, img: { src: `${STRIP}bf2.jpg`, alt: 'Rows of Merit vials' }, href: shop },
      body: k.sec(
        k.lede(`The sale runs four more days, with the same code and the same ${d.pct}%.`) +
          k.p('Nothing changed over the weekend, which is the point. Here is what you get with every order, sale or not:') +
          k.steps([
            ['A fast handoff', 'On its way in 1 to 2 business days. Tracked.'],
            ['Fair shipping', 'A flat $9.99, and free on orders of $300 or more.'],
            ['A simple fix', 'If it arrives wrong, damaged or short, we replace it or refund it.'],
          ]) +
          k.button(`Shop ${d.pct}% off`, shop) +
          k.small(saleFine(d)),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SALE_REASON,
    }),
    text: `It's Monday. Still ${d.pct}% off.

Same code, same ${d.pct}%, through ${d.endsLabel} at 11:59 pm Central:
${shop}${SIGN}`,
  };
}

/** Wednesday. The most ordered products at the sale price. */
export function saleFavorites(d: SaleData): Rendered {
  const k = kit(THEMES.promo);
  const shop = withCode(CATALOG, d.code);
  const subject = `The favorites, ${d.pct}% off`;
  const preheader = `Two days left on ${d.code}.`;
  const list = d.products ?? [];
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.promo,
      subject,
      preheader,
      hero: { title: 'The favorites,', tone: `${d.pct}% off.`, sub: 'Two days left.', cta: { label: `Shop everything at ${d.pct}% off`, href: shop }, img: { src: `${STRIP}bf3.jpg`, alt: 'Rows of Merit vials' }, href: shop },
      body: k.sec(
        k.lede(`The four most ordered, at ${d.pct}% off.`) +
          k.p('The new price is the one in blue. The code is already on these links.') +
          k.cards(lineup(list, d.code, d.pct)) +
          k.button(`Shop everything at ${d.pct}% off`, shop) +
          k.small(saleFine(d)),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SALE_REASON,
    }),
    text: `The favorites, ${d.pct}% off. Two days left.

${list.slice(0, 4).map((x) => `- ${x.title}: ${money(Math.round(x.priceCents * (1 - d.pct / 100)))} (was ${money(x.priceCents)})`).join('\n')}

Everything else is ${d.pct}% off too: ${shop}${SIGN}`,
  };
}

/** Final Friday. Last day. */
export function saleLastDay(d: SaleData): Rendered {
  const k = kit(THEMES.promo);
  const shop = withCode(CATALOG, d.code);
  const subject = `Ends tonight: ${d.pct}% off everything`;
  const preheader = `${d.code} closes at 11:59 pm Central.`;
  return {
    subject,
    preheader,
    html: wrapLifecycleEmail({
      theme: THEMES.promo,
      subject,
      preheader,
      hero: { title: 'Ends', tone: 'tonight.', sub: `${d.pct}% off closes at 11:59 pm Central.`, cta: { label: `Use my ${d.pct}% off`, href: shop }, img: { src: `${STRIP}bf4.jpg`, alt: 'A doorway at night' }, href: shop },
      body: k.sec(
        k.lede(`Today is the last day. ${d.pct}% off ends tonight at 11:59 pm Central.`) +
          k.coupon(d.code, d.pct, 'Everything, until 11:59 pm Central.') +
          k.button(`Use my ${d.pct}% off`, shop) +
          k.small('This is the last email about this sale. Thanks for reading all week.'),
      ),
      unsubscribeUrl: d.unsubscribeUrl,
      reason: SALE_REASON,
    }),
    text: `Ends tonight: ${d.pct}% off everything.

${d.code} closes at 11:59 pm Central. This link applies it for you:
${shop}

This is the last email about this sale.${SIGN}`,
  };
}
