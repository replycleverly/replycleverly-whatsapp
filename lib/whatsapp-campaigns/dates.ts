/**
 * Dates for reminders (birthdays, renewals ...). PURE (no imports), tested under node.
 *
 * A contact's date lives in a custom CSV column as text, so it is parsed leniently:
 *   2026-12-31 / 2026/12/31 / 2026-12-31T00:00:00Z      (year first: unambiguous)
 *   31/12/2026 or 12/31/2026 / 31-12-2026 / 31.12.2026  (day-first or month-first, per `format`)
 *   31/12 or 12/31                                      (no year: fine for yearly reminders)
 * Anything that is not a real calendar date is rejected (31 Feb, month 13, "soon").
 */

export type DateFormat = "DMY" | "MDY";
export type YMD = { y: number; m: number; d: number };
export type ParsedDate = { y: number | null; m: number; d: number };

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number | null, m: number): number {
  if (m === 2) return y === null || isLeap(y) ? 29 : 28; // no year: allow 29 Feb
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function valid(y: number | null, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) && (y === null || (y >= 1900 && y <= 2200));
}

export function parseContactDate(raw: string | null | undefined, format: DateFormat = "DMY"): ParsedDate | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  let m: RegExpExecArray | null;

  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return valid(y, mo, d) ? { y, m: mo, d } : null;
  }
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    const [mo, d] = format === "DMY" ? [b, a] : [a, b];
    return valid(y, mo, d) ? { y, m: mo, d } : null;
  }
  if ((m = /^(\d{1,2})[-/.](\d{1,2})$/.exec(s))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const [mo, d] = format === "DMY" ? [b, a] : [a, b];
    return valid(null, mo, d) ? { y: null, m: mo, d } : null;
  }
  return null;
}

export function addDays(date: YMD, n: number): YMD {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function ymdKey(d: YMD): string {
  return `${String(d.y).padStart(4, "0")}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}

/** The wall-clock date and time in `tz` at `now`. */
export function localNow(now: Date, tz: string): YMD & { hh: number; mm: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), hh: get("hour"), mm: get("minute") };
}

/**
 * Does a contact's stored date fall on `target`?
 *  yearly: same month and day every year (29 Feb is celebrated on 28 Feb in non-leap years)
 *  once:   the exact date, year included
 */
export function occursOn(p: ParsedDate, target: YMD, repeat: "yearly" | "once"): boolean {
  if (repeat === "once") return p.y !== null && p.y === target.y && p.m === target.m && p.d === target.d;
  if (p.m === 2 && p.d === 29 && !isLeap(target.y)) return target.m === 2 && target.d === 28;
  return p.m === target.m && p.d === target.d;
}

export type ReminderTiming = { sendTime: string; timezone: string; daysBefore: number };

/**
 * Is the reminder due right now? It fires once the local time reaches `sendTime`.
 * `eventDate` is the date contacts must have (today + daysBefore); `occurrence` is today's
 * local date, which keeps the run unique per day.
 */
export function reminderDue(t: ReminderTiming, now: Date): { due: boolean; eventDate: YMD; occurrence: string } {
  const local = localNow(now, t.timezone);
  const [hh, mm] = t.sendTime.split(":").map(Number);
  const today: YMD = { y: local.y, m: local.m, d: local.d };
  return {
    due: local.hh * 60 + local.mm >= hh * 60 + mm,
    eventDate: addDays(today, t.daysBefore),
    occurrence: ymdKey(today),
  };
}
