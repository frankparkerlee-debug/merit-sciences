/**
 * Daily processor for the customer lifecycle sequences (post-delivery
 * follow-up, replenishment, win-back) — see lib/customer-journey.ts.
 *
 * Run on Render Cron once per day, alongside /api/cron/prospect-emails.
 * Auth: bearer token matching CRON_SECRET (same pattern as every /api/cron
 * job).
 *
 * Send: GET /api/cron/customer-emails   (add ?dry=1 to count what is due without sending)
 *       Authorization: Bearer ${CRON_SECRET}
 */
import { NextResponse } from 'next/server';
import { tickCustomers } from '@/lib/customer-journey';
import { tickPayoutNudges } from '@/lib/affiliate-payout-nudge';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET not configured on server' },
      { status: 500 },
    );
  }
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${expected}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const started = Date.now();
  try {
    const dry = new URL(request.url).searchParams.get('dry') === '1';
    const result = await tickCustomers(new Date(), { dry });
    // Affiliate payout-details nudges ride the same daily tick — its own
    // catch so a nudge failure never fails the customer sequences.
    let payoutNudges: { sent: number; skipped: number } | { error: string };
    try {
      payoutNudges = dry ? { sent: 0, skipped: 0 } : await tickPayoutNudges();
    } catch (err) {
      console.error('[cron/customer-emails] payout nudges failed', err);
      payoutNudges = { error: err instanceof Error ? err.message : 'unknown' };
    }
    return NextResponse.json({ ok: true, ...result, payoutNudges, durationMs: Date.now() - started });
  } catch (err) {
    console.error('[cron/customer-emails] failed', err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'unknown' },
      { status: 500 },
    );
  }
}
