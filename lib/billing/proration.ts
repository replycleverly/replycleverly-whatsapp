/**
 * Proration & billing-date math for the SkipCash billing engine.
 *
 * Pure and dependency-free (no DB, no I/O, no `server-only`) so it can be unit
 * tested in isolation AND shared by both the Next.js checkout route and the
 * Cloudflare cron worker.
 *
 * Billing model (all dates handled in UTC to avoid timezone drift):
 *   - Plans are billed on the 1st of every month for the full plan price.
 *   - First signup mid-month  → prorated charge for the remaining days.
 *   - Upgrade mid-cycle        → immediate prorated top-up for the difference.
 *   - Downgrade                → no charge now; new price applies on the next 1st.
 *
 * Day-count convention: INCLUSIVE of the action day through the last day of the
 * month (join on the 20th of a 31-day month ⇒ 12 remaining days). Confirmed
 * against the product policy.
 */

/** Number of days in the month containing `date` (UTC). */
export function daysInMonth(date: Date): number {
  // Day 0 of the next month is the last day of this month.
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/**
 * Remaining days in the month, inclusive of `date`'s own day through the last
 * day. Signing up on the 1st returns the full month; on the last day returns 1.
 */
export function remainingDaysInMonth(date: Date): number {
  return daysInMonth(date) - date.getUTCDate() + 1;
}

/** The next billing anchor: 00:00 UTC on the 1st of the following month. */
export function nextBillingDate(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

/**
 * Add calendar months in UTC, clamping the day to the target month's length
 * (Jan 31 + 1 month = Feb 28/29). Used for anniversary-billed add-ons and the
 * yearly plan's 14-months-of-service period.
 */
export function addMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

/** Format a Date as a UTC calendar date string ("2026-07-12") for date columns. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parse a "YYYY-MM-DD" date-column string as 00:00 UTC. */
export function fromIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/** Round a number to a 2-decimal money string (half-up), e.g. 18.9677 → "18.97". */
export function toMoney(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0.00";
  // Work in integer cents with an epsilon nudge so values like 19.345 that are
  // stored as 19.34499999 still round half-up correctly.
  const cents = Math.round(value * 100 + Number.EPSILON * 100);
  return (cents / 100).toFixed(2);
}

export type ProrationResult = {
  /** Amount to charge, as a SkipCash-ready decimal string ("18.97"). */
  amount: string;
  /** Inclusive remaining days used in the calculation. */
  remainingDays: number;
  /** Total days in the billing month. */
  daysInMonth: number;
  /** True when no proration applied (charged the full price). */
  isFullMonth: boolean;
};

/**
 * First payment for a new mid-month signup: the monthly price scaled by the
 * fraction of the month remaining. Signing up on the 1st charges the full price.
 *
 * @param monthlyPrice full monthly plan price (e.g. 99)
 * @param signupDate   when the customer subscribes (defaults to now)
 */
export function computeFirstChargeProration(
  monthlyPrice: number,
  signupDate: Date = new Date(),
): ProrationResult {
  const total = daysInMonth(signupDate);
  const remaining = remainingDaysInMonth(signupDate);
  const isFullMonth = remaining >= total;
  const raw = isFullMonth ? monthlyPrice : (monthlyPrice * remaining) / total;
  return { amount: toMoney(raw), remainingDays: remaining, daysInMonth: total, isFullMonth };
}

export type UpgradeTopUp = ProrationResult & {
  /** True when there is nothing to charge (not an upgrade, or 0 days left). */
  isZero: boolean;
};

/**
 * Immediate top-up when a customer upgrades mid-cycle. They already paid the
 * old plan for the whole current month, so we only collect the price DIFFERENCE
 * for the days remaining. A non-upgrade (newPrice ≤ oldPrice) charges nothing —
 * downgrades are handled at the next cycle, not here.
 *
 * @param oldPrice    current plan's monthly price already paid this cycle
 * @param newPrice    higher plan's monthly price
 * @param upgradeDate when the upgrade happens (defaults to now)
 */
export function computeUpgradeTopUp(
  oldPrice: number,
  newPrice: number,
  upgradeDate: Date = new Date(),
): UpgradeTopUp {
  const total = daysInMonth(upgradeDate);
  const remaining = remainingDaysInMonth(upgradeDate);
  const delta = newPrice - oldPrice;
  if (delta <= 0) {
    return { amount: "0.00", remainingDays: remaining, daysInMonth: total, isFullMonth: false, isZero: true };
  }
  const raw = (delta * remaining) / total;
  const amount = toMoney(raw);
  return { amount, remainingDays: remaining, daysInMonth: total, isFullMonth: false, isZero: amount === "0.00" };
}
