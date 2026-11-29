/**
 * The store runs on Central time: it is what Stripe's dashboard shows and
 * what the team works in. Use these wherever a date is grouped into days or
 * a "today" boundary is drawn, so a 9 pm Central order is not counted as
 * tomorrow's. Handles daylight saving. No 'server-only': client pages use it.
 */
export const STORE_TZ = 'America/Chicago';

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: STORE_TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function wallClock(d: Date): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const get = (t: string, parts: Intl.DateTimeFormatPart[]) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const parts = PARTS.formatToParts(d);
  return { y: get('year', parts), m: get('month', parts), d: get('day', parts), h: get('hour', parts), mi: get('minute', parts), s: get('second', parts) };
}

/** Central's offset from UTC at this instant, in ms (negative: behind UTC). */
function offsetMs(d: Date): number {
  const w = wallClock(d);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(d.getTime() / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The Central calendar day an instant falls on, as YYYY-MM-DD. */
export function centralDayKey(at: Date | number): string {
  const w = wallClock(new Date(at));
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
}

/** The instant a Central calendar day (YYYY-MM-DD) begins. */
export function centralMidnight(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetMs(new Date(guess));
  // The offset at the guess can differ from the offset at the answer on a daylight-saving day.
  t = guess - offsetMs(new Date(t));
  return new Date(t);
}

/** Midnight Central at the start of the day this instant falls on. */
export function startOfCentralDay(at: Date | number = new Date()): Date {
  return centralMidnight(centralDayKey(at));
}

/** The start of the Central day `n` days after the day this instant falls on. */
export function addCentralDays(at: Date | number, n: number): Date {
  const w = wallClock(new Date(at));
  const next = new Date(Date.UTC(w.y, w.m - 1, w.d + n));
  return centralMidnight(`${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`);
}

/** Monday 00:00 Central of the week this instant falls in. */
export function startOfCentralWeek(at: Date | number): Date {
  const w = wallClock(new Date(at));
  const dow = (new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay() + 6) % 7; // Mon=0
  return addCentralDays(at, -dow);
}
