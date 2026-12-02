/**
 * Server-authoritative cart pricing + attribution.
 *
 * Extracted so BOTH processors compute the same number and credit the same
 * affiliate. A second implementation for Stripe would be a standing risk of
 * the two paths diverging — different totals for the same cart, or a
 * commission credited on one processor and not the other. There is one
 * implementation; each route just calls it.
 *
 * Everything here is deliberately server-side: the client sends line handles
 * and quantities, and we re-derive prices, discounts and attribution. A buyer
 * cannot fake pricing or steal/redirect commission by editing the request.
 */
import 'server-only';
import { cookies } from 'next/headers';
import { prisma } from './db';
import { validateDiscountCode } from './discount';
import { getPricingContext, priceFor } from './pricing';
import { STACK_TEMPLATES } from './catalog-meta';
import { evergreenAffiliateFor, isInternalCode } from './affiliate-customer';
import { resolveHandles } from './handle-aliases';
import { productDisplayName } from './product-types';
import { normalizeClickGoId, VENDOR_TEST_CODES } from './clickgo';

export const FREE_SHIPPING_CENTS_THRESHOLD = 30_000; // $300
export const FLAT_SHIPPING_CENTS = 999; // $9.99

// Ad-funnel codes live in lib/welcome-offer.ts, with the offer they belong to.
// They no longer override attribution here: an affiliate's customer who types
// WELCOME15 has it swapped for the affiliate's code (see priceCart).
export { AD_FUNNEL_CODES } from './welcome-offer';

/**
 * Multiplier from the per-vial price to a pack line's unit price.
 *
 * Mirrors deriveBundles() — Single ×1, 3-Pack ×3×0.95, 6-Pack ×6×0.90,
 * Subscribe ×0.90 — matched loosely because real orders carry several
 * spellings of the same tier ("Subscribe & Save 10%" and "Subscribe · Every
 * month" both being 0.90), plus add-on labels like "10mL bacteriostatic" and
 * some legacy blanks, all of which are single units. Verified against the
 * live order history: 3-Pack lines sit at exactly 2.85× retail, 6-Pack at
 * 5.40×, every Subscribe spelling at 0.90×.
 *
 * Anything unrecognised falls to ×1, the most expensive interpretation, so an
 * invented label can never buy a discount.
 */
/* NOTE on stacking: for a signed-in practitioner the subscribe multiplier
 * compounds with their account discount (10% off retail + subscribe 0.9 =
 * 19% off, verified in the 2026-08-18 smoke test). Parker's call, same day:
 * KEEP the compounding — subscribe acts as a loyalty kicker on top of account
 * terms. Do not "fix" this without a new decision from him. */
export function packMultiplier(bundleLabel: string): number {
  const l = (bundleLabel || '').toLowerCase();
  if (l.includes('6-pack') || l.includes('6 pack')) return 6 * 0.9;
  if (l.includes('3-pack') || l.includes('3 pack')) return 3 * 0.95;
  if (l.includes('subscribe')) return 0.9;
  return 1;
}

/**
 * True when the line's tier already carries a discount (Subscribe & Save,
 * 3-Pack, 6-Pack). These lines are NOT eligible for a discount code: one
 * offer per item. Before 2026-10-01 a code applied on top of the tier price,
 * so a 6-pack with WELCOME15 was 23.5% off and a Subscribe cart with a
 * 20% code was 28% off; the order history shows fourteen such orders.
 */
export function hasTierDiscount(bundleLabel: string): boolean {
  return packMultiplier(bundleLabel) !== 1;
}

/**
 * Sale codes that set their own line rules instead of the one-offer-per-item
 * rule above (Parker, 2026-11-27).
 *
 * BLACKFRIDAY: the code's percent applies to every one-time line, single
 * vials and multi-packs alike, on top of pack pricing. Subscribe & Save lines
 * do not get the sale percent; they get `subscribeExtraPct` off instead, on
 * top of their own 10%. The percent itself and the end date live on the
 * Discount row. Keys are lowercase.
 */
const SALE_CODES: Record<string, { subscribeExtraPct: number }> = {
  blackfriday: { subscribeExtraPct: 10 },
};

function isSubscribeLine(bundleLabel: string): boolean {
  return (bundleLabel || '').toLowerCase().includes('subscribe');
}

export type CartLineIn = {
  handle: string;
  title: string;
  bundleLabel: string;
  unitCents: number;
  qty: number;
  imageUrl?: string;
};

