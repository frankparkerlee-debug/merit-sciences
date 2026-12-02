/**
 * Consumer prospect drip — orchestration for the nurture track in
 * `prospect-emails.ts`. Runs off the existing NewsletterSubscriber row
 * (no separate journey table): `createdAt` = enrollment (day 0), and
 * `lastSentKey` / `lastSentAt` track progress.
 *
 * Day 0 is the instant welcome sent by /api/newsletter (signupWelcome), so this
 * drip starts at day 2 and runs to day 28: days 2, 5, 9, 14, 21, 28.
 *
 *   tickProspects()          — cron handler. Sends each subscriber their next
 *                              due email and advances the pointer.
 *   unsubUrl(email)          — signed one-click unsubscribe link for the footer.
 *   unsubscribeNewsletter()  — verify token + flip isSubscribed=false.
 */
import 'server-only';
import crypto from 'crypto';
import { prisma } from './db';
import { sendEmail } from './email';
import { signupPricing, signupWhatArrives, signupMostOrdered, signupLastNote, nurtureReliable, nurturePick, type LineupProduct, type TrackRecord } from './lifecycle-emails';
import { topProducts } from './top-products';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');
import { WELCOME_CODE as CODE } from './welcome-offer';
import { isAffiliateCustomer } from './affiliate-customer';
// Sign unsubscribe tokens with an existing server secret (never exposed).
const UNSUB_SECRET = process.env.UNSUB_SECRET || process.env.CRON_SECRET || 'merit-unsub-fallback';

type Rendered = { subject: string; html: string; text: string };
type ProspectEmailData = { code: string; unsubscribeUrl: string };
/** Loaded once per run and shared by every send. */
type Shared = { products: LineupProduct[]; record: TrackRecord };
type Step = { key: string; day: number; render: (d: ProspectEmailData, shared: Shared, email: string) => Rendered };

// The series after the instant welcome (sent by /api/newsletter at signup).
// `day` = days after the drip timer (dripStartedAt). It ends at day 28: of
// subscribers who buy, 93% do it within 30 days of signing up (Merit data,
// 2026-11-29), so later emails reach almost nobody who is still deciding.
const SEQUENCE: Step[] = [
  { key: 'signup-pricing', day: 2, render: (d, sh) => signupPricing({ ...d, product: sh.products[0] ?? null }) },
  { key: 'signup-arrives', day: 5, render: (d) => signupWhatArrives(d) },
  { key: 'signup-favorites', day: 9, render: (d, sh) => signupMostOrdered({ ...d, products: sh.products }) },
  { key: 'signup-holding', day: 14, render: (d) => signupLastNote(d) },
  { key: 'nurture-reliable', day: 21, render: (d, sh) => nurtureReliable({ ...d, record: sh.record }) },
  { key: 'nurture-pick', day: 28, render: (d, _sh, email) => nurturePick({ ...d, lanes: interestLanes(email) }) },
];
const LAST_KEY = SEQUENCE[SEQUENCE.length - 1].key;
// Keys from the series this one replaced. Anyone who was sent any of it is
// treated as finished, so nobody is walked through a second series.
const RETIRED_KEYS = [
  'prospect-proof', 'prospect-telegram', 'prospect-sourcing', 'prospect-vetting',
  'prospect-shipping', 'prospect-reengage', 'prospect-socialproof', 'prospect-lastcall',
];

// The research areas a subscriber can pick. Each tap enrolls them in that
// area's existing series (/enroll). Labels are research-framed, never outcomes.
const LANES: { key: string; label: string; sub: string }[] = [
  { key: 'cat-incretin', label: 'Weight and GLP-1s', sub: 'RT3, TZ2 and the rest of the class' },
  { key: 'cat-cellular', label: 'NAD+ and longevity', sub: 'Cellular-energy pathways' },
  { key: 'cat-gh-axis', label: 'Growth-hormone axis', sub: 'Secretagogues and IGF-1' },
  { key: 'cat-repair', label: 'Tissue repair', sub: 'BPC-157, GHK-Cu and blends' },
  { key: 'cat-neuro', label: 'Neuropeptides', sub: 'Selank and Semax' },
];
function interestLanes(email: string): { label: string; sub: string; href: string }[] {
  const t = unsubToken(email);
  const e = encodeURIComponent(email);
  return LANES.map((l) => ({ label: l.label, sub: l.sub, href: `${SITE_URL}/enroll?seq=${l.key}&e=${e}&t=${t}` }));
}

