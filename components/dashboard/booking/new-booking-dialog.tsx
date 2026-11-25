"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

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
import { Textarea } from "@/components/ui/textarea";
import { createManualBooking, fetchAvailableSlots } from "@/lib/booking/actions";
import type { AvailableSlot, BookableResource } from "@/lib/booking/types";

import { SlotPicker } from "./slot-picker";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teamId: string;
  resources: BookableResource[];
  onBooked: () => void;
};

const EMPTY_FORM = {
  patientName: "",
  patientEmail: "",
  patientPhone: "",
  notes: "",
};

/**
 * Manual booking.
 *
 * The operator picks from OFFERED slots rather than typing a time. That is the
 * same rule the AI will follow when this reaches the widget, and it exists for
 * the same reason: a typed time has to be parsed, and "21 September evening, 3
 * o'clock" is self-contradictory. Choosing from a computed list means the value
 * submitted is an exact instant off the real grid, so there is nothing left to
 * interpret — and the server re-checks it anyway, because minutes pass between
 * this list being built and the booking being submitted.
 */
export function NewBookingDialog({
  open,
  onOpenChange,
  teamId,
  resources,
  onBooked,
}: Props) {
  const bookable = resources.filter(
    (resource) => resource.isActive && resource.calendar?.isActive,
  );

  const [resourceId, setResourceId] = useState<string>("");
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<string>("");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [pending, startTransition] = useTransition();

  const resource = bookable.find((item) => item.id === resourceId) ?? null;
  const timeZone = resource?.calendar?.timezone ?? "UTC";

  // Reset everything when the dialog closes, so reopening never shows a stale
  // slot list that may already have been taken.
  useEffect(() => {
    if (!open) {
      setResourceId("");
      setSlots([]);
      setSelectedSlot("");
      setForm(EMPTY_FORM);
    }
  }, [open]);

  const loadSlots = useCallback(
    async (id: string) => {
      setLoadingSlots(true);
      setSlots([]);
      setSelectedSlot("");

      const result = await fetchAvailableSlots(teamId, id);
      if ("error" in result) {
        toast.error(result.error);
      } else {
        setSlots(result.slots);
      }
      setLoadingSlots(false);
    },
    [teamId],
  );

  const handleResourceChange = (id: string) => {
    setResourceId(id);
    void loadSlots(id);
  };

  const handleSubmit = () => {
    if (!resourceId || !selectedSlot) return;

    startTransition(async () => {
      const result = await createManualBooking(teamId, {
        resourceId,
        startsAt: selectedSlot,
        patientName: form.patientName,
        patientEmail: form.patientEmail || null,
        patientPhone: form.patientPhone || null,
        notes: form.notes || null,
      });

      if (result.error) {
        toast.error(result.error);
        // The slot may have just gone; refresh so the operator sees what is
        // still actually free rather than re-picking the same dead time.
        if (resourceId) void loadSlots(resourceId);
        return;
      }

      toast.success(result.success ?? "Appointment booked.");
      onOpenChange(false);
      onBooked();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>
            Pick an open time, then take the customer&apos;s details.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="booking-resource">Who is it with?</Label>
            <Select value={resourceId} onValueChange={handleResourceChange}>
              <SelectTrigger id="booking-resource">
                <SelectValue placeholder="Choose a person" />
              </SelectTrigger>
              <SelectContent>
                {bookable.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.displayName}
                    {item.specialty ? ` · ${item.specialty}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {resourceId && (
            <div className="space-y-2">
              <Label>Open times</Label>
              <SlotPicker
                slots={slots}
                loading={loadingSlots}
                timeZone={timeZone}
                selected={selectedSlot}
                onSelect={setSelectedSlot}
              />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="booking-name">Customer name</Label>
            <Input
              id="booking-name"
              value={form.patientName}
              onChange={(event) =>
                setForm({ ...form, patientName: event.target.value })
              }
              placeholder="Full name"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="booking-email">Email</Label>
              <Input
                id="booking-email"
                type="email"
                value={form.patientEmail}
                onChange={(event) =>
                  setForm({ ...form, patientEmail: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="booking-phone">Phone</Label>
              <Input
                id="booking-phone"
                value={form.patientPhone}
                onChange={(event) =>
                  setForm({ ...form, patientPhone: event.target.value })
                }
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="booking-notes">Notes</Label>
            <Textarea
              id="booking-notes"
              rows={2}
              value={form.notes}
              onChange={(event) =>
                setForm({ ...form, notes: event.target.value })
              }
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={
              pending || !resourceId || !selectedSlot || !form.patientName.trim()
            }
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Book appointment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