export type PricedCart = {
  lines: CartLineIn[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  discountCode: string | null;
  affiliateId: string | null;
  affiliateSlug: string | null;
  /** How the affiliate was found: their code typed, the referral cookie, or the
   *  customer's evergreen lock from an earlier commissioned order. */
  attributionVia: 'discount_code' | 'cookie' | 'evergreen' | null;
  /** Approved practitioner whose session priced this cart, if any. */
  practitionerApplicationId: string | null;
  /**
   * Cents of the cart that a code could NOT touch because those lines already
   * carry a tier discount (Subscribe & Save, multi-pack). Lets the checkout
   * say "applied to full-price items only" instead of leaving the buyer to
   * wonder why the number is smaller than the code promised.
   */
  codeIneligibleCents: number;
  /**
   * The Merit promo code the buyer typed that was replaced by their affiliate's
   * code (uppercase), or null. Affiliate customers get the affiliate's offer.
   */
  codeSwappedFrom: string | null;
};

export type PriceCartError = { error: string; field?: string; status: number };

export function isPriceError(v: PricedCart | PriceCartError): v is PriceCartError {
  return (v as PriceCartError).error !== undefined;
}

/** Shape-validate and clamp client-supplied cart lines. */
export function sanitizeCartLines(lines: unknown): CartLineIn[] | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const out: CartLineIn[] = [];
  for (const raw of lines as any[]) {
    if (
      !raw || typeof raw.title !== 'string' || typeof raw.bundleLabel !== 'string'
      || typeof raw.unitCents !== 'number' || raw.unitCents <= 0
      || typeof raw.qty !== 'number' || raw.qty <= 0
    ) {
      return null;
    }
    out.push({
      handle: String(raw.handle || ''),
      title: raw.title,
      bundleLabel: raw.bundleLabel,
      unitCents: Math.round(raw.unitCents),
      qty: Math.min(Math.round(raw.qty), 99),
      imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : undefined,
    });
  }
  return out;
}

/**
 * Apply practitioner pricing, resolve the discount + affiliate, and compute
 * the totals. `lines` is mutated in place for practitioner re-pricing, matching
 * the original behaviour.
 */
