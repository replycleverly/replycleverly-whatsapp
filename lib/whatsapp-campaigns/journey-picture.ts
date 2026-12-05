/**
 * Reminders and drip sequences made before journeys, drawn as a journey so they can be viewed in the same
 * picture. PURE and for LOOKING ONLY: nothing here is saved, and they keep running on their own engine.
 */
import type { DripConfig, ReminderConfig } from "./automation-config";
import type { JourneyConfig, JourneyStep } from "./journey-config";

export function dripPicture(c: DripConfig): JourneyConfig {
  const steps: JourneyStep[] = [];
  (c.steps ?? []).forEach((s, i) => {
    if (s.delayHours > 0) steps.push({ id: `wait${i}`, type: "wait", hours: s.delayHours });
    steps.push({ id: `send${i}`, type: "send", templateId: s.templateId, mapping: s.mapping ?? {}, headerMediaUrl: s.headerMediaUrl });
  });
  return { tag: c.tag, enrolExisting: c.enrolExisting, steps, start: { type: "list" }, stopOnReply: c.exitOnReply, stopOnClick: c.exitOnClick };
}

export function reminderPicture(c: ReminderConfig): JourneyConfig {
  return {
    tag: "",
    enrolExisting: false,
    timezone: c.timezone,
    steps: [{ id: "send0", type: "send", templateId: c.templateId, mapping: c.mapping ?? {}, headerMediaUrl: c.headerMediaUrl }],
    start: { type: "date", dateField: c.dateField, dateFormat: c.dateFormat, repeat: c.repeat, daysBefore: c.daysBefore, sendTime: c.sendTime },
  };
}
