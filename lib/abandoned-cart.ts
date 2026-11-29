import 'server-only';
import { prisma } from '@/lib/db';
import { sendEmail } from '@/lib/email';
import { unsubUrl } from './prospect-journey';
import { priceCart } from '@/lib/checkout-pricing';
import { WELCOME_CODE, WELCOME_PCT } from '@/lib/welcome-offer';
import { cartSaved, cartNext, cartLastNote, type CartData, type CartOffer } from '@/lib/lifecycle-emails';

/**
 * Abandoned-cart engine.
 *
 *   recordAbandonedCart()  — upsert the live cart for an email (called the
 *                            moment a valid email is typed at /checkout).
 *   markCartsRecovered()   — flip carts RECOVERED when a paid order lands.
 *   sweepAbandonedCarts()  — cron: email shoppers who left a cart behind.
 *                            Three emails per cart (lib/lifecycle-emails.ts):
 *                            cartSaved at 1 hour, cartNext a day later,
 *                            cartLastNote two days after that.
 *
 * Recovery EMAILS are an outward-facing action, so they're OFF until the
 * operator sets ABANDONED_CART_RECOVERY=on. Capture + visibility always run;
 * only the automated nudge is gated. Every write is wrapped so a missing
 * table (pre-migration) or a flaky DB never breaks checkout.
 */

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');

/** Automated recovery email is opt-in (outward-facing). Default OFF. */
export const recoveryEmailsEnabled = process.env.ABANDONED_CART_RECOVERY === 'on';

