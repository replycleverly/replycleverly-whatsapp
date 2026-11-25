"use client";

import {
  useCallback,
  useEffect,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  Code2,
  Loader2,
  Pencil,
  Plus,
  ShieldOff,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  addException,
  createResource,
  deleteException,
  deleteResource,
  fetchAppointmentsSettingsData,
  saveSchedule,
  setBookingEnabled,
  setResourceActive,
  updateResource,
} from "@/lib/booking/actions";
import type {
  AppointmentsSettingsData,
  BookableResource,
  BookingPageError,
} from "@/lib/booking/types";

import { BookingPlanAlert } from "./booking-plan-alert";
import { ScheduleEditor } from "./schedule-editor";

function isError(
  data: AppointmentsSettingsData | BookingPageError,
): data is BookingPageError {
  return "message" in data;
}

const EMPTY_RESOURCE = {
  displayName: "",
  specialty: "",
  description: "",
};

/**
 * Wraps a control that is disabled by the plan. A disabled button emits no
 * pointer events, so the tooltip trigger goes on a wrapping span.
 */
function PlanTip({
  locked,
  hint,
  children,
}: {
  locked: boolean;
  hint: string;
  children: ReactNode;
}) {
  if (!locked) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex" tabIndex={0}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{hint}</TooltipContent>
    </Tooltip>
  );
}

