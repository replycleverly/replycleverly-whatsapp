"use client";

import { useCallback, useState, useTransition } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  fetchAvailableSlots,
  rescheduleAppointment,
  updateAppointmentDetails,
} from "@/lib/booking/actions";
import type { AppointmentRecord, AvailableSlot } from "@/lib/booking/types";

import { formatSlotDateTime } from "./booking-format";
import { SlotPicker } from "./slot-picker";

type Props = {
  /** Mount only while editing, keyed by the booking, so each open starts fresh. */
  appointment: AppointmentRecord;
  onOpenChange: (open: boolean) => void;
  teamId: string;
  /** Called after any save; `appointmentId` is the booking as it now stands. */
  onSaved: (appointmentId: string | null) => void;
};

function formFrom(appointment: AppointmentRecord) {
  return {
    patientName: appointment.patientName ?? "",
    patientEmail: appointment.patientEmail ?? "",
    patientPhone: appointment.patientPhone ?? "",
    notes: appointment.notes ?? "",
  };
}

/**
 * Edit a live booking: correct the customer's details, move it to another open
 * time with the same person, or both. The resource is fixed — a booking with
 * somebody else is a cancel and a new booking.
 *
 * Details save first, then the move: a move copies the booking's details onto
 * the new row, so saving them second would write them to the row just retired.
 */
export function EditBookingDialog({
  appointment,
  onOpenChange,
  teamId,
  onSaved,
}: Props) {
  const [form, setForm] = useState(() => formFrom(appointment));
  const [changingTime, setChangingTime] = useState(false);
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [pending, startTransition] = useTransition();

  const loadSlots = useCallback(async () => {
    setLoadingSlots(true);
    setSlots([]);
    setSelectedSlot("");

    const result = await fetchAvailableSlots(teamId, appointment.resourceId);
    if ("error" in result) {
      toast.error(result.error);
    } else {
      setSlots(result.slots);
    }
    setLoadingSlots(false);
  }, [appointment, teamId]);

  const original = formFrom(appointment);
  const detailsChanged = (
    Object.keys(original) as Array<keyof typeof original>
  ).some((key) => form[key].trim() !== original[key].trim());
  const canSave =
    !pending &&
    form.patientName.trim() !== "" &&
    (detailsChanged || selectedSlot !== "");

  const handleSave = () => {
    startTransition(async () => {
      if (detailsChanged) {
        const result = await updateAppointmentDetails(teamId, appointment.id, {
          patientName: form.patientName,
          patientEmail: form.patientEmail || null,
          patientPhone: form.patientPhone || null,
          notes: form.notes || null,
        });
        if (result.error) {
          toast.error(result.error);
          return;
        }
      }

      if (selectedSlot) {
        const result = await rescheduleAppointment(
          teamId,
          appointment.id,
          selectedSlot,
        );
        if (result.error) {
          toast.error(
            detailsChanged
              ? `Details saved, but the time was not changed: ${result.error}`
              : result.error,
          );
          // The slot may have just gone; show what is still actually free.
          void loadSlots();
          if (detailsChanged) onSaved(appointment.id);
          return;
        }
        toast.success(result.success ?? "Appointment moved.");
        onOpenChange(false);
        onSaved(result.appointment?.id ?? null);
        return;
      }

      toast.success("Appointment updated.");
      onOpenChange(false);
      onSaved(appointment.id);
    });
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit booking</DialogTitle>
          <DialogDescription>
            {appointment.resourceName}
            {appointment.resourceSpecialty
              ? ` · ${appointment.resourceSpecialty}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Time</Label>
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <span className="text-sm">
                {formatSlotDateTime(appointment.startsAt, appointment.timezone)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (changingTime) {
                    setChangingTime(false);
                    setSelectedSlot("");
                  } else {
                    setChangingTime(true);
                    void loadSlots();
                  }
                }}
              >
                {changingTime ? "Keep this time" : "Change time"}
              </Button>
            </div>
            {changingTime && (
              <>
                <SlotPicker
                  slots={slots}
                  loading={loadingSlots}
                  timeZone={appointment.timezone}
                  selected={selectedSlot}
                  onSelect={setSelectedSlot}
                />
                <p className="text-xs text-muted-foreground">
                  The customer is emailed the new time when you save.
                </p>
              </>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-booking-name">Customer name</Label>
            <Input
              id="edit-booking-name"
              value={form.patientName}
              onChange={(event) =>
                setForm({ ...form, patientName: event.target.value })
              }
              placeholder="Full name"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="edit-booking-email">Email</Label>
              <Input
                id="edit-booking-email"
                type="email"
                value={form.patientEmail}
                onChange={(event) =>
                  setForm({ ...form, patientEmail: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-booking-phone">Phone</Label>
              <Input
                id="edit-booking-phone"
                value={form.patientPhone}
                onChange={(event) =>
                  setForm({ ...form, patientPhone: event.target.value })
                }
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-booking-notes">Notes</Label>
            <Textarea
              id="edit-booking-notes"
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
            Close
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
