/**
 * Which affiliate a customer belongs to, from the customer's side.
 *
 * The live attribution path reads two signals at checkout: the affiliate's
 * code, typed, and the `merit_ref` cookie from an affiliate link. Both are
 * about THIS visit. Neither survives a new device, a cleared browser, or the
 * 30-day cookie window, so a customer an affiliate brought in months ago who
 * comes back through a Merit email and types BLACKFRIDAY looked like nobody's
 * customer: the affiliate was paid nothing, and the buyer took Merit's offer
 * instead of the affiliate's.
 *
 * CustomerAffiliateLink already records the evergreen lock (first affiliate to
 * earn on this email keeps the customer). This module reads it, so checkout,
 * the commission recorder, and every promotional email can ask one question:
 * does this customer belong to an affiliate?
 *
 * Policy (Parker, 2026-12-01):
 *   1. A customer locked to an affiliate credits that affiliate on every order,
 *      whatever code they type and whether or not the cookie is still there.
 *   2. Affiliate customers get the affiliate's offer, never Merit's. A house
 *      promo code typed by one is swapped for the affiliate's code at checkout,
 *      and they are excluded from every send that carries a Merit discount.
 */
import 'server-only';
import { prisma } from './db';

/**
 * Codes for Merit's own people. An employee or friends-and-family purchase is
 * not an affiliate sale: these never swap to an affiliate code and never earn
 * commission, even when the buyer's email happens to be locked to an
 * affiliate. Lowercase, as codes are stored.
 */
export const INTERNAL_CODES: ReadonlySet<string> = new Set(['team375disc20261117', 'meritfnf2026']);

export function isInternalCode(code: string | null | undefined): boolean {
  return !!code && INTERNAL_CODES.has(code.trim().toLowerCase());
}

export type EvergreenAffiliate = {
  id: string;
  slug: string;
  /** The affiliate's buyer code, lowercase as stored. */
  discountCode: string;
};

/**
 * The ACTIVE affiliate this email is locked to, or null. Reads the evergreen
 * link only; a suspended affiliate's customers are nobody's for pricing and
 * commission purposes (the recorder already pays suspended affiliates nothing).
 */
export async function evergreenAffiliateFor(email: string | null | undefined): Promise<EvergreenAffiliate | null> {
  const who = (email ?? '').trim().toLowerCase();
  if (!who) return null;
  try {
    const link = await prisma.customerAffiliateLink.findUnique({
      where: { customerEmail: who },
      select: { affiliate: { select: { id: true, slug: true, discountCode: true, status: true } } },
    });
    const a = link?.affiliate;
    if (!a || a.status !== 'ACTIVE' || !a.discountCode) return null;
    return { id: a.id, slug: a.slug, discountCode: a.discountCode.toLowerCase() };
  } catch (err) {
    console.error('[affiliate-customer] evergreen lookup failed', err);
    return null;
  }
}

/**
 * True when this email belongs to an affiliate: locked by a commission,
 * attributed to an affiliate on any paid order (the lock is written at
 * commission time, so an order whose commission never booked still counts),
 * or signed up to the list while carrying an affiliate's referral cookie
 * (tagged `affiliate-customer` / `referred-<slug>` by the newsletter route,
 * before any purchase). Used to keep Merit's discount emails away from
 * affiliates' customers and prospects.
 */
export async function isAffiliateCustomer(email: string | null | undefined): Promise<boolean> {
  const who = (email ?? '').trim().toLowerCase();
  if (!who) return false;
  try {
    const link = await prisma.customerAffiliateLink.findUnique({ where: { customerEmail: who }, select: { id: true } });
    if (link) return true;
    const order = await prisma.order.findFirst({
      where: { customerEmail: { equals: who, mode: 'insensitive' }, affiliateId: { not: null }, status: { not: 'PENDING_PAYMENT' } },
      select: { id: true },
    });
    if (order) return true;
    const sub = await prisma.newsletterSubscriber.findUnique({ where: { email: who }, select: { tags: true } });
    return !!sub?.tags?.some((t) => t === 'affiliate-customer' || t.startsWith('referred-'));
  } catch (err) {
    console.error('[affiliate-customer] lookup failed', err);
    // Fail closed for marketing: an email we cannot classify gets no discount send.
    return true;
  }
}

/**
 * Mark a subscriber row as an affiliate's customer, so the segregation is
 * visible in the list itself (admin filters, exports) and not only enforced
 * at send time. Upserts: the person may not be a subscriber yet. Best-effort.
 */
export async function tagAffiliateCustomer(email: string | null | undefined): Promise<void> {
  const who = (email ?? '').trim().toLowerCase();
  if (!who) return;
  try {
    const sub = await prisma.newsletterSubscriber.findUnique({ where: { email: who }, select: { id: true, tags: true } });
    if (sub) {
      if (!sub.tags.includes('affiliate-customer')) {
        await prisma.newsletterSubscriber.update({ where: { id: sub.id }, data: { tags: { push: 'affiliate-customer' } } });
      }
    } else {
      await prisma.newsletterSubscriber.create({
        data: { email: who, source: 'affiliate-lock', tags: ['affiliate-customer'], isSubscribed: true },
      });
    }
  } catch (err) {
    console.error('[affiliate-customer] tag failed', err);
  }
}

/**
 * Every affiliate customer's email, lowercase, for batch senders that pick an
 * audience in one query. Same definition as isAffiliateCustomer.
 */
export async function affiliateCustomerEmails(): Promise<Set<string>> {
  const [links, orders] = await Promise.all([
    prisma.customerAffiliateLink.findMany({ select: { customerEmail: true } }),
    prisma.order.findMany({
      where: { affiliateId: { not: null }, status: { not: 'PENDING_PAYMENT' } },
      select: { customerEmail: true },
      distinct: ['customerEmail'],
    }),
  ]);
  // The newsletter route tags every referred signup `affiliate-customer`
  // (alongside `referred-<slug>`), so one array match covers them.
  const referredSubs = await prisma.newsletterSubscriber.findMany({
    where: { tags: { has: 'affiliate-customer' } },
    select: { email: true, tags: true },
  });
  const out = new Set<string>();
  for (const l of links) out.add(l.customerEmail.trim().toLowerCase());
  for (const o of orders) out.add(o.customerEmail.trim().toLowerCase());
  for (const s of referredSubs) {
    if (s.tags.some((t) => t === 'affiliate-customer' || t.startsWith('referred-'))) out.add(s.email.trim().toLowerCase());
  }
  return out;
}
