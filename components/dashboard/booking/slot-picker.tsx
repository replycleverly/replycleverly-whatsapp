"use client";

import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AvailableSlot } from "@/lib/booking/types";

import { dayKey, formatSlotDate, formatSlotTime } from "./booking-format";

/**
 * The offered open times for one resource, grouped by day. Shared by the new
 * booking and edit booking dialogs, so both pick from the same computed grid
 * rather than a typed time.
 */
export function SlotPicker({
  slots,
  loading,
  timeZone,
  selected,
  onSelect,
}: {
  slots: AvailableSlot[];
  loading: boolean;
  timeZone: string;
  selected: string;
  onSelect: (startsAt: string) => void;
}) {
  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Finding open times…
      </p>
    );
  }

  const grouped = groupSlots(slots, timeZone);

  if (grouped.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No open times in the next two weeks. Check the working hours for this
        person in appointment settings.
      </p>
    );
  }

  return (
    <div className="max-h-56 space-y-3 overflow-y-auto rounded-md border p-3">
      {grouped.map((group) => (
        <div key={group.key}>
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {group.label}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {group.items.map((slot) => (
              <Button
                key={slot.startsAt}
                type="button"
                size="sm"
                variant={selected === slot.startsAt ? "default" : "outline"}
                onClick={() => onSelect(slot.startsAt)}
              >
                {formatSlotTime(slot.startsAt, timeZone)}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function groupSlots(
  slots: AvailableSlot[],
  timeZone: string,
): Array<{ key: string; label: string; items: AvailableSlot[] }> {
  const groups: Array<{
    key: string;
    label: string;
    items: AvailableSlot[];
  }> = [];

  for (const slot of slots) {
    const key = dayKey(slot.startsAt, timeZone);
    const existing = groups.find((group) => group.key === key);

    if (existing) {
      existing.items.push(slot);
    } else {
      groups.push({
        key,
        label: formatSlotDate(slot.startsAt, timeZone),
        items: [slot],
      });
    }
  }

  return groups;
}