export function AppointmentsSettingsContent() {
  const { selectedTeamId } = useSelectedTeam();
  const [data, setData] = useState<
    AppointmentsSettingsData | BookingPageError | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [resourceDialog, setResourceDialog] = useState<{
    open: boolean;
    editing: BookableResource | null;
  }>({ open: false, editing: null });
  const [form, setForm] = useState(EMPTY_RESOURCE);
  const [scheduleFor, setScheduleFor] = useState<BookableResource | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BookableResource | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    if (!selectedTeamId) return;
    setLoading(true);
    setData(await fetchAppointmentsSettingsData(selectedTeamId));
    setLoading(false);
  }, [selectedTeamId]);

  useEffect(() => {
    void load();
  }, [load]);

  const page = data && !isError(data) ? data : null;

  const runMutation = useCallback(
    (
      action: () => Promise<{ error?: string; success?: string }>,
      onDone?: () => void,
    ) => {
      startTransition(async () => {
        const result = await action();
        if (result.error) {
          toast.error(result.error);
          return;
        }
        if (result.success) toast.success(result.success);
        await load();
        onDone?.();
      });
    },
    [load],
  );

  if (data && isError(data)) {
    return (
      <Alert variant="destructive">
        <ShieldOff className="h-4 w-4" />
        <AlertTitle>Booking settings unavailable</AlertTitle>
        <AlertDescription>{data.message}</AlertDescription>
      </Alert>
    );
  }

  if (loading || !page) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const openCreate = () => {
    setForm(EMPTY_RESOURCE);
    setResourceDialog({ open: true, editing: null });
  };

  const openEdit = (resource: BookableResource) => {
    setForm({
      displayName: resource.displayName,
      specialty: resource.specialty ?? "",
      description: resource.description ?? "",
    });
    setResourceDialog({ open: true, editing: resource });
  };

  const submitResource = () => {
    const input = {
      displayName: form.displayName,
      specialty: form.specialty || null,
      description: form.description || null,
    };

    runMutation(
      () =>
        resourceDialog.editing
          ? updateResource(page.teamId, resourceDialog.editing.id, input)
          : createResource(page.teamId, input),
      () => setResourceDialog({ open: false, editing: null }),
    );
  };

  // Plan gate for SETUP (the server re-checks it in every action). Deleting and
  // pausing stay open so a downgraded business can wind down what it has.
  const setupLocked = !page.plan.included;
  const setupLockedHint = `Booking is available on the ${page.plan.minPlanLabel} plan. Upgrade to set it up.`;

  return (
    <TooltipProvider>
      <div className="space-y-6">
        <header>
          <h1 className="text-xl font-semibold">Bookings</h1>
          <p className="text-sm text-muted-foreground">
            What can be booked at {page.teamName}, and when.
          </p>
        </header>

        {!page.plan.included && (
          <BookingPlanAlert
            body={`Appointments are available on the ${page.plan.minPlanLabel} plan. Upgrade to set up people and hours and turn booking on. Existing resources and appointments stay visible.`}
          />
        )}

        {!page.platformEnabled && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Booking is paused across the platform</AlertTitle>
            <AlertDescription>
              New bookings are temporarily unavailable while we carry out
              maintenance. Your existing appointments are unaffected, and this
              business&apos;s own setting is kept as you leave it.
            </AlertDescription>
          </Alert>
        )}

        {/* `flex-row` is doing real work here: Card's own base class is
            `flex flex-col`, and `flex-wrap` does not override a flex DIRECTION
            (different utility group, so tailwind-merge keeps both). Without an
            explicit direction the card stays a column, where `items-center`
            centres the text horizontally and `justify-between` pushes the
            switch onto its own line underneath. */}
        <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Take bookings</p>
            <p className="text-sm text-muted-foreground">
              When this is off, nobody can book. The AI will not offer times and
              the booking screens refuse new appointments.
            </p>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={
                  page.canManage &&
                  (page.plan.included || page.isBookingEnabled)
                    ? undefined
                    : 0
                }
              >
                <Switch
                  checked={page.isBookingEnabled}
                  disabled={
                    !page.canManage ||
                    (!page.plan.included && !page.isBookingEnabled) ||
                    pending
                  }
                  onCheckedChange={(checked) =>
                    runMutation(() => setBookingEnabled(page.teamId, checked))
                  }
                />
              </span>
            </TooltipTrigger>
            {(!page.canManage ||
              (!page.plan.included && !page.isBookingEnabled)) && (
              <TooltipContent className="max-w-xs">
                {!page.canManage
                  ? "You do not have permission to manage booking."
                  : `Booking is available on the ${page.plan.minPlanLabel} plan. Upgrade to turn it on.`}
              </TooltipContent>
            )}
          </Tooltip>
        </Card>

        <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              Take bookings from your own website or system
            </p>
            <p className="text-sm text-muted-foreground">
              The Booking API lets another system check open times and book,
              cancel or move appointments at {page.teamName}, under the same
              rules as chat. It needs a resource with a schedule, Take bookings
              turned on, and an API key for this business.
            </p>
          </div>
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link href="/dashboard/settings/api#booking-api">
              <Code2 className="mr-2 h-4 w-4" />
              Booking API guide
            </Link>
          </Button>
        </Card>

        <Card className="p-0">
          <div className="flex items-center justify-between border-b p-4">
            <div>
              <p className="text-sm font-medium">Resources</p>
              <p className="text-sm text-muted-foreground">
                A resource is a person, room or service that can be booked. Each
                one gets its own schedule.
              </p>
            </div>
            <PlanTip locked={setupLocked} hint={setupLockedHint}>
              <Button
                size="sm"
                onClick={openCreate}
                disabled={!page.canManage || setupLocked}
              >
                <Plus className="mr-2 h-4 w-4" />
                Add Resource
              </Button>
            </PlanTip>
          </div>

          {page.resources.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No resources yet. Add a resource, give it a schedule, then turn
              booking on.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Schedule</TableHead>
                  <TableHead>Taking bookings</TableHead>
                  <TableHead className="w-32" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.resources.map((resource) => (
                  <TableRow key={resource.id}>
                    <TableCell className="font-medium">
                      {resource.displayName}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {resource.specialty ?? "Not set"}
                    </TableCell>
                    <TableCell>
                      {resource.calendar ? (
                        <span className="text-sm text-muted-foreground">
                          {resource.calendar.slotMinutes} min ·{" "}
                          {resource.calendar.rules.filter((r) => r.isActive)
                            .length || "no"}{" "}
                          working window
                          {resource.calendar.rules.filter((r) => r.isActive)
                            .length === 1
                            ? ""
                            : "s"}
                        </span>
                      ) : (
                        <Badge variant="outline">Not set up</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {/* Temporary switch, distinct from removal: off stops NEW
                          bookings while every appointment already made stays
                          honoured and visible. The server re-checks both this
                          and is_deleted — the toggle is the affordance. */}
                      <div className="flex items-center gap-2">
                        {/* A plan without booking can still pause a person, but
                            not bring one back. */}
                        <PlanTip
                          locked={setupLocked && !resource.isActive}
                          hint={setupLockedHint}
                        >
                          <Switch
                            checked={resource.isActive}
                            disabled={
                              !page.canManage ||
                              (setupLocked && !resource.isActive) ||
                              pending
                            }
                            aria-label={`${resource.isActive ? "Stop" : "Start"} bookings for ${resource.displayName}`}
                            onCheckedChange={(checked) =>
                              runMutation(() =>
                                setResourceActive(
                                  page.teamId,
                                  resource.id,
                                  checked,
                                ),
                              )
                            }
                          />
                        </PlanTip>
                        <span className="text-sm text-muted-foreground">
                          {resource.isActive ? "On" : "Paused"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      {/* The primary action on a row: a resource with no
                          schedule cannot be booked, so this must read as the
                          next step rather than blend in with the icon buttons. */}
                      <PlanTip locked={setupLocked} hint={setupLockedHint}>
                        <Button
                          size="sm"
                          onClick={() => setScheduleFor(resource)}
                          disabled={!page.canManage || setupLocked}
                        >
                          Schedule
                        </Button>
                      </PlanTip>
                      <PlanTip locked={setupLocked} hint={setupLockedHint}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEdit(resource)}
                          disabled={!page.canManage || setupLocked}
                          aria-label={`Edit ${resource.displayName}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </PlanTip>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setPendingDelete(resource)}
                        disabled={!page.canManage || pending}
                        aria-label={`Delete ${resource.displayName}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        <Dialog
          open={resourceDialog.open}
          onOpenChange={(open) =>
            setResourceDialog({
              open,
              editing: open ? resourceDialog.editing : null,
            })
          }
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {resourceDialog.editing ? "Edit Resource" : "Add Resource"}
              </DialogTitle>
              <DialogDescription>
                A person, room or service that can be booked. The category is
                what makes &ldquo;do you have an ENT?&rdquo; a question with a
                definite answer.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="resource-name">Resource Name</Label>
                <Input
                  id="resource-name"
                  value={form.displayName}
                  onChange={(event) =>
                    setForm({ ...form, displayName: event.target.value })
                  }
                  placeholder="Dr. Aisha Khan"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="resource-specialty">Category</Label>
                <Input
                  id="resource-specialty"
                  value={form.specialty}
                  onChange={(event) =>
                    setForm({ ...form, specialty: event.target.value })
                  }
                  placeholder="ENT"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="resource-description">Description</Label>
                <Textarea
                  id="resource-description"
                  rows={2}
                  value={form.description}
                  onChange={(event) =>
                    setForm({ ...form, description: event.target.value })
                  }
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() =>
                  setResourceDialog({ open: false, editing: null })
                }
              >
                Cancel
              </Button>
              <Button
                onClick={submitResource}
                disabled={pending || !form.displayName.trim()}
              >
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Deleting a person cascades to their calendar, their working hours
            and every appointment on it. The count is named rather than hinted
            at, because "are you sure?" alone does not tell somebody they are
            about to erase patients' confirmed times. The server refuses this
            outright while any are still ahead — this dialog explains, it does
            not enforce. */}
        <AlertDialog
          open={pendingDelete !== null}
          onOpenChange={(open) => !open && setPendingDelete(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Remove {pendingDelete?.displayName}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {pendingDelete && pendingDelete.upcomingAppointments > 0 ? (
                  <>
                    {pendingDelete.displayName} has{" "}
                    <strong>
                      {pendingDelete.upcomingAppointments} upcoming appointment
                      {pendingDelete.upcomingAppointments === 1 ? "" : "s"}
                    </strong>
                    . Those customers have already been given a time, so this
                    resource cannot be removed yet. Cancel the appointments
                    first, or pause the resource instead: a paused resource
                    takes no new bookings but keeps the ones already made.
                  </>
                ) : (
                  <>
                    {pendingDelete?.displayName} will be removed from the list
                    and stop appearing anywhere in booking. Past appointment
                    history is kept rather than erased, so your records stay
                    intact. To pause it temporarily instead, use the Taking
                    bookings switch.
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction
                disabled={
                  pending || (pendingDelete?.upcomingAppointments ?? 0) > 0
                }
                onClick={(event) => {
                  // Keep the dialog mounted until the server answers, so a
                  // refusal is not shown against a closed, empty dialog.
                  event.preventDefault();
                  if (!pendingDelete) return;
                  runMutation(
                    () => deleteResource(page.teamId, pendingDelete.id),
                    () => setPendingDelete(null),
                  );
                }}
              >
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <ScheduleEditor
          resource={scheduleFor}
          teamId={page.teamId}
          onClose={() => setScheduleFor(null)}
          onSave={(resourceId, calendar, rules) =>
            runMutation(
              () => saveSchedule(page.teamId, resourceId, calendar, rules),
              // Close on success so the operator sees the roster update
              // immediately rather than wondering whether it saved.
              () => setScheduleFor(null),
            )
          }
          onAddException={(calendarId, input) =>
            runMutation(() => addException(page.teamId, calendarId, input))
          }
          onDeleteException={(exceptionId) =>
            runMutation(() => deleteException(page.teamId, exceptionId))
          }
          pending={pending}
        />
      </div>
    </TooltipProvider>
  );
}
