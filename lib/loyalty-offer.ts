import 'server-only';
import crypto from 'crypto';
import { prisma } from './db';
import { isAffiliateCustomer } from './affiliate-customer';

/**
 * The thank-you code a customer gets when an order is delivered.
 *
 * One code per customer at a time: personal (tied to their email), one use,
 * percent off, with a real end date. Normal code rules apply at checkout, so
 * it works on single vials and packs keep their own discount.
 *
 * Changing the offer: edit these two values. Codes already issued keep the
 * terms they were issued with.
 */
export const LOYALTY_PCT = 10;
export const LOYALTY_DAYS = 60;

export type LoyaltyCode = { code: string; pct: number; endsAt: Date; endsLabel: string };

const TITLE = 'Loyalty thank-you';
const label = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Chicago' }).format(d);

/**
 * The customer's unused, unexpired loyalty code. With `create`, issues one
 * when they have none. Never throws: a failure returns null and the email
 * simply goes out without a code.
 */
export async function loyaltyCodeFor(email: string, opts: { create: boolean }): Promise<LoyaltyCode | null> {
  const who = email.trim().toLowerCase();
  if (!who) return null;
  try {
    // An affiliate's customer gets the affiliate's offer, never Merit's: no
    // thank-you code is issued or shown to them (Parker, 2026-12-01).
    if (await isAffiliateCustomer(who)) return null;
    const now = new Date();
    const live = await prisma.discount.findMany({
      where: { customerEmail: who, title: TITLE, status: 'ACTIVE', endsAt: { gt: now } },
      orderBy: { endsAt: 'desc' },
      select: { code: true, value: true, endsAt: true },
    });
    for (const d of live) {
      const used = await prisma.order.count({ where: { discountCode: d.code, status: { not: 'PENDING_PAYMENT' } } });
      if (used === 0 && d.endsAt) return { code: d.code.toUpperCase(), pct: Math.round(d.value / 100), endsAt: d.endsAt, endsLabel: label(d.endsAt) };
    }
    if (!opts.create) return null;

    const endsAt = new Date(now.getTime() + LOYALTY_DAYS * 24 * 3600 * 1000);
    // Letters and digits that are hard to misread, in case someone types it.
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const tail = Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
    const code = `thanks-${tail.toLowerCase()}`;
    await prisma.discount.create({
      data: {
        code,
        title: TITLE,
        type: 'PERCENT',
        value: LOYALTY_PCT * 100,
        method: 'CODE',
        maxUses: 1,
        oncePerCustomer: true,
        customerEmail: who,
        endsAt,
        createdByEmail: 'system:loyalty',
      },
    });
    return { code: code.toUpperCase(), pct: LOYALTY_PCT, endsAt, endsLabel: label(endsAt) };
  } catch (err) {
    console.error('[loyalty] could not load or issue a code', err);
    return null;
  }
}
