/**
 * Dashboard date-range keys + helpers. Server-safe (no "use client"), so both
 * the server dashboard page and the client <DashboardDateRange/> control can
 * share them. (Calling a function exported from a "use client" module on the
 * server throws "Attempted to call ... from the server", so the pure helpers
 * live here instead.)
 *
 * URL contract: presets write only ?range=<key>; a custom selection writes
 * ?range=custom&from=yyyy-mm-dd&to=yyyy-mm-dd (inclusive days, local time).
 */
export const DASHBOARD_RANGE_KEYS = ["today", "7d", "30d", "month"] as const;

export type DashboardRangeKey = (typeof DASHBOARD_RANGE_KEYS)[number];

export type DashboardRangeValue = DashboardRangeKey | "custom";

export const DASHBOARD_RANGE_DEFAULT: DashboardRangeKey = "today";

const MONTH_ABBR = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function normalizeDashboardRange(
  value: string | undefined | null,
  fallback: DashboardRangeKey = DASHBOARD_RANGE_DEFAULT,
): DashboardRangeKey {
  return DASHBOARD_RANGE_KEYS.includes(value as DashboardRangeKey)
    ? (value as DashboardRangeKey)
    : fallback;
}

/** Parse a yyyy-mm-dd URL param into a local-midnight Date; null if invalid. */
export function parseDashboardDay(
  value: string | undefined | null,
): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  // Round-trip check rejects overflow dates like 2026-02-31.
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

export function formatDashboardDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function formatDashboardDayLabel(d: Date): string {
  return `${MONTH_ABBR[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

export type DashboardResolvedRange = {
  key: DashboardRangeValue;
  /** Inclusive start of the window (local time). */
  start: Date;
  /** Exclusive end bound, or null for open-ended presets ("since start"). */
  end: Date | null;
  /** Lower-case phrase for copy like "created {label}". */
  label: string;
  /** The applied custom days (yyyy-mm-dd, after clamping); unset for presets. */
  from?: string;
  to?: string;
};

/**
 * The latest day a custom range may reach: "today". The server cannot see the
 * viewer's zone, so this is today's date in the farthest-ahead zone (UTC+14):
 * never later than anyone's today, and never cutting off a viewer whose day
 * has already rolled over ahead of the server's.
 */
export function latestDashboardDay(now: Date = new Date()): Date {
  const ahead = new Date(now.getTime() + 14 * 60 * 60 * 1000);
  return new Date(
    ahead.getUTCFullYear(),
    ahead.getUTCMonth(),
    ahead.getUTCDate(),
  );
}

/**
 * Resolve the ?range/&from/&to params into a concrete window. An invalid or
 * incomplete custom selection falls back to the default preset (`fallback`,
 * which must match the `defaultRange` given to <DashboardDateRange/>).
 *
 * A custom range can never reach past today — the picker disables future days,
 * and this enforces it for a hand-edited URL: a `to` in the future is clamped
 * to today, and a range that starts in the future falls back to the preset.
 */
export function resolveDashboardRange(
  rangeParam: string | undefined | null,
  fromParam?: string | undefined | null,
  toParam?: string | undefined | null,
  fallback: DashboardRangeKey = DASHBOARD_RANGE_DEFAULT,
): DashboardResolvedRange {
  if (rangeParam === "custom") {
    const from = parseDashboardDay(fromParam);
    let to = parseDashboardDay(toParam);
    const latest = latestDashboardDay();
    if (to && to.getTime() > latest.getTime()) to = latest;
    if (from && to && from.getTime() <= to.getTime()) {
      const end = new Date(to);
      end.setDate(end.getDate() + 1); // inclusive "to" day -> exclusive bound
      return {
        key: "custom",
        start: from,
        end,
        label: `${formatDashboardDayLabel(from)} – ${formatDashboardDayLabel(to)}`,
        from: formatDashboardDay(from),
        to: formatDashboardDay(to),
      };
    }
  }

  const key = normalizeDashboardRange(rangeParam, fallback);
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  switch (key) {
    case "today":
      break;
    case "7d":
      start.setDate(start.getDate() - 6);
      break;
    case "30d":
      start.setDate(start.getDate() - 29);
      break;
    case "month":
      start.setDate(1);
      break;
  }
  const labels: Record<DashboardRangeKey, string> = {
    today: "today",
    "7d": "last 7 days",
    "30d": "last 30 days",
    month: "this month",
  };
  return { key, start, end: null, label: labels[key] };
}
