"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  Bot,
  CalendarPlus,
  CalendarX,
  Check,
  Link2,
  Loader2,
  Mail,
  MailCheck,
  MailMinus,
  MailX,
  Pencil,
  ShieldOff,
  User,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  cancelAppointment,
  fetchBookingPageData,
  markAppointmentOutcome,
  setBookingEnabled,
} from "@/lib/booking/actions";
import type {
  AppointmentRecord,
  BookingEmailNotice,
  BookingPageData,
  BookingPageError,
  BookingViewKey,
} from "@/lib/booking/types";

import {
  BOOKED_BY_LABELS,
  formatBookedAt,
  formatSlotDateTime,
  formatSlotTime,
  groupByDay,
  minutesUntilHoldExpiry,
  STATUS_LABELS,
  STATUS_DOTS,
  STATUS_TONES,
} from "./booking-format";
import { BookingPlanAlert } from "./booking-plan-alert";
import { EditBookingDialog } from "./edit-booking-dialog";
import { NewBookingDialog } from "./new-booking-dialog";

const VIEW_TITLES: Record<BookingViewKey, string> = {
  today: "Today",
  upcoming: "Upcoming",
  attention: "Needs Attention",
  all: "All Bookings",
};

const VIEW_BLURBS: Record<BookingViewKey, string> = {
  today: "Every appointment booked for today, soonest first.",
  upcoming: "The next seven days.",
  attention:
    "Holds about to lapse, and past appointments nobody has closed off yet.",
  all: "The most recent 200 appointments for this business.",
};

function isError(
  data: BookingPageData | BookingPageError,
): data is BookingPageError {
  return "message" in data;
}

