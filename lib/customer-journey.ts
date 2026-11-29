/**
 * Customer lifecycle engine: the emails after a purchase. Run daily by
 * /api/cron/customer-emails. Five beats, each sent at most
 * once per order (templates in lib/lifecycle-emails.ts):
 *
 *   post_delivery  on delivery, or shipped   orderDelivered: did it land right, plus the
 *                  +5d to 21d if unconfirmed  customer's thank-you code (lib/loyalty-offer.ts)
 *   replenishment  paidAt +20d to 41d       orderReorder: one-click reorder, pack pricing
 *   pairs          paidAt +42d to 59d       orderPairs: what gets ordered with theirs
 *   winback        paidAt +60d to 89d       orderReady: one click, ships in 1 to 2 business days
 *   lastnote       paidAt +90d to 150d      orderLastNote, then quiet
 *
 * The days come from Merit's own orders (2026-11-29): the median second
 * order lands 24 days after the first, 60% within 30 days and 90% within 60.
 * So the reorder email goes at day 20, and win-back starts at day 60.
 *
 * Dedupe: an OrderEvent (kind CONFIRMATION_EMAIL_SENT) with
 * metadata.lifecycle = <beat>. The OrderEventKind enum is frozen in Postgres
 * (pooler can't migrate), so the marker lives in metadata, and the admin
 * timeline shows these sends for free.
 *
 * Suppression: any NewsletterSubscriber row with isSubscribed=false for the
 * customer's email blocks all beats. Every beat after the check-in fires only
 * while the order is still the customer's LATEST: a newer purchase stops the
 * old order's emails and starts its own clock.
 */
import 'server-only';
import { prisma } from './db';
import { sendEmail } from './email';
import { recordOrderEvent, generateLookupToken, lookupUrlFor } from './orders';
import { orderDelivered, orderReorder, orderPairs, orderReady, orderLastNote, type OrderEmailData } from './lifecycle-emails';
import { loyaltyCodeFor } from './loyalty-offer';
import { lineupProduct, orderedWith, productImages } from './top-products';
import { reorderUrlFor } from './reorder';
import { unsubUrl } from './prospect-journey';
import { SITE } from './marketing-email-shell';

const DAY = 24 * 3600 * 1000;
// Per-beat, per-run ceiling. Volumes are small; this is a backlog guard.
const BEAT_CAP = 40;
// Orders that count as "successful" for lifecycle purposes.
const OK_STATUSES = ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'] as const;

type BeatResult = { sent: number; skipped: number; errors: number };
export type CustomerTickResult = Record<'postDelivery' | 'replenishment' | 'pairs' | 'winback' | 'lastNote', BeatResult>;

function daysAgo(now: Date, n: number): Date {
  return new Date(now.getTime() - n * DAY);
}

async function alreadySent(orderId: string, beat: string): Promise<boolean> {
  const hit = await prisma.orderEvent.findFirst({
    where: { orderId, metadata: { path: ['lifecycle'], equals: beat } },
    select: { id: true },
  });
  return Boolean(hit);
}

async function isSuppressed(email: string): Promise<boolean> {
  const row = await prisma.newsletterSubscriber.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { isSubscribed: true },
  });
  return row ? !row.isSubscribed : false;
}

async function hasNewerOrder(customerId: string, paidAt: Date): Promise<boolean> {
  const newer = await prisma.order.findFirst({
    where: { customerId, paidAt: { gt: paidAt }, status: { in: [...OK_STATUSES] } },
    select: { id: true },
  });
  return Boolean(newer);
}

async function markSent(orderId: string, beat: string, emailId: string | null, to: string) {
  await recordOrderEvent({
    orderId,
    kind: 'CONFIRMATION_EMAIL_SENT',
    message: `Lifecycle email sent (${beat}) to ${to}.`,
    metadata: { lifecycle: beat, email_id: emailId },
  });
}

type Rendered = { subject: string; html: string; text: string };
type Beat = {
  key: string;
  /** Which timestamp the window is measured from. */
  by: 'shippedAt' | 'paidAt';
  fromDays: number;
  toDays: number;
  /** Skip when the customer has ordered again since. */
  latestOnly: boolean;
  /** Return null to skip this order (nothing worth sending). */
  render: (d: OrderEmailData, extra: { leadHandle: string | null; handles: string[]; email: string; confirmed: boolean; dry: boolean }) => Promise<Rendered | null>;
};