/** What Merit has actually done, counted from its own orders, so the reliability email never overstates. */
async function trackRecord(): Promise<TrackRecord> {
  try {
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
    const [shipped, recent, buyers] = await Promise.all([
      prisma.order.count({ where: { shippedAt: { not: null } } }),
      prisma.order.findMany({ where: { shippedAt: { not: null }, paidAt: { gte: since } }, select: { paidAt: true, shippedAt: true } }),
      prisma.order.groupBy({ by: ['customerId'], where: { status: { in: ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'] } }, _count: { _all: true } }),
    ]);
    const fast = recent.filter((o) => o.paidAt && o.shippedAt && o.shippedAt.getTime() - o.paidAt.getTime() <= 48 * 3600 * 1000).length;
    const repeat = buyers.filter((b) => b._count._all > 1).length;
    return {
      ordersShipped: Math.floor(shipped / 10) * 10,
      // Too few recent orders to say anything honest: leave the figure out.
      shippedFastIn10: recent.length >= 50 ? Math.floor((fast / recent.length) * 10) : undefined,
      repeatIn10: buyers.length >= 50 ? Math.floor((repeat / buyers.length) * 10) : undefined,
    };
  } catch {
    return {};
  }
}

/** The most ordered products and the track record. Never throws. */
async function loadShared(): Promise<Shared> {
  const [products, record] = await Promise.all([topProducts(4).catch(() => []), trackRecord()]);
  return { products, record };
}

// ── Unsubscribe ────────────────────────────────────────────────────────────
export function unsubToken(email: string): string {
  return crypto
    .createHmac('sha256', UNSUB_SECRET)
    .update(email.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

export function unsubUrl(email: string): string {
  const e = email.trim().toLowerCase();
  return `${SITE_URL}/unsubscribe?e=${encodeURIComponent(e)}&t=${unsubToken(e)}`;
}

/** Verify the signed token and flip the subscriber to unsubscribed. */
export async function unsubscribeNewsletter(email: string, token: string): Promise<boolean> {
  const e = (email || '').trim().toLowerCase();
  if (!e || !token) return false;
  let valid = false;
  try {
    valid = crypto.timingSafeEqual(Buffer.from(token), Buffer.from(unsubToken(e)));
  } catch {
    valid = false;
  }
  if (!valid) return false;
  try {
    // Upsert, not updateMany: customer-lifecycle emails (lib/customer-journey)
    // go to buyers who may never have joined the newsletter — their unsub click
    // must still CREATE a suppression row, or we'd keep emailing them.
    await prisma.newsletterSubscriber.upsert({
      where: { email: e },
      update: { isSubscribed: false, unsubscribedAt: new Date() },
      create: {
        email: e,
        source: 'unsubscribe',
        isSubscribed: false,
        unsubscribedAt: new Date(),
      },
    });
    return true;
  } catch (err) {
    console.error('[prospect] unsubscribe failed', err);
    return false;
  }
}

// ── Cron tick ────────────────────────────────────────────────────────────
/**
 * Send every due prospect email. Idempotent within a day (the 20h gap guard +
 * advanced `lastSentKey` make a second same-day run a no-op). One email per
 * lead per run, neediest-first, capped to protect sender reputation.
 */
export async function tickProspects(now: Date = new Date()): Promise<{
  sent: number;
  skipped: number;
  done: number;
  errors: number;
  cap: number;
}> {
  // Daily send ceiling — protects Resend sender reputation while the 800+
  // backlog warms up. Raise (or effectively disable with a big number) via
  // PROSPECT_DAILY_CAP once bounce/complaint rates prove out.
  const cap = Math.max(1, parseInt(process.env.PROSPECT_DAILY_CAP || '100', 10) || 100);

  const subs = await prisma.newsletterSubscriber.findMany({
    where: {
      isSubscribed: true,
      // Not yet finished the sequence. Explicit null branch — Prisma `not`
      // excludes nulls, so brand-new (lastSentKey=null) leads need it spelled out.
      OR: [{ lastSentKey: null }, { lastSentKey: { notIn: [LAST_KEY, ...RETIRED_KEYS] } }],
    },
    // Neediest-first: never-sent (null) lead, then longest-since-last-send. With
    // a >200 list every subscriber matches the funnel filter, so newest-first
    // ordering would starve the oldest rows forever; this rotates the queue so
    // no one is stranded across daily runs.
    orderBy: [{ lastSentAt: { sort: 'asc', nulls: 'first' } }],
    // Headroom over the cap so skipped rows (not-yet-due, already-customers)
    // don't starve the sendable ones.
    take: Math.min(cap * 4, 1000),
  });

  let sent = 0;
  let skipped = 0;
  let done = 0;
  let errors = 0;

  const shared = await loadShared();

  for (const s of subs) {
    if (sent >= cap) break;
    // Was sent some of the retired series: finished.
    if (s.lastSentKey && !SEQUENCE.some((x) => x.key === s.lastSentKey)) {
      done++;
      continue;
    }

    const lastIdx = s.lastSentKey ? SEQUENCE.findIndex((x) => x.key === s.lastSentKey) : -1;
    const step = SEQUENCE[lastIdx + 1];
    if (!step) {
      done++;
      continue;
    }

    // Due only once (drip timer + step.day) has passed. dripStartedAt is set to
    // "today" for the existing backlog (SQL backfill) so nobody gets blasted for
    // an old signup date; new signups anchor at their signup instead.
    // Self-heal: if a row somehow has NO dripStartedAt (missed backfill, old
    // import path), anchor it to NOW and persist — otherwise the ?? createdAt
    // fallback marks every beat instantly due and compresses the 24-day arc
    // into 8 back-to-back daily sends.
    let anchor = s.dripStartedAt;
    if (!anchor) {
      anchor = now;
      await prisma.newsletterSubscriber.update({
        where: { id: s.id },
        data: { dripStartedAt: anchor },
      });
    }
    if (addDays(anchor, step.day) > now) {
      skipped++;
      continue;
    }
    // …and never two within ~a day (guards double cron runs + paces the backlog).
    if (s.lastSentAt && now.getTime() - s.lastSentAt.getTime() < 20 * 3600 * 1000) {
      skipped++;
      continue;
    }
    // Suppress anyone who has already purchased on the storefront.
    const bought = await prisma.customer.findUnique({ where: { email: s.email }, select: { id: true } });
    if (bought) {
      skipped++;
      continue;
    }
    // Every beat carries Merit's welcome code. Anyone an affiliate referred,
    // customer or not yet, gets the affiliate's offer instead: mark them done.
    if (await isAffiliateCustomer(s.email)) {
      await prisma.newsletterSubscriber.update({ where: { id: s.id }, data: { lastSentKey: LAST_KEY, lastSentAt: s.lastSentAt ?? now } });
      skipped++;
      continue;
    }

    try {
      // The favorites email needs products to show; skip the beat rather than send it empty.
      if (step.key === 'signup-favorites' && shared.products.length === 0) throw new Error('no products to show');
      const { subject, html, text } = step.render({ code: CODE, unsubscribeUrl: unsubUrl(s.email) }, shared, s.email);
      await sendEmail({ to: s.email, subject, html, text, stream: 'marketing', unsubscribeUrl: unsubUrl(s.email) });
      sent++;
    } catch (err) {
      console.error(`[prospect-tick] send failed for ${s.email} key=${step.key}`, err);
      errors++;
      // fall through and still advance — a bad address must not wedge the drip
    }

    await prisma.newsletterSubscriber.update({
      where: { id: s.id },
      data: { lastSentKey: step.key, lastSentAt: new Date() },
    });
  }

  return { sent, skipped, done, errors, cap };
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
