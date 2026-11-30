// Arrival window for the paid-search landers, computed on the server in
// Central time so the page and the shipping promise agree. Dispatch is 1 to 2
// business days; ground transit inside the US is 2 to 4 business days. Orders
// placed after 2 pm Central, or on a weekend, start counting the next
// business day. Weekends are skipped; holidays are not modeled, so the range
// is a promise the warehouse can keep rather than a best case.
import { STORE_TZ } from '@/lib/central-time';

const DISPATCH_DAYS: [number, number] = [1, 2];
const TRANSIT_DAYS: [number, number] = [2, 4];
const CUTOFF_HOUR = 14;

function centralParts(at: Date): { y: number; m: number; d: number; hour: number; weekday: number } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TZ,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hour12: false,
    weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), hour: Number(p.hour) % 24, weekday };
}

/** Walk n business days forward from a calendar day (UTC-noon anchored so DST never shifts the date). */
function addBusinessDays(day: Date, n: number): Date {
  const out = new Date(day.getTime());
  let left = n;
  while (left > 0) {
    out.setUTCDate(out.getUTCDate() + 1);
    const wd = out.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return out;
}

export type ArrivalWindow = { from: string; to: string; sameDayDispatch: boolean };

export function arrivalWindow(now: Date = new Date()): ArrivalWindow {
  const c = centralParts(now);
  // Anchor at UTC noon of the Central calendar day so date math is pure.
  let start = new Date(Date.UTC(c.y, c.m - 1, c.d, 12));
  const afterCutoff = c.hour >= CUTOFF_HOUR;
  const weekend = c.weekday === 0 || c.weekday === 6;
  // After the cutoff or on a weekend, the order is treated as placed on the
  // next business day.
  if (afterCutoff || weekend) start = addBusinessDays(start, 1);
  const from = addBusinessDays(start, DISPATCH_DAYS[0] + TRANSIT_DAYS[0]);
  const to = addBusinessDays(start, DISPATCH_DAYS[1] + TRANSIT_DAYS[1]);
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(d);
  return { from: fmt(from), to: fmt(to), sameDayDispatch: !afterCutoff && !weekend };
}
