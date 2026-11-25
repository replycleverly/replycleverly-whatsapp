"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { todayInZone } from "@/lib/booking/timezone";
import type {
  AvailabilityRuleInput,
  BookableResource,
  CalendarInput,
  ExceptionInput,
} from "@/lib/booking/types";

/** 0 = Sunday … 6 = Saturday, matching Postgres EXTRACT(DOW). */
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const SLOT_LENGTHS = [10, 15, 20, 30, 45, 60, 90];

/** Limits mirrored from saveSchedule in lib/booking/actions.ts. */
const MIN_LEAD_MIN = 0;
const MIN_LEAD_MAX = 14 * 24 * 60;
const HORIZON_MIN = 1;
const HORIZON_MAX = 730;

/** "60" → 60; "", "6a", "1.5" → null. Whole numbers only. */
function parseWholeNumber(value: string): number | null {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

/** A short list of zones covering the current customer base, plus the host's. */
function timeZoneOptions(current: string): string[] {
  const base = [
    "UTC",
    "Asia/Qatar",
    "Asia/Dubai",
    "Asia/Riyadh",
    "Asia/Kolkata",
    "Europe/London",
    "Europe/Berlin",
    "America/New_York",
    "America/Los_Angeles",
  ];

  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = [...base, resolved, current].filter(Boolean);
  return Array.from(new Set(all));
}

type Props = {
  resource: BookableResource | null;
  teamId: string;
  pending: boolean;
  onClose: () => void;
  onSave: (
    resourceId: string,
    calendar: CalendarInput,
    rules: AvailabilityRuleInput[],
  ) => void;
  onAddException: (calendarId: string, input: ExceptionInput) => void;
  onDeleteException: (exceptionId: string) => void;
};

/**
 * Working hours for one person.
 *
 * The week is edited as a whole and saved as a whole — a partial save would
 * leave someone bookable on a day the operator believed they had just removed,
 * and that error only shows up when a patient turns up.
 */
export function ScheduleEditor({
  resource,
  pending,
  onClose,
  onSave,
  onAddException,
  onDeleteException,
}: Props) {
  const [timezone, setTimezone] = useState("UTC");
  const [slotMinutes, setSlotMinutes] = useState(30);
  // Kept as the typed text, not a number: a cleared field must stay empty
  // (and be reported as such) rather than silently becoming 0, which is how
  // "Book up to 0 days" reached the server and came back as an error toast.
  const [minLeadMinutes, setMinLeadMinutes] = useState("120");
  const [maxAdvanceDays, setMaxAdvanceDays] = useState("60");
  const [rules, setRules] = useState<AvailabilityRuleInput[]>([]);
  const [blockStart, setBlockStart] = useState("");
  const [blockEnd, setBlockEnd] = useState("");
  const [blockReason, setBlockReason] = useState("");

  useEffect(() => {
    if (!resource) return;

    const calendar = resource.calendar;
    setTimezone(
      calendar?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    setSlotMinutes(calendar?.slotMinutes ?? 30);
    setMinLeadMinutes(String(calendar?.minLeadMinutes ?? 120));
    setMaxAdvanceDays(String(calendar?.maxAdvanceDays ?? 60));
    setRules(
      (calendar?.rules ?? []).map((rule) => ({
        weekday: rule.weekday,
        // A `time` column comes back as HH:MM:SS; the input wants HH:MM.
        startTime: rule.startTime.slice(0, 5),
        endTime: rule.endTime.slice(0, 5),
      })),
    );
  }, [resource]);

  if (!resource) return null;

  const calendarId = resource.calendar?.id ?? null;
  const exceptions = resource.calendar?.exceptions ?? [];
  // The floor is today on the CLINIC's clock, not the browser's — an operator
  // in a zone behind the clinic would otherwise be offered a date the server
  // then rejects as past. Same function the server validates with.
  const today = todayInZone(timezone);
  const blockRangeValid =
    Boolean(blockStart) && Boolean(blockEnd) && blockStart >= today && blockEnd >= blockStart;

  const addRule = () =>
    setRules([...rules, { weekday: 1, startTime: "09:00", endTime: "17:00" }]);

  const updateRule = (
    index: number,
    patch: Partial<AvailabilityRuleInput>,
  ) => {
    setRules(
      rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)),
    );
  };

  const removeRule = (index: number) =>
    setRules(rules.filter((_, i) => i !== index));

  // Same limits the server enforces (lib/booking/actions.ts saveSchedule), so
  // the field explains itself and Save is never a round trip to find out.
  const leadValue = parseWholeNumber(minLeadMinutes);
  const leadError =
    leadValue === null || leadValue < MIN_LEAD_MIN || leadValue > MIN_LEAD_MAX
      ? `Enter a whole number of minutes between ${MIN_LEAD_MIN} and ${MIN_LEAD_MAX} (14 days).`
      : null;
  const horizonValue = parseWholeNumber(maxAdvanceDays);
  const horizonError =
    horizonValue === null || horizonValue < HORIZON_MIN || horizonValue > HORIZON_MAX
      ? `Enter a whole number of days between ${HORIZON_MIN} and ${HORIZON_MAX}.`
      : null;
  const formValid = !leadError && !horizonError;

  // One call, one transaction: the calendar is created (or updated) and the
  // week's hours are written against it together. Splitting these was what made
  // the hours editor unusable on a new person's first pass.
  const handleSave = () => {
    if (leadValue === null || horizonValue === null) return;
    onSave(
      resource.id,
      { timezone, slotMinutes, minLeadMinutes: leadValue, maxAdvanceDays: horizonValue },
      rules,
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Schedule for {resource.displayName}</DialogTitle>
          <DialogDescription>
            Times are in the clinic&apos;s time zone, not the visitor&apos;s.
            Free slots are worked out from these hours every time somebody asks.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="schedule-timezone">Time zone</Label>
              <Select value={timezone} onValueChange={setTimezone}>
                <SelectTrigger id="schedule-timezone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timeZoneOptions(timezone).map((zone) => (
                    <SelectItem key={zone} value={zone}>
                      {zone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="schedule-length">Appointment length</Label>
              <Select
                value={String(slotMinutes)}
                onValueChange={(value) => setSlotMinutes(Number(value))}
              >
                <SelectTrigger id="schedule-length">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLOT_LENGTHS.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {minutes} minutes
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="schedule-lead">Minimum notice (minutes)</Label>
              {/* Plain text with a numeric keyboard, not type="number": the
                  spinner arrows are useless for "how many minutes" and the
                  native control swallows a cleared field as 0. */}
              <Input
                id="schedule-lead"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={minLeadMinutes}
                aria-invalid={Boolean(leadError)}
                onChange={(event) => setMinLeadMinutes(event.target.value)}
              />
              <p className={`text-xs ${leadError ? "text-destructive" : "text-muted-foreground"}`}>
                {leadError ?? "Stops a booking landing minutes before it starts."}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="schedule-horizon">Book up to (days ahead)</Label>
              <Input
                id="schedule-horizon"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={maxAdvanceDays}
                aria-invalid={Boolean(horizonError)}
                onChange={(event) => setMaxAdvanceDays(event.target.value)}
              />
              <p className={`text-xs ${horizonError ? "text-destructive" : "text-muted-foreground"}`}>
                {horizonError ?? `How far ahead customers may book, up to ${HORIZON_MAX} days.`}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Weekly hours</Label>
              <Button size="sm" variant="outline" onClick={addRule}>
                <Plus className="mr-2 h-4 w-4" />
                Add window
              </Button>
            </div>

            {rules.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                No working hours yet, so nothing can be booked. Add at least one
                window.
              </p>
            ) : (
              <div className="space-y-2">
                {rules.map((rule, index) => (
                  <div
                    key={`${rule.weekday}-${index}`}
                    className="flex flex-wrap items-center gap-2 rounded-md border p-2"
                  >
                    <Select
                      value={String(rule.weekday)}
                      onValueChange={(value) =>
                        updateRule(index, { weekday: Number(value) })
                      }
                    >
                      <SelectTrigger className="w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WEEKDAYS.map((day, dayIndex) => (
                          <SelectItem key={day} value={String(dayIndex)}>
                            {day}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Input
                      type="time"
                      className="w-32"
                      value={rule.startTime}
                      onChange={(event) =>
                        updateRule(index, { startTime: event.target.value })
                      }
                    />
                    <span className="text-sm text-muted-foreground">to</span>
                    <Input
                      type="time"
                      className="w-32"
                      value={rule.endTime}
                      onChange={(event) =>
                        updateRule(index, { endTime: event.target.value })
                      }
                    />

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => removeRule(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* ── Blocked dates ─────────────────────────────────────────────
              The weekly hours above are a PATTERN; this is where it is broken.
              Without it a doctor who works Thursdays works every Thursday
              forever, including the one they are on a plane. Dates are whole
              days in the clinic's time zone — the server converts, so an
              operator in another country blocks the right hours. */}
          <div className="space-y-2">
            <Label>Blocked dates</Label>
            <p className="text-xs text-muted-foreground">
              Leave, holidays or a closed day. These are taken out of the weekly
              hours above.
            </p>

            {!calendarId ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                Save the schedule first, then you can block specific dates.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
                  <div className="space-y-1">
                    <Label htmlFor="block-from" className="text-xs">
                      From
                    </Label>
                    <Input
                      id="block-from"
                      type="date"
                      className="w-40"
                      min={today}
                      value={blockStart}
                      onChange={(event) => {
                        const value = event.target.value;
                        setBlockStart(value);
                        // A single day is the common case, so mirror the end
                        // date rather than making them pick it twice.
                        if (!blockEnd || blockEnd < value) setBlockEnd(value);
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="block-to" className="text-xs">
                      To
                    </Label>
                    <Input
                      id="block-to"
                      type="date"
                      className="w-40"
                      min={blockStart || today}
                      value={blockEnd}
                      onChange={(event) => setBlockEnd(event.target.value)}
                    />
                  </div>
                  <div className="min-w-40 flex-1 space-y-1">
                    <Label htmlFor="block-reason" className="text-xs">
                      Reason
                    </Label>
                    <Input
                      id="block-reason"
                      placeholder="Annual leave"
                      value={blockReason}
                      onChange={(event) => setBlockReason(event.target.value)}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending || !blockRangeValid}
                    onClick={() => {
                      onAddException(calendarId, {
                        startDate: blockStart,
                        endDate: blockEnd,
                        reason: blockReason || null,
                      });
                      setBlockStart("");
                      setBlockEnd("");
                      setBlockReason("");
                    }}
                  >
                    Block
                  </Button>
                </div>

                {blockStart && blockStart < today && (
                  <p className="text-sm text-destructive">
                    The start date can&apos;t be in the past. Pick today or
                    later.
                  </p>
                )}
                {blockStart && blockEnd && blockEnd < blockStart && (
                  <p className="text-sm text-destructive">
                    The end date must be on or after the start date. For a
                    single day, use the same date twice.
                  </p>
                )}

                {exceptions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nothing blocked. The weekly hours apply every week.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {exceptions.map((exception) => (
                      <li
                        key={exception.id}
                        className="flex flex-wrap items-center gap-2 rounded-md border p-2"
                      >
                        <span className="text-sm font-medium">
                          {formatBlockRange(exception, timezone)}
                        </span>
                        {exception.reason && (
                          <span className="text-sm text-muted-foreground">
                            {exception.reason}
                          </span>
                        )}
                        {/* Blocking does not cancel what is already booked.
                            Saying so here is the difference between the team
                            phoning those patients and nobody noticing. */}
                        {exception.conflictingAppointments > 0 && (
                          <Badge
                            variant="outline"
                            className="border-amber-300 bg-amber-50 text-amber-800"
                          >
                            {exception.conflictingAppointments} already booked
                          </Badge>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ml-auto"
                          disabled={pending}
                          aria-label="Remove this block"
                          onClick={() => onDeleteException(exception.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={handleSave} disabled={pending || !formValid}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save schedule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Sat 3 Oct" for a single day, "3 Oct – 7 Oct" for a span.
 *
 * The stored period is half-open and ends at midnight of the day AFTER the last
 * blocked date, so a day is subtracted before display — otherwise a block on
 * the 3rd reads as "3 Oct – 4 Oct" and looks like an off-by-one to the person
 * who entered it.
 */
function formatBlockRange(
  exception: { startsAt: string; endsAt: string },
  timeZone: string,
): string {
  const format = (iso: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(new Date(iso));

  const lastDay = new Date(
    new Date(exception.endsAt).getTime() - 24 * 60 * 60_000,
  ).toISOString();

  const start = format(exception.startsAt);
  const end = format(lastDay);
  return start === end ? start : `${start} – ${end}`;
}