export function BookingPageContent({ view }: { view: BookingViewKey }) {
  const { selectedTeamId } = useSelectedTeam();
  const [data, setData] = useState<BookingPageData | BookingPageError | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AppointmentRecord | null>(null);
  const [pending, startTransition] = useTransition();
  // 1-based. The server clamps a page past the end to the last one, and the
  // effect below adopts what it actually returned, so a cancel that empties
  // the final page walks back rather than showing nothing.
  const [pageNumber, setPageNumber] = useState(1);

  const load = useCallback(async () => {
    if (!selectedTeamId) return;
    setLoading(true);
    const result = await fetchBookingPageData(selectedTeamId, view, pageNumber);
    setData(result);
    if (!isError(result) && result.pagination.page !== pageNumber) {
      setPageNumber(result.pagination.page);
    }
    setLoading(false);
  }, [selectedTeamId, view, pageNumber]);

  useEffect(() => {
    void load();
  }, [load]);

  // A different view or business starts from its first page.
  useEffect(() => {
    setPageNumber(1);
  }, [selectedTeamId, view]);

  const page = data && !isError(data) ? data : null;
  const appointments = useMemo(() => page?.appointments ?? [], [page]);

  const selected = useMemo(
    () =>
      appointments.find((appointment) => appointment.id === selectedId) ?? null,
    [appointments, selectedId],
  );

  // Keep a selection alive across a refresh, but drop it when that appointment
  // leaves the current view.
  useEffect(() => {
    if (selectedId && !appointments.some((item) => item.id === selectedId)) {
      setSelectedId(null);
    }
  }, [appointments, selectedId]);

  const runMutation = useCallback(
    (action: () => Promise<{ error?: string; success?: string }>) => {
      startTransition(async () => {
        const result = await action();
        if (result.error) {
          toast.error(result.error);
          return;
        }
        if (result.success) toast.success(result.success);
        await load();
      });
    },
    [load],
  );

  if (!selectedTeamId) {
    return <BookingSkeleton />;
  }

  if (data && isError(data)) {
    return (
      <Alert variant="destructive">
        <ShieldOff className="h-4 w-4" />
        <AlertTitle>Booking unavailable</AlertTitle>
        <AlertDescription>{data.message}</AlertDescription>
      </Alert>
    );
  }

  if (loading || !page) {
    return <BookingSkeleton />;
  }

  const canBook = page.canManage && page.gate.allowed;
  const hasBookableResource = page.resources.some(
    (resource) => resource.isActive && resource.calendar?.isActive,
  );

  return (
    <TooltipProvider>
      <div className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold">{VIEW_TITLES[view]}</h1>
              <Badge variant="secondary" className="tabular-nums">
                {page.pagination.total}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">{VIEW_BLURBS[view]}</p>
          </div>

          <div className="flex items-center gap-4">
            {/* The business's own switch, in reach of the people who actually
                need it — a clinic closing its books for the afternoon should not
                have to go hunting through Settings. Same column, same server
                action as the settings page; this is a second surface on one
                rule, never a second rule. */}
            <div className="flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={
                      page.canManage &&
                      page.platformEnabled &&
                      (page.plan.included || page.isBookingEnabled)
                        ? undefined
                        : 0
                    }
                  >
                    <Switch
                      id="booking-enabled"
                      checked={page.isBookingEnabled}
                      disabled={
                        !page.canManage ||
                        !page.platformEnabled ||
                        // A plan without booking can still switch it OFF.
                        (!page.plan.included && !page.isBookingEnabled) ||
                        pending
                      }
                      onCheckedChange={(checked) =>
                        runMutation(() =>
                          setBookingEnabled(page.teamId, checked),
                        )
                      }
                    />
                  </span>
                </TooltipTrigger>
                {(!page.canManage ||
                  !page.platformEnabled ||
                  (!page.plan.included && !page.isBookingEnabled)) && (
                  <TooltipContent className="max-w-xs">
                    {!page.canManage
                      ? "You do not have permission to manage booking."
                      : !page.platformEnabled
                        ? "Booking is paused across the platform for maintenance. Your own setting is kept as you leave it."
                        : `Booking is available on the ${page.plan.minPlanLabel} plan. Upgrade to turn it on.`}
                  </TooltipContent>
                )}
              </Tooltip>
              <Label htmlFor="booking-enabled" className="text-sm">
                Taking bookings
              </Label>
            </div>

            {/* A disabled button emits no pointer events, so the tooltip trigger
                goes on a wrapping span. The reason shown here is the SAME string
                the server action returns when called directly. */}
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={canBook ? undefined : 0}>
                  <Button
                    onClick={() => setDialogOpen(true)}
                    disabled={!canBook || !hasBookableResource}
                  >
                    <CalendarPlus className="mr-2 h-4 w-4" />
                    New booking
                  </Button>
                </span>
              </TooltipTrigger>
              {(!canBook || !hasBookableResource) && (
                <TooltipContent className="max-w-xs">
                  {!page.canManage
                    ? "You do not have permission to manage booking."
                    : !page.gate.allowed
                      ? page.gate.reason
                      : "Add someone with a schedule and working hours first."}
                </TooltipContent>
              )}
            </Tooltip>
          </div>
        </header>

        {!page.gate.allowed &&
          (page.gate.code === "plan_not_included" ? (
            <BookingPlanAlert
              body={`Appointments are available on the ${page.plan.minPlanLabel} plan. Your existing appointments stay visible and can still be cancelled.`}
            />
          ) : (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>New bookings are paused</AlertTitle>
              <AlertDescription>
                <p>
                  {page.gate.reason}{" "}
                  {page.gate.code === "team_disabled" && (
                    <Link
                      href="/dashboard/settings/appointments"
                      className="underline underline-offset-4"
                    >
                      Open appointment settings
                    </Link>
                  )}
                </p>
              </AlertDescription>
            </Alert>
          ))}

        <Card className="gap-0 overflow-hidden p-0">
          {appointments.length === 0 ? (
            <EmptyState view={view} canManage={page.canManage} />
          ) : (
            <ul className="divide-y">
              {groupByDay(appointments).map((group) => (
                <li key={group.key}>
                  <p className="bg-muted/50 px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {group.label}
                  </p>
                  <ul className="divide-y">
                    {group.items.map((appointment) => (
                      <AppointmentRow
                        key={appointment.id}
                        appointment={appointment}
                        selected={appointment.id === selectedId}
                        onSelect={() => setSelectedId(appointment.id)}
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {page.pagination.total > 0 && (
            <PaginationFooter
              pagination={page.pagination}
              busy={loading || pending}
              onPage={setPageNumber}
            />
          )}
        </Card>

        <DetailSheet
          appointment={selected}
          canManage={page.canManage}
          pending={pending}
          onClose={() => setSelectedId(null)}
          onEdit={setEditing}
          onCancel={(id) =>
            runMutation(() => cancelAppointment(page.teamId, id))
          }
          onOutcome={(id, outcome) =>
            runMutation(() => markAppointmentOutcome(page.teamId, id, outcome))
          }
        />

        {editing && (
          <EditBookingDialog
            key={editing.id}
            appointment={editing}
            teamId={page.teamId}
            onOpenChange={(open) => {
              if (!open) setEditing(null);
            }}
            onSaved={(appointmentId) => {
              // A move retires the old row for a new one; follow the booking.
              if (appointmentId) setSelectedId(appointmentId);
              void load();
            }}
          />
        )}

        <NewBookingDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          teamId={page.teamId}
          resources={page.resources}
          onBooked={() => void load()}
        />
      </div>
    </TooltipProvider>
  );
}

function PaginationFooter({
  pagination,
  busy,
  onPage,
}: {
  pagination: BookingPageData["pagination"];
  busy: boolean;
  onPage: (page: number) => void;
}) {
  const { page, pageSize, total } = pagination;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rangeStart = (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, total);

  return (
    <div className="flex items-center justify-between border-t px-4 py-2.5 text-sm text-muted-foreground">
      <span className="tabular-nums">
        Showing {rangeStart}–{rangeEnd} of {total}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1 || busy}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </Button>
        <span className="tabular-nums">
          Page {page} of {totalPages}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages || busy}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

const EMAIL_KIND_TITLES: Record<BookingEmailNotice["kind"], string> = {
  booking_confirmed: "Confirmation email to customer",
  booking_rescheduled: "Booking moved email to customer",
  booking_cancelled: "Cancellation email to customer",
};

const EMAIL_STATUS_ICONS = {
  sent: {
    Icon: MailCheck,
    className: "text-emerald-600 dark:text-emerald-400",
  },
  failed: { Icon: MailX, className: "text-red-600 dark:text-red-400" },
  not_sent: { Icon: MailMinus, className: "text-muted-foreground" },
} as const;

/** One line saying what happened to the owner's email, in the owner's words. */
function emailNoticeSummary(notice: BookingEmailNotice): string {
  if (notice.status === "sent") {
    return notice.recipient ? `Sent to ${notice.recipient}` : "Sent";
  }
  if (notice.status === "failed") return "Your email server could not send it";
  return "Not sent";
}

/** Why it did not go out, translated from the SMTP / notifier reason. */
function emailNoticeReason(notice: BookingEmailNotice): string | null {
  if (notice.status === "sent") return null;
  const error = notice.error ?? "";
  if (/smtp not configured/i.test(error)) {
    return "Your email server isn't set up, so booking emails can't be sent.";
  }
  if (/did not give an email|no recipient/i.test(error)) {
    return "The customer didn't give an email address, so there was nowhere to send it.";
  }
  return error || null;
}

function EmailNoticeIcon({ notice }: { notice: BookingEmailNotice }) {
  const { Icon, className } = EMAIL_STATUS_ICONS[notice.status];
  const reason = emailNoticeReason(notice);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={`shrink-0 ${className}`}>
          <Icon
            className="h-4 w-4"
            aria-label={`${EMAIL_KIND_TITLES[notice.kind]}: ${emailNoticeSummary(notice)}`}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-medium">{EMAIL_KIND_TITLES[notice.kind]}</p>
        <p>{emailNoticeSummary(notice)}</p>
        {reason && <p className="max-w-64">{reason}</p>}
      </TooltipContent>
    </Tooltip>
  );
}

function AppointmentRow({
  appointment,
  selected,
  onSelect,
}: {
  appointment: AppointmentRecord;
  selected: boolean;
  onSelect: () => void;
}) {
  const holdMinutes = minutesUntilHoldExpiry(appointment);

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-muted/50 ${
          selected ? "bg-muted" : ""
        }`}
      >
        {/* A cancelled booking no longer holds its time: struck through and
            dimmed so the live ones stand out in a mixed list. */}
        <span
          className={`w-16 shrink-0 text-sm font-semibold tabular-nums ${
            appointment.status === "cancelled"
              ? "text-muted-foreground line-through decoration-muted-foreground/60"
              : ""
          }`}
        >
          {formatSlotTime(appointment.startsAt, appointment.timezone)}
        </span>

        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-sm font-medium ${
              appointment.status === "cancelled" ? "text-muted-foreground" : ""
            }`}
          >
            {appointment.patientName ?? "No name given"}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {appointment.resourceName}
            {appointment.resourceSpecialty
              ? ` · ${appointment.resourceSpecialty}`
              : ""}
            {appointment.origin !== "provider_sync" &&
              ` · Booked ${formatBookedAt(appointment.createdAt, appointment.timezone)}`}
          </span>
        </span>

        {/* Whether the AI or a person made the booking is the first thing an
            owner wants to know while they are learning to trust the feature. */}
        <span className="shrink-0 text-muted-foreground" aria-hidden>
          {appointment.bookedBy === "ai" ? (
            <Bot className="h-4 w-4" />
          ) : (
            <User className="h-4 w-4" />
          )}
        </span>

        {appointment.emailNotice && (
          <EmailNoticeIcon notice={appointment.emailNotice} />
        )}

        <Badge
          variant="outline"
          className={`shrink-0 gap-1.5 ${STATUS_TONES[appointment.status]}`}
        >
          <span
            className={`size-1.5 rounded-full ${STATUS_DOTS[appointment.status]}`}
            aria-hidden
          />
          {appointment.status === "hold" && holdMinutes !== null
            ? holdMinutes > 0
              ? `Holding ${holdMinutes}m`
              : "Hold lapsed"
            : STATUS_LABELS[appointment.status]}
        </Badge>
      </button>
    </li>
  );
}

function EmailNoticeSection({ notice }: { notice: BookingEmailNotice }) {
  const { Icon, className } = EMAIL_STATUS_ICONS[notice.status];
  const reason = emailNoticeReason(notice);
  const smtpMissing = /smtp not configured/i.test(notice.error ?? "");
  return (
    <section className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {EMAIL_KIND_TITLES[notice.kind]}
      </p>
      <p className={`flex items-center gap-2 text-sm ${className}`}>
        <Icon className="h-4 w-4" aria-hidden />
        {emailNoticeSummary(notice)}
      </p>
      {reason && <p className="text-sm text-muted-foreground">{reason}</p>}
      {smtpMissing && (
        <Link
          href="/dashboard/settings/integrations"
          className="text-sm underline underline-offset-4"
        >
          Set up your email server
        </Link>
      )}
    </section>
  );
}

function DetailSheet({
  appointment,
  canManage,
  pending,
  onClose,
  onEdit,
  onCancel,
  onOutcome,
}: {
  appointment: AppointmentRecord | null;
  canManage: boolean;
  pending: boolean;
  onClose: () => void;
  onEdit: (appointment: AppointmentRecord) => void;
  onCancel: (id: string) => void;
  onOutcome: (id: string, outcome: "completed" | "no_show") => void;
}) {
  // Keep the last appointment on screen while the sheet slides shut, so it
  // does not empty out mid-animation.
  const [shown, setShown] = useState(appointment);
  if (appointment && appointment !== shown) setShown(appointment);

  return (
    <Sheet
      open={appointment !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="gap-0 sm:max-w-md">
        {shown && (
          <DetailBody
            appointment={shown}
            canManage={canManage}
            pending={pending}
            onEdit={onEdit}
            onCancel={onCancel}
            onOutcome={onOutcome}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailBody({
  appointment,
  canManage,
  pending,
  onEdit,
  onCancel,
  onOutcome,
}: {
  appointment: AppointmentRecord;
  canManage: boolean;
  pending: boolean;
  onEdit: (appointment: AppointmentRecord) => void;
  onCancel: (id: string) => void;
  onOutcome: (id: string, outcome: "completed" | "no_show") => void;
}) {
  const isSynced = appointment.origin === "provider_sync";
  const isOpen =
    appointment.status === "hold" || appointment.status === "confirmed";

  return (
    <>
      <SheetHeader className="border-b pr-10">
        <SheetTitle>
          {formatSlotDateTime(appointment.startsAt, appointment.timezone)}
        </SheetTitle>
        <SheetDescription>
          {appointment.resourceName}
          {appointment.resourceSpecialty
            ? ` · ${appointment.resourceSpecialty}`
            : ""}
        </SheetDescription>
        <Badge
          variant="outline"
          className={`mt-1 w-fit gap-1.5 ${STATUS_TONES[appointment.status]}`}
        >
          <span
            className={`size-1.5 rounded-full ${STATUS_DOTS[appointment.status]}`}
            aria-hidden
          />
          {STATUS_LABELS[appointment.status]}
        </Badge>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">

        {isSynced ? (
          <Alert>
            <Link2 className="h-4 w-4" />
            <AlertTitle>From a connected calendar</AlertTitle>
            <AlertDescription>
              This entry blocks the time so nothing is double-booked over it, but
              it is not one of your bookings. Change it in the calendar it came
              from.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <section className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Customer
              </p>
              <p className="text-sm">{appointment.patientName ?? "—"}</p>
              {appointment.patientEmail && (
                <p className="text-sm text-muted-foreground">
                  {appointment.patientEmail}
                </p>
              )}
              {appointment.patientPhone && (
                <p className="text-sm text-muted-foreground">
                  {appointment.patientPhone}
                </p>
              )}
            </section>

            <section className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Source
              </p>
              <p className="flex items-center gap-2 text-sm">
                {appointment.bookedBy === "ai" ? (
                  <Bot className="h-4 w-4" />
                ) : (
                  <User className="h-4 w-4" />
                )}
                {BOOKED_BY_LABELS[appointment.bookedBy]}
              </p>
              <p className="text-sm text-muted-foreground">
                Booked on{" "}
                {formatBookedAt(appointment.createdAt, appointment.timezone)}
              </p>
              {appointment.conversationId && (
                <Link
                  href={`/dashboard/conversations/all?conversation=${appointment.conversationId}`}
                  className="text-sm underline underline-offset-4"
                >
                  Open the conversation
                </Link>
              )}
            </section>

            {appointment.emailNotice ? (
              <EmailNoticeSection notice={appointment.emailNotice} />
            ) : (
              appointment.bookedBy === "ai" && (
                <section className="space-y-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Notification email
                  </p>
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Mail className="h-4 w-4" aria-hidden />
                    No email recorded
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Email tracking started on 23 September. Bookings made before
                    then have no record.
                  </p>
                </section>
              )
            )}
          </>
        )}

        {appointment.notes && (
          <section className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Notes
            </p>
            <p className="whitespace-pre-wrap text-sm">{appointment.notes}</p>
          </section>
        )}

        {appointment.cancellationReason && (
          <p className="text-sm text-muted-foreground">
            Cancelled: {appointment.cancellationReason}
          </p>
        )}
      </div>

      {canManage && isOpen && !isSynced && (
        <SheetFooter className="flex-row flex-wrap border-t">
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onEdit(appointment)}
          >
            <Pencil className="mr-2 h-4 w-4" />
            Edit
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onOutcome(appointment.id, "completed")}
          >
            {pending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Check className="mr-2 h-4 w-4" />
            )}
            Attended
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onOutcome(appointment.id, "no_show")}
          >
            No-show
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={pending}
            onClick={() => onCancel(appointment.id)}
          >
            <CalendarX className="mr-2 h-4 w-4" />
            Cancel
          </Button>
        </SheetFooter>
      )}
    </>
  );
}

function EmptyState({
  view,
  canManage,
}: {
  view: BookingViewKey;
  canManage: boolean;
}) {
  // An empty Needs Attention screen is the healthy state, and should read that
  // way rather than as "nothing here".
  if (view === "attention") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
        <Check className="mx-auto mb-2 h-6 w-6 text-emerald-600" />
        <p className="text-sm font-medium">Nothing needs attention</p>
        <p className="text-sm text-muted-foreground">
          No lapsing holds, and every past appointment has been closed off.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
      <p className="text-sm font-medium">No appointments yet</p>
      <p className="text-sm text-muted-foreground">
        {canManage
          ? "Bookings made by your team or by the AI will appear here."
          : "Bookings for this business will appear here."}
      </p>
    </div>
  );
}

function BookingSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-40" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}