const BEATS: Beat[] = [
  // Sent when delivery is confirmed. Confirmations rarely reach us (5 of 474
  // shipped orders had one on 2026-11-29), so an order still marked shipped
  // after 5 days gets the same email worded as a question. It issues the
  // customer's thank-you code; a dry run only looks one up.
  {
    key: 'post_delivery', by: 'shippedAt', fromDays: 5, toDays: 21, latestOnly: false,
    render: async (d, x) => orderDelivered({ ...d, confirmed: x.confirmed, loyalty: await loyaltyCodeFor(x.email, { create: !x.dry }) }),
  },
  {
    key: 'replenishment', by: 'paidAt', fromDays: 20, toDays: 41, latestOnly: true,
    render: async (d, x) => orderReorder({ ...d, pack: x.leadHandle ? await lineupProduct(x.leadHandle).catch(() => null) : null, loyalty: await loyaltyCodeFor(x.email, { create: false }) }),
  },
  {
    key: 'pairs', by: 'paidAt', fromDays: 42, toDays: 59, latestOnly: true,
    render: async (d, x) => {
      const pairs = x.leadHandle ? await orderedWith(x.leadHandle, x.handles, 2).catch(() => []) : [];
      return pairs.length ? orderPairs({ ...d, pairs }) : null;
    },
  },
  { key: 'winback', by: 'paidAt', fromDays: 60, toDays: 89, latestOnly: true, render: async (d) => orderReady(d) },
  { key: 'lastnote', by: 'paidAt', fromDays: 90, toDays: 150, latestOnly: true, render: async (d) => orderLastNote(d) },
];

const isSupply = (title: string) => /bacteriostatic/i.test(title);

async function tickBeat(beat: Beat, now: Date, dry: boolean): Promise<BeatResult> {
  const r: BeatResult = { sent: 0, skipped: 0, errors: 0 };
  const window = { gte: daysAgo(now, beat.toDays), lte: daysAgo(now, beat.fromDays) };
  const orders = await prisma.order.findMany({
    where: beat.by === 'shippedAt'
      ? { OR: [{ status: 'DELIVERED', deliveredAt: { gte: daysAgo(now, 10) } }, { status: 'SHIPPED', shippedAt: window }] }
      : { status: { in: [...OK_STATUSES] }, paidAt: window },
    include: { lines: { select: { handle: true, title: true, imageUrl: true } } },
    orderBy: { [beat.by]: 'asc' },
    take: BEAT_CAP * 3,
  });

  for (const o of orders) {
    if (r.sent >= BEAT_CAP) break;
    try {
      if (await alreadySent(o.id, beat.key)) { r.skipped++; continue; }
      if (beat.latestOnly && o.paidAt && (await hasNewerOrder(o.customerId, o.paidAt))) { r.skipped++; continue; }
      if (await isSuppressed(o.customerEmail)) { r.skipped++; continue; }

      // The headline item is the first thing in the order that is not a supply.
      const lead = o.lines.find((l) => !isSupply(l.title)) ?? o.lines[0];
      // A dry run must not write anything, and minting a link writes a row.
      const token = dry ? 'dry-run' : await generateLookupToken(o.id, o.customerEmail);
      const data: OrderEmailData = {
        firstName: o.customerName.split(/\s+/)[0] || 'there',
        primaryProductTitle: lead?.title || 'your last order',
        productImageUrl: lead?.imageUrl || (lead ? (await productImages([lead.handle])).get(lead.handle) : null) || null,
        otherItemCount: Math.max(0, o.lines.length - 1),
        orderUrl: lookupUrlFor(o.id, token),
        reorderUrl: reorderUrlFor(o.id),
        unsubscribeUrl: unsubUrl(o.customerEmail),
      };
      const mail = await beat.render(data, {
        leadHandle: lead?.handle ?? null,
        handles: o.lines.map((l) => l.handle),
        email: o.customerEmail,
        confirmed: o.status === 'DELIVERED',
        dry,
      });
      if (!mail) { r.skipped++; continue; }
      if (dry) { r.sent++; continue; }

      const res = await sendEmail({
        to: o.customerEmail, subject: mail.subject, html: mail.html, text: mail.text,
        stream: 'marketing', unsubscribeUrl: unsubUrl(o.customerEmail),
        tags: [{ name: 'type', value: 'lifecycle' }, { name: 'beat', value: beat.key }],
      });
      if (!res.ok) throw new Error(res.error);
      await markSent(o.id, beat.key, res.id, o.customerEmail);
      r.sent++;
    } catch (err) {
      console.error(`[customer-tick] ${beat.key} failed for order ${o.id}`, err);
      r.errors++;
    }
  }
  return r;
}

/** `dry` counts what would be sent today without sending or marking anything. */
export async function tickCustomers(now: Date = new Date(), opts: { dry?: boolean } = {}): Promise<CustomerTickResult> {
  const dry = Boolean(opts.dry);
  const [postDelivery, replenishment, pairs, winback, lastNote] = [
    await tickBeat(BEATS[0], now, dry),
    await tickBeat(BEATS[1], now, dry),
    await tickBeat(BEATS[2], now, dry),
    await tickBeat(BEATS[3], now, dry),
    await tickBeat(BEATS[4], now, dry),
  ];
  return { postDelivery, replenishment, pairs, winback, lastNote };
}