export async function priceCart(args: {
  lines: CartLineIn[];
  discountCodeInput?: string;
  buyerEmail?: string | null;
  shipping?: { line1?: string | null; zip?: string | null } | null;
  /** Ad vendor's ClickGo click id, when the buyer came from one. */
  clickGoId?: string | null;
}): Promise<PricedCart | PriceCartError> {
  const lines = args.lines;
  const discountCodeInput = (args.discountCodeInput ?? '').trim();

  // A sale from the ad vendor's (BHS) click pays their rep a first-order
  // commission, so it takes no Merit discount and credits no Merit affiliate:
  // the two offers never stack (Parker, 2026-10-07).
  const vendorClick = !!normalizeClickGoId(args.clickGoId);
  const vendorTestCode = VENDOR_TEST_CODES.has(discountCodeInput.toLowerCase());
  if (vendorClick && discountCodeInput && !vendorTestCode) {
    return { error: "Discount codes can't be used on this order.", field: 'discountCode', status: 400 };
  }
  // The vendor's test code only works on a vendor click.
  if (vendorTestCode && !vendorClick) {
    return { error: "This code isn't valid.", field: 'discountCode', status: 400 };
  }

  // ── Authoritative line pricing ─────────────────────────────────────────
  // EVERY line's unit price is re-derived here from the database. The client's
  // `unitCents` is discarded, not adjusted.
  //
  // It used to be trusted: sanitizeCartLines only checks that unitCents is a
  // positive number, and the subtotal was computed straight from it, so a cart
  // edited in localStorage was charged at whatever price it claimed — a $99.99
  // vial for $0.01 produced a $0.01 PaymentIntent. The practitioner block below
  // was the only thing that ever touched the number, and it scaled the client's
  // figure by a ratio rather than replacing it.
  //
  // Re-deriving also makes practitioner pricing correct at checkout instead of
  // incidental. The storefront resolves prices through priceFor(); this now
  // calls the SAME resolver rather than keeping a second copy of the waterfall
  // that has to be kept in step with it by hand.
  const pricingCtx = await getPricingContext();
  const practitionerSession = pricingCtx.session;

  {
    const stackSlugs = [...new Set(
      lines.filter((l) => l.handle.startsWith('stack:'))
           .map((l) => l.handle.slice('stack:'.length)),
    )];
    const supplyHandles = [...new Set(
      lines.filter((l) => l.handle.startsWith('supply:'))
           .map((l) => l.handle.slice('supply:'.length)),
    )];
    // Stack members are hardcoded in STACK_TEMPLATES, so they go through the
    // same forwarding as cart lines.
    const rawStackMembers = stackSlugs.flatMap(
      (s) => STACK_TEMPLATES.find((t) => t.slug === s)?.handles ?? [],
    );

    // Forward retired handles BEFORE pricing. Pricing fails closed on any
    // handle it can't find, so without this a renamed product would make every
    // cart, reorder link and abandoned-cart recovery still carrying the old
    // handle unpurchasable. Rewriting line.handle also means the order records
    // the product under its current name.
    const forward = await resolveHandles([
      ...lines.map((l) => l.handle),
      ...rawStackMembers,
    ]);
    const current = (h: string) => forward.get(h) ?? h;
    const renamedLines = lines.filter((l) => forward.has(l.handle));
    for (const line of lines) line.handle = current(line.handle);

    const productHandles = [...new Set(
      lines.filter((l) => !l.handle.startsWith('supply:') && !l.handle.startsWith('stack:'))
           .map((l) => l.handle).filter(Boolean),
    )];
    const stackMemberHandles = rawStackMembers.map(current);

    const [products, supplies] = await Promise.all([
      productHandles.length + stackMemberHandles.length > 0
        ? prisma.product.findMany({
            where: { handle: { in: [...new Set([...productHandles, ...stackMemberHandles])] } },
            select: { handle: true, priceCents: true, physicianPriceCents: true, status: true, title: true, vialSize: true, imageUrl: true },
          })
        : Promise.resolve([]),
      supplyHandles.length > 0
        ? prisma.supplyProduct.findMany({
            where: { handle: { in: supplyHandles } },
            select: { handle: true, priceCents: true, clinicPriceCents: true },
          })
        : Promise.resolve([]),
    ]);
    const productMap = new Map(products.map((p) => [p.handle, p]));
    const supplyMap = new Map(supplies.map((p) => [p.handle, p]));

    // A line carried in under a retired handle still has the name and
    // thumbnail it was added with. When the rename retired that name, it must
    // not be written into the order, the Stripe line item or the email.
    for (const line of renamedLines) {
      const p = productMap.get(line.handle);
      if (!p) continue;
      line.title = productDisplayName(p);
      if (p.imageUrl) line.imageUrl = p.imageUrl;
    }

    /** Per-vial price this buyer is entitled to, via the shared resolver. */
    const perVial = (handle: string): number | null => {
      const p = productMap.get(handle);
      if (!p || p.priceCents <= 0) return null;
      /* DRAFT products are not for sale. `status` was already selected here
         but never tested, so anything unpublished — placeholder price, no
         stock, no COA — could be bought by anyone who had the direct PDP
         URL. Returning null makes the caller fail closed with "no longer
         available". Admins can still put a draft on a MANUAL order, which
         is a deliberate, authenticated action. */
      if (p.status !== 'ACTIVE') return null;
      return priceFor(
        { handle, priceCents: p.priceCents, physicianPriceCents: p.physicianPriceCents },
        pricingCtx,
      ).effectivePriceCents;
    };

    for (const line of lines) {
      let authoritative: number | null = null;

      if (line.handle.startsWith('stack:')) {
        const tpl = STACK_TEMPLATES.find((t) => t.slug === line.handle.slice('stack:'.length));
        if (tpl) {
          const parts = tpl.handles.map(current).map(perVial);
          if (parts.every((c): c is number => c != null)) {
            const sum = parts.reduce((a, b) => a + b, 0);
            authoritative = Math.round(sum * (1 - tpl.bundleDiscountPct / 100));
          }
        }
      } else if (line.handle.startsWith('supply:')) {
        const s = supplyMap.get(line.handle.slice('supply:'.length));
        if (s && s.priceCents > 0) {
          // Clinic pricing on supply mirrors the peptide rule: session-gated,
          // never exposed to retail buyers.
          authoritative =
            practitionerSession && s.clinicPriceCents && s.clinicPriceCents > 0
              ? s.clinicPriceCents
              : s.priceCents;
        }
      } else {
        const base = perVial(line.handle);
        if (base != null) authoritative = Math.round(base * packMultiplier(line.bundleLabel));
      }

      if (authoritative == null || authoritative <= 0) {
        // Fail closed. A line we cannot price from our own records is not a
        // line we should quietly charge the client's number for.
        return {
          error: `${line.title} is no longer available. Remove it from your cart to continue.`,
          field: 'lines',
          status: 400,
        };
      }
      line.unitCents = Math.max(1, authoritative);
    }
  }

  const subtotalCents = lines.reduce((sum, l) => sum + l.unitCents * l.qty, 0);

  // ── Who does this buyer belong to? ─────────────────────────────────────
  // Resolved BEFORE the code, because it decides what the code may be.
  //   cookie    `merit_ref` from an affiliate link, this visit (30 days)
  //   evergreen the customer's lock from an earlier commissioned order
  // A typed affiliate code (below) still beats both: the affiliate whose code
  // the buyer typed is the one they meant. A vendor (BHS) click credits no
  // Merit affiliate at all.
  let referrer: { id: string; slug: string; discountCode: string; via: 'cookie' | 'evergreen' } | null = null;
  if (!vendorClick) {
    const cookieSlug = (await cookies()).get('merit_ref')?.value ?? null;
    if (cookieSlug) {
      const aff = await prisma.affiliate.findUnique({
        where: { slug: cookieSlug },
        select: { id: true, slug: true, status: true, discountCode: true },
      });
      if (aff && aff.status === 'ACTIVE' && aff.discountCode) {
        referrer = { id: aff.id, slug: aff.slug, discountCode: aff.discountCode.toLowerCase(), via: 'cookie' };
      }
    }
    if (!referrer && args.buyerEmail) {
      const ever = await evergreenAffiliateFor(args.buyerEmail);
      if (ever) referrer = { ...ever, via: 'evergreen' };
    }
  }

  // ── Which code applies ─────────────────────────────────────────────────
  // An affiliate's customer gets the affiliate's offer, never Merit's: a house
  // promo code (BLACKFRIDAY, WELCOME15, a loyalty thank-you) typed by a
  // referred or locked buyer is swapped for the affiliate's own code, and the
  // checkout says so. Before this, WELCOME15 typed by a referred buyer took
  // the 15% AND, as an "ad funnel" code, cancelled the affiliate's credit;
  // BLACKFRIDAY typed by a customer whose cookie had lapsed credited nobody.
  // Employee and friends-and-family codes are Merit's own people and are
  // left alone (INTERNAL_CODES).
  let effectiveCodeInput = discountCodeInput;
  let codeSwappedFrom: string | null = null;
  if (discountCodeInput && referrer && !isInternalCode(discountCodeInput)) {
    const typed = discountCodeInput.toLowerCase();
    if (typed !== referrer.discountCode) {
      const typedAffiliate = await prisma.affiliate.findUnique({
        where: { discountCode: typed },
        select: { id: true },
      });
      // Another affiliate's code stays: the buyer chose them. Anything else
      // that is not an affiliate code is a Merit offer, and is replaced.
      if (!typedAffiliate) {
        codeSwappedFrom = discountCodeInput.toUpperCase();
        effectiveCodeInput = referrer.discountCode;
      }
    }
  }

  // ── Discount-eligible subtotal ─────────────────────────────────────────
  // Supply-line products (collagen dressings, compression, wound care) are
  // NEVER discountable, and the discount is computed against the peptide
  // subtotal only.
  //
  // This is a compliance rule, not a merchandising preference. These items are
  // billed by the purchasing clinic to a payer, and a discount on an item
  // reimbursed by a federal healthcare program has to satisfy the Anti-Kickback
  // Statute discount safe harbor — which requires the discount be disclosed and
  // accurately reported by the buyer on its cost report or claim. A percentage
  // code applied silently at checkout does none of that. Cheaper to make these
  // ineligible than to build disclosure plumbing for a promo code.
  //
  // Identified by the `supply:` handle prefix set in SupplyAddToCart, the same
  // convention the cart already uses for `stack:`.
  //
  // Lines already priced at a discounted tier (Subscribe & Save, 3-Pack,
  // 6-Pack) are likewise excluded: one offer per item, by Parker's rule of
  // 2026-10-01. A code still applies to the full-price lines in the same cart.
  //
  // A sale code (SALE_CODES) replaces that rule with its own: its percent
  // covers every one-time line including multi-packs, and Subscribe lines get
  // a smaller extra percent instead. Judged on the code that actually applies.
  const sale = SALE_CODES[effectiveCodeInput.toLowerCase()] ?? null;
  const isSupply = (l: CartLineIn) => l.handle.startsWith('supply:');
  const codeEligible = (l: CartLineIn) =>
    !isSupply(l) && (sale ? !isSubscribeLine(l.bundleLabel) : !hasTierDiscount(l.bundleLabel));
  const discountableCents = lines
    .filter(codeEligible)
    .reduce((sum, l) => sum + l.unitCents * l.qty, 0);
  const saleSubscribeCents = sale
    ? lines.filter((l) => !isSupply(l) && isSubscribeLine(l.bundleLabel)).reduce((sum, l) => sum + l.unitCents * l.qty, 0)
    : 0;
  const codeIneligibleCents = sale
    ? 0
    : lines
        .filter((l) => !isSupply(l) && hasTierDiscount(l.bundleLabel))
        .reduce((sum, l) => sum + l.unitCents * l.qty, 0);

  // ── Discount + attribution ─────────────────────────────────────────────
  let affiliateId: string | null = null;
  let affiliateSlug: string | null = null;
  let discountCode: string | null = null;
  let discountCents = 0;
  let freeShipping = false;
  let attributionVia: PricedCart['attributionVia'] = null;

  if (effectiveCodeInput) {
    if (discountableCents <= 0 && saleSubscribeCents <= 0) {
      if (codeSwappedFrom) {
        // The affiliate's code does not stack on pack or subscription pricing.
        // The buyer did not type this code, so it is not an error: the cart
        // keeps its pack prices, the affiliate keeps the sale, and the
        // checkout explains why no code is showing.
        effectiveCodeInput = '';
      } else {
        return {
          error:
            codeIneligibleCents > 0
              ? 'This code cannot be combined with Subscribe & Save or multi-pack pricing, which already include a discount. Switch those items to one-time, single pricing to use the code.'
              : 'Discount codes cannot be applied to clinical supply orders.',
          field: 'discountCode',
          status: 400,
        };
      }
    }
  }

  if (effectiveCodeInput) {
    const cartQuantity = lines
      .filter(codeEligible)
      .reduce((sum, l) => sum + l.qty, 0);
    // Validated against the DISCOUNTABLE subtotal, not the cart total — a
    // minimum-spend code must not be unlocked by supply lines it can't apply to.
    const v = await validateDiscountCode(effectiveCodeInput, {
      subtotalCents: discountableCents > 0 ? discountableCents : saleSubscribeCents,
      buyerEmail: args.buyerEmail ?? null,
      shipping: args.shipping ?? null,
      cartQuantity,
    });
    if (!v.ok) {
      // A swapped-in affiliate code that fails validation (affiliate suspended
      // between lookup and here) is not the buyer's problem: fall back to no
      // code rather than an error about a code they never typed.
      if (!codeSwappedFrom) return { error: v.error, field: 'discountCode', status: 400 };
    } else {
      discountCode = v.code;
      // Clamped: a fixed-amount code must never eat into the supply lines.
      discountCents = discountableCents > 0 ? Math.min(v.discountCents, discountableCents) : 0;
      // Sale codes: Subscribe lines take the smaller extra percent instead.
      if (sale) discountCents += Math.floor((saleSubscribeCents * sale.subscribeExtraPct) / 100);
      freeShipping = v.freeShipping;
      if (v.source === 'affiliate') {
        // Affiliate codes carry their own attribution — this wins over the
        // cookie and the evergreen lock.
        affiliateId = v.affiliateId;
        affiliateSlug = v.affiliateSlug;
        attributionVia = 'discount_code';
      }
      // Manual codes apply the discount but carry no affiliate: a buyer who
      // typed an internal (employee / F&F) code is one of Merit's own and
      // credits nobody, even when their email is locked to an affiliate.
    }
  }

  if (!affiliateId && referrer && !isInternalCode(discountCode)) {
    affiliateId = referrer.id;
    affiliateSlug = referrer.slug;
    attributionVia = referrer.via;
    // The cookie or lock credits the affiliate; only the affiliate's code
    // (typed, or swapped in above) gives the buyer the 10% off.
  }

  const shippingCents = freeShipping
    ? 0
    : subtotalCents - discountCents >= FREE_SHIPPING_CENTS_THRESHOLD
      ? 0
      : FLAT_SHIPPING_CENTS;

  return {
    lines,
    subtotalCents,
    discountCents,
    shippingCents,
    totalCents: subtotalCents - discountCents + shippingCents,
    discountCode,
    affiliateId,
    affiliateSlug,
    attributionVia,
    practitionerApplicationId: practitionerSession?.applicationId ?? null,
    codeIneligibleCents,
    codeSwappedFrom,
  };
}
