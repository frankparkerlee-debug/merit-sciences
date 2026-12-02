/**
 * Evergreen commission repair.
 *
 * Books commissions for orders that credited no affiliate although the buyer
 * is locked to one: the cookie had lapsed, or the buyer typed a Merit code
 * (BLACKFRIDAY, WELCOME15) that used to cancel or bypass attribution. The live
 * path now resolves the lock at checkout (lib/checkout-pricing.ts) and again
 * at capture (lib/paypal-fulfillment.ts); this repairs what landed before.
 *
 *   GET  /api/cron/affiliate-evergreen-repair?since=2026-09-01   preview, no writes
 *   POST /api/cron/affiliate-evergreen-repair?since=2026-09-01   book them
 *   Authorization: Bearer ${CRON_SECRET}
 *
 * Idempotent: the repair engine skips any order that already has a
 * commission, so a re-run books nothing twice. Employee and friends-and-family
 * code orders are never included.
 */
import { NextResponse } from 'next/server';
import { findEvergreenUncredited, recordCommissionFromOrder } from '@/lib/affiliate-repair';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  return !!expected && request.headers.get('authorization') === `Bearer ${expected}`;
}

function sinceFrom(request: Request): Date | undefined {
  const raw = new URL(request.url).searchParams.get('since');
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const candidates = await findEvergreenUncredited(sinceFrom(request));
  return NextResponse.json({
    ok: true,
    mode: 'preview',
    count: candidates.length,
    totalBaseDollars: (candidates.reduce((s, c) => s + c.baseCents, 0) / 100).toFixed(2),
    orders: candidates.map((c) => ({
      paypalOrderId: c.paypalOrderId,
      date: c.createdAt.toISOString().slice(0, 10),
      status: c.status,
      discountCode: c.discountCode,
      baseDollars: (c.baseCents / 100).toFixed(2),
      affiliateSlug: c.affiliateSlug,
      affiliateActive: c.affiliateActive,
    })),
  });
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const candidates = await findEvergreenUncredited(sinceFrom(request));
  const results = [];
  for (const c of candidates) {
    try {
      const r = await recordCommissionFromOrder(c.orderDbId, { assignAffiliateId: c.affiliateId });
      results.push({
        ...r,
        date: c.createdAt.toISOString().slice(0, 10),
        discountCode: c.discountCode,
        affiliateSlug: c.affiliateSlug,
      });
    } catch (err: any) {
      results.push({
        orderId: c.orderDbId,
        paypalOrderId: c.paypalOrderId,
        outcome: 'blocked' as const,
        reason: `error: ${err?.message ?? 'unknown'}`,
        affiliateSlug: c.affiliateSlug,
      });
    }
  }
  const created = results.filter((r) => r.outcome === 'created');
  const totalCents = created.reduce((s, r: any) => s + (r.commissionCents ?? 0), 0);
  console.log(`[evergreen-repair] ${created.length}/${results.length} commissions created, $${(totalCents / 100).toFixed(2)}`);
  return NextResponse.json({
    ok: true,
    mode: 'repair',
    ran: results.length,
    created: created.length,
    totalCommissionDollars: (totalCents / 100).toFixed(2),
    results,
  });
}
