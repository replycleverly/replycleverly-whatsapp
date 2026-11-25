import type {
  AppointmentBookedBy,
  AppointmentRecord,
  AppointmentStatus,
} from "@/lib/booking/types";

/**
 * Every time on the Booking screens is rendered in the CLINIC's zone, never the
 * viewer's. A receptionist in Doha and a manager travelling in London must read
 * the same "3:00 PM" for the same appointment, because that is the time the
 * patient was told.
 */
export function formatSlotTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatSlotDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

export function formatSlotDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "Wed 23 Sep, 1:14 PM" — when a booking was MADE, in the calendar's zone. */
export function formatBookedAt(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "Sun 21 Sep" — the day key used to group a list into date headers. */
export function dayKey(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  hold: "Holding",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  no_show: "No-show",
  completed: "Attended",
};

/**
 * Badge tone per status. Only hold and confirmed still occupy their slot.
 * Soft tinted fills with a matching border so each reads in both themes — the
 * old solid light fills turned into bright white pills on the dark dashboard.
 */
export const STATUS_TONES: Record<AppointmentStatus, string> = {
  hold: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300",
  confirmed:
    "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-300",
  cancelled:
    "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/25 dark:bg-rose-400/10 dark:text-rose-300",
  no_show:
    "border-red-300 bg-red-50 text-red-700 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-300",
  completed:
    "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-400/30 dark:bg-blue-400/10 dark:text-blue-300",
};

/** The dot at the start of each status badge — same hue, full strength. */
export const STATUS_DOTS: Record<AppointmentStatus, string> = {
  hold: "bg-amber-500",
  confirmed: "bg-emerald-500",
  cancelled: "bg-rose-500",
  no_show: "bg-red-500",
  completed: "bg-blue-500",
};

export const BOOKED_BY_LABELS: Record<AppointmentBookedBy, string> = {
  ai: "Booked by AI",
  agent: "Booked by a teammate",
  customer: "Booked by the customer",
};

/** Minutes until a hold lapses, or null when it is not a live hold. */
export function minutesUntilHoldExpiry(
  appointment: AppointmentRecord,
  now: number = Date.now(),
): number | null {
  if (appointment.status !== "hold" || !appointment.holdExpiresAt) return null;
  const diff = new Date(appointment.holdExpiresAt).getTime() - now;
  return Math.round(diff / 60_000);
}

/** Group appointments into local-day buckets, preserving order. */
export function groupByDay(
  appointments: AppointmentRecord[],
): Array<{ key: string; label: string; items: AppointmentRecord[] }> {
  const groups: Array<{
    key: string;
    label: string;
    items: AppointmentRecord[];
  }> = [];

  for (const appointment of appointments) {
    const key = dayKey(appointment.startsAt, appointment.timezone);
    const existing = groups.find((group) => group.key === key);

    if (existing) {
      existing.items.push(appointment);
    } else {
      groups.push({
        key,
        label: formatSlotDate(appointment.startsAt, appointment.timezone),
        items: [appointment],
      });
    }
  }

  return groups;
}
