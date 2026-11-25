/**
 * Clinic-timezone arithmetic, built on native `Intl` — no dependency, and no
 * reliance on the server's own zone (which is UTC in production and whatever
 * the developer's laptop says locally).
 *
 * Everything an appointment stores is an instant (`timestamptz`). Everything a
 * human says is wall-clock time in the CLINIC's zone: "Sunday 21 September at
 * 3pm" means 3pm in Doha regardless of where the visitor is sitting. These two
 * functions are the only bridge between those worlds, so a slot computed here
 * and a slot rendered here always agree.
 *
 * Pure and dependency-free, so it is usable from both server and client.
 */

/** Parts of an instant as they read on a wall clock in `timeZone`. */
export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday, matching Postgres EXTRACT(DOW). */
  weekday: number;
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * True when `timeZone` is one the runtime actually knows. An unknown zone makes
 * Intl throw, which would turn a typo in a settings form into a 500 on every
 * availability query.
 */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    // h23 rather than hour12:false — the latter yields "24" for midnight in
    // some engines, which parses to the wrong day.
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
}

/** How an instant reads on a wall clock in `timeZone`. */
export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(date);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") lookup[part.type] = part.value;
  }

  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
    hour: Number(lookup.hour),
    minute: Number(lookup.minute),
    second: Number(lookup.second),
    weekday: WEEKDAY_INDEX[lookup.weekday ?? "Sun"] ?? 0,
  };
}

/** The zone's offset from UTC, in milliseconds, at a given instant. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // Drop sub-second precision on both sides so the difference is exact.
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant at which the wall clock in `timeZone` reads the given local time.
 *
 * Solved rather than looked up: guess that the local time IS the UTC time, ask
 * the zone what its offset was at that guess, then correct. The second pass
 * catches the case where the correction itself crosses a DST boundary (the
 * guess landed on one side of the transition and the answer lies on the other).
 *
 * On a spring-forward gap the named local time does not exist; the result lands
 * just after the transition, which is the forgiving direction — a rule of
 * "09:00–17:00" still yields a usable working day.
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);

  const firstOffset = zoneOffsetMs(new Date(guess), timeZone);
  let instant = guess - firstOffset;

  const secondOffset = zoneOffsetMs(new Date(instant), timeZone);
  if (secondOffset !== firstOffset) {
    instant = guess - secondOffset;
  }

  return new Date(instant);
}

/** Midnight (00:00 local) of the day an instant falls on, in `timeZone`. */
export function startOfZonedDay(date: Date, timeZone: string): Date {
  const p = getZonedParts(date, timeZone);
  return zonedTimeToUtc(p.year, p.month, p.day, 0, 0, timeZone);
}

/** Add whole days in local terms, so a DST day stays one day and not 25 hours. */
export function addZonedDays(
  date: Date,
  days: number,
  timeZone: string,
): Date {
  const p = getZonedParts(date, timeZone);
  return zonedTimeToUtc(
    p.year,
    p.month,
    p.day + days,
    p.hour,
    p.minute,
    timeZone,
  );
}

/** "14:30" / "09:00" → minutes since local midnight. Null when unparseable. */
export function parseWallClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;

  return hours * 60 + minutes;
}

/** Minutes since midnight → "HH:MM", for writing a `time` column. */
export function formatWallClock(minutesSinceMidnight: number): string {
  const total = ((minutesSinceMidnight % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Today's date in `timeZone`, as "YYYY-MM-DD".
 *
 * Deliberately not `new Date().toISOString().slice(0, 10)`: that is today in
 * UTC, which is yesterday for a clinic in Doha for three hours every evening
 * and tomorrow for one in Los Angeles. A date-only floor has to be computed on
 * the clock the dates themselves are expressed in, or "no earlier than today"
 * rejects a legitimate today or admits a real yesterday.
 *
 * The format sorts lexicographically, so callers compare these with plain
 * string `<` / `>=` rather than parsing back to Dates.
 */
export function todayInZone(timeZone: string, now: Date = new Date()): string {
  const parts = getZonedParts(now, timeZone);
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${parts.year}-${month}-${day}`;
}
