/**
 * When a journey may run: its start and end date, and the daily sending hours, all in the journey's own
 * time zone. PURE (no imports): used by the engine, the list screen and the tests.
 */

export type Schedule = { startAt?: string; endAt?: string; timezone?: string; sendFrom?: string; sendTo?: string };

function wallClock(at: Date, tz: string): { y: number; mo: number; d: number; h: number; mi: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute") };
}

/** The moment at which clocks in `tz` show the local time "YYYY-MM-DDTHH:mm". Null when it can't be read. */
export function zonedTime(local: string | undefined, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec((local ?? "").trim());
  if (!m) return null;
  const wanted = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  let guess = wanted;
  // Two passes settle the zone's offset, including around a daylight-saving change.
  for (let i = 0; i < 2; i++) {
    const w = wallClock(new Date(guess), tz);
    guess += wanted - Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi);
  }
  return new Date(guess);
}

/** Before the start date, running, or past the end date. */
export function journeyPhase(s: Schedule, now: Date): "before" | "running" | "ended" {
  const tz = s.timezone || "UTC";
  const start = zonedTime(s.startAt, tz);
  const end = zonedTime(s.endAt, tz);
  if (end && now >= end) return "ended";
  if (start && now < start) return "before";
  return "running";
}

/** Null when a message may go now; otherwise the next time the sending hours open. */
export function nextSendTime(s: Schedule, now: Date): Date | null {
  if (!s.sendFrom || !s.sendTo) return null;
  const tz = s.timezone || "UTC";
  const w = wallClock(now, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  const nowHm = `${pad(w.h)}:${pad(w.mi)}`;
  if (nowHm >= s.sendFrom && nowHm < s.sendTo) return null;
  const day = new Date(Date.UTC(w.y, w.mo - 1, w.d + (nowHm >= s.sendTo ? 1 : 0)));
  return zonedTime(`${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}T${s.sendFrom}`, tz);
}

export type JourneyState = "draft" | "scheduled" | "on" | "paused" | "ended";

/** The status people see, from the saved on/off state and the dates. */
export function journeyState(status: "draft" | "active" | "paused", s: Schedule, now: Date): JourneyState {
  if (status === "draft") return "draft";
  const phase = journeyPhase(s, now);
  if (phase === "ended") return "ended";
  if (status === "paused") return "paused";
  return phase === "before" ? "scheduled" : "on";
}