// Wait this long after the LAST cart activity before treating it as abandoned.
const GRACE_MS = 60 * 60 * 1000; // 1 hour
// Don't start on a cart older than this: a very late first email reads as creepy.
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const HOUR_MS = 60 * 60 * 1000;
// Wait after the previous email before sending the next one.
const STEP_GAP_MS = [0, 23 * HOUR_MS, 48 * HOUR_MS];
// Sitewide sale codes worth naming in a cart email while their window is open.
const SALE_CODE_KEYS = ['blackfriday'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AbandonedLine = {
  handle: string;
  title: string;
  bundleLabel: string;
  unitCents: number;
  qty: number;
  imageUrl?: string;
  components?: string[];
};

/** Coerce untrusted client `lines` into a clean, bounded array. */
function sanitize(lines: unknown): AbandonedLine[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((l): l is Record<string, unknown> =>
      !!l && typeof (l as any).handle === 'string' && typeof (l as any).title === 'string')
    .slice(0, 50)
    .map((l) => ({
      handle: String(l.handle),
      title: String(l.title),
      bundleLabel: String(l.bundleLabel ?? 'Single'),
      unitCents: Math.max(0, Math.round(Number(l.unitCents) || 0)),
      qty: Math.max(1, Math.round(Number(l.qty) || 1)),
      imageUrl: l.imageUrl ? String(l.imageUrl) : undefined,
      components: Array.isArray(l.components) ? (l.components as unknown[]).map(String) : undefined,
    }));
}

/**
 * Upsert the living cart for an email. One row per email; reopens a
 * RECOVERED row if the shopper starts a fresh cart. emailCount is left
 * untouched here, so a shopper who got the series and never bought is not
 * sent it again; a purchase resets it (markCartsRecovered).
 */
export async function recordAbandonedCart(input: {
  email: string;
  lines: unknown;
  referralCode?: string | null;
  referralSlug?: string | null;
  source?: string;
}): Promise<{ ok: boolean }> {
  const email = String(input.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false };
  const lines = sanitize(input.lines);
  if (lines.length === 0) return { ok: false };

  const itemCount = lines.reduce((n, l) => n + l.qty, 0);
  const subtotalCents = lines.reduce((s, l) => s + l.unitCents * l.qty, 0);
  const referralCode = input.referralCode ? String(input.referralCode).toUpperCase() : null;
  const referralSlug = input.referralSlug ? String(input.referralSlug) : null;
  const source = input.source ? String(input.source) : 'checkout';

  try {
    await prisma.abandonedCart.upsert({
      where: { email },
      update: {
        lines: lines as any,
        itemCount,
        subtotalCents,
        referralCode,
        referralSlug,
        source,
        status: 'OPEN',
        recoveredAt: null,
      },
      create: { email, lines: lines as any, itemCount, subtotalCents, referralCode, referralSlug, source },
    });
    return { ok: true };
  } catch (err) {
    console.error('[abandoned-cart] record failed', err);
    return { ok: false };
  }
}

/** Mark any open carts for these emails RECOVERED (a paid order landed). */
export async function markCartsRecovered(emails: (string | null | undefined)[]): Promise<void> {
  const uniq = Array.from(
    new Set(emails.map((e) => String(e ?? '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e))),
  );
  if (uniq.length === 0) return;
  try {
    await prisma.abandonedCart.updateMany({
      where: { email: { in: uniq }, status: { not: 'RECOVERED' } },
      data: { status: 'RECOVERED', recoveredAt: new Date(), emailCount: 0 },
    });
  } catch (err) {
    console.error('[abandoned-cart] markRecovered failed', err);
  }
}

type SweepCart = {
  id: string;
  email: string;
  lines: unknown;
  subtotalCents: number;
  referralCode: string | null;
  recoverToken: string;
  emailCount: number;
  createdAt: Date;
};

/** A sitewide sale that is open right now, if any. */
async function liveSale(now: Date): Promise<{ code: string; pct: number; endsLabel?: string } | null> {
  try {
    const row = await prisma.discount.findFirst({
      where: {
        code: { in: SALE_CODE_KEYS },
        type: 'PERCENT',
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
      select: { code: true, value: true, endsAt: true },
    });
    if (!row) return null;
    return {
      code: row.code.toUpperCase(),
      pct: Math.round(row.value / 100),
      endsLabel: row.endsAt
        ? new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Chicago' }).format(row.endsAt)
        : undefined,
    };
  } catch {
    return null;
  }
}

/** What a code takes off this cart, by the checkout's own pricing. Null when it would not apply. */
async function savingsFor(lines: AbandonedLine[], code: string, email: string): Promise<number | null> {
  try {
    const priced = await priceCart({
      lines: lines.map((l) => ({ handle: l.handle, title: l.title, bundleLabel: l.bundleLabel, unitCents: l.unitCents, qty: l.qty })),
      discountCodeInput: code,
      buyerEmail: email,
    });
    if ('error' in priced) return null;
    return priced.discountCents > 0 ? priced.discountCents : null;
  } catch {
    return null;
  }
}

/** Everything one cart email needs: the lines, and the code this shopper can use. */
export async function buildCartEmailData(cart: SweepCart, now = new Date()): Promise<CartData> {
  const lines = sanitize(cart.lines);

  // One code per order: a cart that already carries a code gets no second offer.
  let offer: CartOffer | null = null;
  if (!cart.referralCode) {
    const sale = await liveSale(now);
    if (sale) {
      const savingsCents = await savingsFor(lines, sale.code, cart.email);
      if (savingsCents) offer = { ...sale, kind: 'sale', savingsCents };
    }
    if (!offer) {
      const ordered = await prisma.order
        .findFirst({
          where: { customerEmail: { equals: cart.email, mode: 'insensitive' }, status: { not: 'PENDING_PAYMENT' } },
          select: { id: true },
        })
        .catch(() => ({ id: 'unknown' }));
      if (!ordered) {
        const savingsCents = await savingsFor(lines, WELCOME_CODE, cart.email);
        if (savingsCents) offer = { code: WELCOME_CODE, pct: WELCOME_PCT, kind: 'welcome', savingsCents };
      }
    }
  }

  return {
    lines: lines.map((l) => ({
      title: l.title,
      bundleLabel: l.bundleLabel,
      qty: l.qty,
      unitCents: l.unitCents,
      imageUrl: l.imageUrl ?? null,
    })),
    subtotalCents: cart.subtotalCents,
    recoverUrl: `${SITE_URL}/cart/recover/${cart.recoverToken}`,
    appliedCode: cart.referralCode,
    offer,
    unsubscribeUrl: unsubUrl(cart.email),
  };
}

const STEPS = [cartSaved, cartNext, cartLastNote];

/**
 * Cron sweep, meant to run hourly. Sends each open cart its next email when
 * it is due: the first an hour after the cart goes quiet, the second a day
 * after the first, the third two days after the second. No-ops entirely
 * unless recovery is enabled. Skips anyone who bought or unsubscribed.
 * `dry` reports what would be sent without sending or marking anything.
 */
export async function sweepAbandonedCarts(opts: { dry?: boolean } = {}): Promise<{
  enabled: boolean;
  scanned: number;
  emailed: number;
  recovered: number;
  skipped: number;
  byStep: number[];
}> {
  const byStep = [0, 0, 0];
  if (!recoveryEmailsEnabled && !opts.dry) {
    return { enabled: false, scanned: 0, emailed: 0, recovered: 0, skipped: 0, byStep };
  }

  const now = new Date();
  const t = now.getTime();
  const select = {
    id: true, email: true, lines: true, subtotalCents: true, referralCode: true,
    recoverToken: true, emailCount: true, createdAt: true,
  } as const;

  let candidates: SweepCart[] = [];
  try {
    candidates = await prisma.abandonedCart.findMany({
      where: {
        status: 'OPEN',
        subtotalCents: { gt: 0 },
        OR: [
          { emailCount: 0, updatedAt: { lt: new Date(t - GRACE_MS), gt: new Date(t - MAX_AGE_MS) } },
          { emailCount: 1, lastEmailedAt: { lt: new Date(t - STEP_GAP_MS[1]) } },
          { emailCount: 2, lastEmailedAt: { lt: new Date(t - STEP_GAP_MS[2]) } },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: 200,
      select,
    });
  } catch (err) {
    console.error('[abandoned-cart] sweep query failed', err);
    return { enabled: recoveryEmailsEnabled, scanned: 0, emailed: 0, recovered: 0, skipped: 0, byStep };
  }

  let emailed = 0;
  let recovered = 0;
  let skipped = 0;

  for (const cart of candidates) {
    // Don't email someone who actually bought (recovery write may have missed).
    try {
      const paid = await prisma.order.findFirst({
        where: {
          customerEmail: { equals: cart.email, mode: 'insensitive' },
          status: { not: 'PENDING_PAYMENT' },
          createdAt: { gte: cart.createdAt },
        },
        select: { id: true },
      });
      if (paid) {
        if (!opts.dry) {
          await prisma.abandonedCart.update({
            where: { id: cart.id },
            data: { status: 'RECOVERED', recoveredAt: new Date(), emailCount: 0 },
          });
        }
        recovered++;
        continue;
      }
      // Someone who unsubscribed gets no marketing email, cart or otherwise.
      const sub = await prisma.newsletterSubscriber.findUnique({ where: { email: cart.email }, select: { isSubscribed: true } });
      if (sub && !sub.isSubscribed) {
        skipped++;
        continue;
      }
    } catch {
      /* fall through and attempt the send */
    }

    const step = Math.min(cart.emailCount, STEPS.length - 1);
    if (opts.dry) {
      byStep[step]++;
      emailed++;
      continue;
    }

    const r = STEPS[step](await buildCartEmailData(cart, now));
    const res = await sendEmail({
      to: cart.email,
      subject: r.subject,
      html: r.html,
      text: r.text,
      stream: 'marketing',
      unsubscribeUrl: unsubUrl(cart.email),
      tags: [{ name: 'type', value: 'abandoned-cart' }, { name: 'step', value: String(step + 1) }],
    });

    // Mark as sent regardless of the result so a hard-bouncing address
    // isn't retried forever; a transient Resend blip is acceptable to miss.
    try {
      await prisma.abandonedCart.update({
        where: { id: cart.id },
        data: { emailCount: { increment: 1 }, lastEmailedAt: new Date() },
      });
    } catch {
      /* bookkeeping failure shouldn't abort the sweep */
    }

    if (res.ok) {
      emailed++;
      byStep[step]++;
    } else skipped++;
  }

  return { enabled: recoveryEmailsEnabled, scanned: candidates.length, emailed, recovered, skipped, byStep };
}
