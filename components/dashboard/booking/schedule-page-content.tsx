"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ShieldOff } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import { fetchBookingPageData } from "@/lib/booking/actions";
import type {
  AppointmentRecord,
  BookingPageData,
  BookingPageError,
} from "@/lib/booking/types";

import {
  dayKey,
  formatSlotTime,
  STATUS_LABELS,
  STATUS_DOTS,
  STATUS_TONES,
} from "./booking-format";

function isError(
  data: BookingPageData | BookingPageError,
): data is BookingPageError {
  return "message" in data;
}

/**
 * A per-person day view — deliberately read-only and deliberately simple.
 *
 * This is not a calendar application. The clinic already has one; this exists so
 * somebody answering the phone can see the same picture the AI sees, without
 * switching tabs. Anything that needs editing is edited from the Booking list.
 */
export function SchedulePageContent() {
  const { selectedTeamId } = useSelectedTeam();
  const [data, setData] = useState<BookingPageData | BookingPageError | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [dayOffset, setDayOffset] = useState(0);

  const load = useCallback(async () => {
    if (!selectedTeamId) return;
    setLoading(true);
    // "all" carries enough history and future to render any nearby day without
    // a query per arrow press.
    setData(await fetchBookingPageData(selectedTeamId, "all"));
    setLoading(false);
  }, [selectedTeamId]);

  useEffect(() => {
    void load();
  }, [load]);

  const page = data && !isError(data) ? data : null;

  const timeZone =
    page?.resources.find((resource) => resource.calendar)?.calendar?.timezone ??
    "UTC";

  const targetDayKey = useMemo(() => {
    const target = new Date(Date.now() + dayOffset * 24 * 60 * 60_000);
    return dayKey(target.toISOString(), timeZone);
  }, [dayOffset, timeZone]);

  const byResource = useMemo(() => {
    if (!page) return [];

    const onThisDay = page.appointments.filter(
      (appointment) =>
        dayKey(appointment.startsAt, appointment.timezone) === targetDayKey,
    );

    return page.resources
      .filter((resource) => resource.calendar)
      .map((resource) => ({
        resource,
        items: onThisDay
          .filter((appointment) => appointment.resourceId === resource.id)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      }));
  }, [page, targetDayKey]);

  if (data && isError(data)) {
    return (
      <Alert variant="destructive">
        <ShieldOff className="h-4 w-4" />
        <AlertTitle>Schedule unavailable</AlertTitle>
        <AlertDescription>{data.message}</AlertDescription>
      </Alert>
    );
  }

  if (loading || !page) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const heading = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(Date.now() + dayOffset * 24 * 60 * 60_000));

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Schedule</h1>
          <p className="text-sm text-muted-foreground">
            {heading} · times shown in {timeZone}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="outline"
            onClick={() => setDayOffset(dayOffset - 1)}
            aria-label="Previous day"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" onClick={() => setDayOffset(0)}>
            Today
          </Button>
          <Button
            size="icon"
            variant="outline"
            onClick={() => setDayOffset(dayOffset + 1)}
            aria-label="Next day"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {byResource.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          Nobody has a schedule set up yet. Add one in Settings → Appointments.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {byResource.map(({ resource, items }) => (
            <Card key={resource.id} className="p-4">
              <div className="mb-3">
                <p className="text-sm font-semibold">{resource.displayName}</p>
                {resource.specialty && (
                  <p className="text-xs text-muted-foreground">
                    {resource.specialty}
                  </p>
                )}
              </div>

              {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing booked.</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((appointment) => (
                    <ScheduleEntry
                      key={appointment.id}
                      appointment={appointment}
                    />
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ScheduleEntry({ appointment }: { appointment: AppointmentRecord }) {
  // A synced entry is somebody's real commitment but not our booking, so it
  // shows as busy time with no patient details attached.
  const isSynced = appointment.origin === "provider_sync";

  return (
    <li className="flex items-center gap-2 rounded-md border px-2 py-1.5">
      <span className="w-14 shrink-0 text-xs font-semibold tabular-nums">
        {formatSlotTime(appointment.startsAt, appointment.timezone)}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">
        {isSynced ? "Busy" : (appointment.patientName ?? "No name given")}
      </span>
      <Badge
        variant="outline"
        className={`shrink-0 gap-1.5 text-xs ${STATUS_TONES[appointment.status]}`}
      >
        <span
          className={`size-1.5 rounded-full ${STATUS_DOTS[appointment.status]}`}
          aria-hidden
        />
        {STATUS_LABELS[appointment.status]}
      </Badge>
    </li>
  );
}
