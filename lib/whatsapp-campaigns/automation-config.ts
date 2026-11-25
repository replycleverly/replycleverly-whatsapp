/**
 * Rules for the two automations and their validation. PURE (type-only imports).
 *
 *  reminder - "on a date stored on the contact (birthday, renewal ...), send template X at
 *             09:00 in time zone Y, N days before, every year or once".
 *  drip     - "when a contact is added to list L, send template 1, wait, send template 2 ...
 *             stopping if they reply (or click) or opt out".
 */
import type { DateFormat } from "./dates";
import type { VariableMapping } from "./variables";

export type ReminderConfig = {
  templateId: string;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  /** Lists (tags) to limit the audience to; empty = every opted-in contact. */
  tags: string[];
  /** Name of the contact column that holds the date (a custom CSV column, e.g. "birthday"). */
  dateField: string;
  dateFormat: DateFormat;
  repeat: "yearly" | "once";
  /** Send this many days BEFORE the date (0 = on the day). */
  daysBefore: number;
  sendTime: string;
  timezone: string;
  /** Engine bookkeeping: the local date ("2026-12-31") of the last run, so it fires once a day. */
  lastRun?: string;
};

export type DripStep = {
  templateId: string;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  /** Hours to wait before this step (from enrolment for step 1, from the previous send after). */
  delayHours: number;
};

export type DripConfig = {
  /** The list (tag) that enrols a contact when they are added to it. */
  tag: string;
  /** Also enrol people already in the list when the drip is switched on. */
  enrolExisting: boolean;
  steps: DripStep[];
  exitOnReply: boolean;
  exitOnClick: boolean;
};

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const MAX_DRIP_STEPS = 10;
export const MAX_DELAY_HOURS = 24 * 90;
export const MAX_DAYS_BEFORE = 60;

export function emptyReminderConfig(): ReminderConfig {
  return {
    templateId: "", mapping: {}, tags: [], dateField: "", dateFormat: "DMY",
    repeat: "yearly", daysBefore: 0, sendTime: "09:00", timezone: "UTC",
  };
}

export function emptyDripConfig(): DripConfig {
  return {
    tag: "", enrolExisting: false, exitOnReply: true, exitOnClick: false,
    steps: [{ templateId: "", mapping: {}, delayHours: 0 }],
  };
}

export function validateReminderConfig(c: ReminderConfig): string[] {
  const e: string[] = [];
  if (!c.templateId) e.push("Choose an approved template.");
  if (!c.dateField.trim()) e.push("Choose which contact column holds the date (for example birthday).");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.sendTime)) e.push("Enter the time to send, like 09:00.");
  if (!isValidTimeZone(c.timezone)) e.push("Choose a valid time zone.");
  if (!Number.isInteger(c.daysBefore) || c.daysBefore < 0 || c.daysBefore > MAX_DAYS_BEFORE) {
    e.push(`Days before must be between 0 and ${MAX_DAYS_BEFORE}.`);
  }
  if (!["yearly", "once"].includes(c.repeat)) e.push("Choose yearly or one time.");
  return e;
}

export function validateDripConfig(c: DripConfig): string[] {
  const e: string[] = [];
  if (!c.tag.trim()) e.push("Choose the list that starts the sequence.");
  if (c.steps.length === 0) e.push("Add at least one message.");
  if (c.steps.length > MAX_DRIP_STEPS) e.push(`A sequence can have at most ${MAX_DRIP_STEPS} messages.`);
  c.steps.forEach((s, i) => {
    if (!s.templateId) e.push(`Message ${i + 1}: choose an approved template.`);
    if (!Number.isFinite(s.delayHours) || s.delayHours < 0 || s.delayHours > MAX_DELAY_HOURS) {
      e.push(`Message ${i + 1}: the wait must be between 0 hours and ${MAX_DELAY_HOURS / 24} days.`);
    }
  });
  return e;
}

/** Human wording of a wait ("2 days", "6 hours", "right away"). */
export function describeDelay(hours: number): string {
  if (hours <= 0) return "right away";
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? "" : "s"}`;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}
