"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarCheck, CalendarClock, CalendarX, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  BookingByNameChart,
  BookingTrendChart,
  type BookingChartDatum,
} from "@/components/dashboard/reports/booking-activity-charts";
import type {
  BookingActivityReport,
  BookingReportPeriod,
} from "@/lib/reports/booking-activity";

type GroupBy = "actor" | "resource";

type Counts = { booked: number; cancelled: number; rescheduled: number };

const PERIOD_TABS: { key: BookingReportPeriod; label: string }[] = [
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "month", label: "Monthly" },
  { key: "year", label: "Yearly" },
];

const ALL = "__all__";

function emptyCounts(): Counts {
  return { booked: 0, cancelled: 0, rescheduled: 0 };
}

function total(counts: Counts): number {
  return counts.booked + counts.cancelled + counts.rescheduled;
}

/** `YYYY-MM-DD` → a Date at that calendar day, read back in UTC. */
function periodDate(period: string): Date {
  return new Date(`${period}T00:00:00Z`);
}

function formatPeriod(period: string, kind: BookingReportPeriod): string {
  const date = periodDate(period);
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...opts }).format(date);
  switch (kind) {
    case "day":
      return fmt({ weekday: "short", day: "numeric", month: "short", year: "numeric" });
    case "week": {
      const end = new Date(date.getTime() + 6 * 86_400_000);
      const endLabel = new Intl.DateTimeFormat(undefined, {
        timeZone: "UTC",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(end);
      return `${fmt({ day: "numeric", month: "short" })} – ${endLabel}`;
    }
    case "month":
      return fmt({ month: "long", year: "numeric" });
    case "year":
      return fmt({ year: "numeric" });
  }
}

/** Compact label for a chart axis tick. */
function formatPeriodShort(period: string, kind: BookingReportPeriod): string {
  const opts: Intl.DateTimeFormatOptions =
    kind === "month"
      ? { month: "short", year: "2-digit" }
      : kind === "year"
        ? { year: "numeric" }
        : { day: "numeric", month: "short" };
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...opts }).format(
    periodDate(period),
  );
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function Kpi({
  label,
  value,
  icon: Icon,
  hint,
}: {
  label: string;
  value: number;
  icon: typeof CalendarCheck;
  hint: string;
}) {
  return (
    <Card className="gap-1 p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4" aria-hidden />
        {label}
      </div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{hint}</div>
    </Card>
  );
}

function CountCells({ counts, strong }: { counts: Counts; strong?: boolean }) {
  const cls = cn("text-right tabular-nums", strong && "font-semibold");
  return (
    <>
      <TableCell className={cls}>{counts.booked}</TableCell>
      <TableCell className={cls}>{counts.cancelled}</TableCell>
      <TableCell className={cls}>{counts.rescheduled}</TableCell>
      <TableCell className={cn(cls, "text-muted-foreground")}>
        {total(counts)}
      </TableCell>
    </>
  );
}

function CountHeads() {
  return (
    <>
      <TableHead className="text-right">Bookings</TableHead>
      <TableHead className="text-right">Cancellations</TableHead>
      <TableHead className="text-right">Reschedules</TableHead>
      <TableHead className="text-right">Total</TableHead>
    </>
  );
}

export function BookingActivity({
  report,
  periodHint,
}: {
  report: BookingActivityReport;
  /** The date picker's window, e.g. "Last 30 days". */
  periodHint: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [groupBy, setGroupBy] = useState<GroupBy>("actor");
  const [nameFilter, setNameFilter] = useState<string>(ALL);

  const nameOf = (key: string): string =>
    groupBy === "actor"
      ? (report.actors[key]?.name ?? "Unknown")
      : (report.resources[key]?.name ?? "Removed resource");

  // Every name that did something in the window, for the filter.
  const names = useMemo(() => {
    const keys = new Set(
      report.rows.map((row) => (groupBy === "actor" ? row.actorKey : row.resourceId)),
    );
    return [...keys]
      .map((key) => ({
        key,
        name:
          groupBy === "actor"
            ? (report.actors[key]?.name ?? "Unknown")
            : (report.resources[key]?.name ?? "Removed resource"),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [report, groupBy]);

  const visibleRows = useMemo(
    () =>
      nameFilter === ALL
        ? report.rows
        : report.rows.filter(
            (row) => (groupBy === "actor" ? row.actorKey : row.resourceId) === nameFilter,
          ),
    [report.rows, groupBy, nameFilter],
  );

  const { totals, byName, byPeriod } = useMemo(() => {
    const totals = emptyCounts();
    const byName = new Map<string, Counts>();
    const byPeriod = new Map<string, Map<string, Counts>>();
    for (const row of visibleRows) {
      const key = groupBy === "actor" ? row.actorKey : row.resourceId;
      totals[row.eventType] += row.count;

      const named = byName.get(key) ?? emptyCounts();
      named[row.eventType] += row.count;
      byName.set(key, named);

      const period = byPeriod.get(row.period) ?? new Map<string, Counts>();
      const cell = period.get(key) ?? emptyCounts();
      cell[row.eventType] += row.count;
      period.set(key, cell);
      byPeriod.set(row.period, period);
    }
    return { totals, byName, byPeriod };
  }, [visibleRows, groupBy]);

  const nameRows = [...byName.entries()]
    .map(([key, counts]) => ({ key, name: nameOf(key), counts }))
    .sort((a, b) => total(b.counts) - total(a.counts) || a.name.localeCompare(b.name));

  // Newest period first; periods with no activity are skipped.
  const periodGroups = [...report.periods]
    .reverse()
    .filter((period) => byPeriod.has(period))
    .map((period) => {
      const entries = [...byPeriod.get(period)!.entries()]
        .map(([key, counts]) => ({ key, name: nameOf(key), counts }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const sum = emptyCounts();
      for (const entry of entries) {
        sum.booked += entry.counts.booked;
        sum.cancelled += entry.counts.cancelled;
        sum.rescheduled += entry.counts.rescheduled;
      }
      return { period, entries, sum };
    });

  // Every period in the window, oldest first — empty ones stay as gaps.
  const trendData: BookingChartDatum[] = report.periods.map((period) => {
    const sum = emptyCounts();
    for (const counts of byPeriod.get(period)?.values() ?? []) {
      sum.booked += counts.booked;
      sum.cancelled += counts.cancelled;
      sum.rescheduled += counts.rescheduled;
    }
    return {
      key: period,
      label: formatPeriodShort(period, report.period),
      fullLabel: formatPeriod(period, report.period),
      ...sum,
    };
  });

  const nameChartData: BookingChartDatum[] = nameRows.map((row) => ({
    key: row.key,
    label: row.name,
    fullLabel: row.name,
    ...row.counts,
  }));

  const nameHeading = groupBy === "actor" ? "Team member" : "Resource";
  const periodNoun = PERIOD_TABS.find((tab) => tab.key === report.period)!.label;

  function changePeriod(next: string) {
    startTransition(() => {
      // Keep the date range; only the grouping changes.
      const params = new URLSearchParams(searchParams.toString());
      params.set("period", next);
      router.push(`${pathname}?${params.toString()}`);
    });
  }

  function changeGroupBy(next: string) {
    setGroupBy(next as GroupBy);
    setNameFilter(ALL);
  }

  function exportCsv() {
    const header = [
      "Period start",
      "Period",
      nameHeading,
      "Bookings",
      "Cancellations",
      "Reschedules",
      "Total",
    ];
    const lines = [header.join(",")];
    for (const group of periodGroups) {
      for (const entry of group.entries) {
        lines.push(
          [
            group.period,
            csvEscape(formatPeriod(group.period, report.period)),
            csvEscape(entry.name),
            entry.counts.booked,
            entry.counts.cancelled,
            entry.counts.rescheduled,
            total(entry.counts),
          ].join(","),
        );
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `booking-activity-${report.period}-${groupBy}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={cn("flex flex-col gap-6", isPending && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={report.period} onValueChange={changePeriod}>
          <TabsList>
            {PERIOD_TABS.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Select value={groupBy} onValueChange={changeGroupBy}>
          <SelectTrigger className="w-[180px]" aria-label="Group by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="actor">By team member</SelectItem>
            <SelectItem value="resource">By resource</SelectItem>
          </SelectContent>
        </Select>

        <Select value={nameFilter} onValueChange={setNameFilter}>
          <SelectTrigger className="w-[220px]" aria-label={`Filter by ${nameHeading.toLowerCase()}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>
              {groupBy === "actor" ? "All team members" : "All resources"}
            </SelectItem>
            {names.map((entry) => (
              <SelectItem key={entry.key} value={entry.key}>
                {entry.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={exportCsv}
          disabled={periodGroups.length === 0}
        >
          <Download className="size-4" aria-hidden />
          Export CSV
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Bookings" value={totals.booked} icon={CalendarCheck} hint={periodHint} />
        <Kpi label="Cancellations" value={totals.cancelled} icon={CalendarX} hint={periodHint} />
        <Kpi label="Reschedules" value={totals.rescheduled} icon={CalendarClock} hint={periodHint} />
      </div>

      <Card className="gap-3 p-5">
        <div>
          <div className="text-sm font-medium">By {nameHeading.toLowerCase()}</div>
          <p className="text-xs text-muted-foreground">
            {periodHint}.{" "}
            {groupBy === "actor"
              ? "Who made, cancelled or moved each booking."
              : "Whose calendar each booking was on."}
          </p>
        </div>
        {nameRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No bookings, cancellations or reschedules in this period.
          </p>
        ) : (
          <>
            <BookingByNameChart data={nameChartData} />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{nameHeading}</TableHead>
                  <CountHeads />
                </TableRow>
              </TableHeader>
              <TableBody>
                {nameRows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <CountCells counts={row.counts} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </Card>

      {periodGroups.length > 0 ? (
        <Card className="gap-3 p-5">
          <div>
            <div className="text-sm font-medium">Activity over time</div>
            <p className="text-xs text-muted-foreground">
              {periodHint}, by {report.period}. Bookings, cancellations and
              reschedules stacked per {report.period}
              {nameFilter === ALL ? "" : ` for ${nameOf(nameFilter)}`}.
            </p>
          </div>
          <BookingTrendChart data={trendData} />
        </Card>
      ) : null}

      <Card className="gap-3 p-5">
        <div>
          <div className="text-sm font-medium">{periodNoun} breakdown</div>
          <p className="text-xs text-muted-foreground">
            {periodHint}, newest first. Periods with no activity are hidden.
            Counted in {report.timezone}; weeks start on Sunday. Only activity
            inside the selected dates is counted, so the first and last
            periods may be partial.
          </p>
        </div>
        {periodGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No bookings, cancellations or reschedules in this period.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead>{nameHeading}</TableHead>
                <CountHeads />
              </TableRow>
            </TableHeader>
            <TableBody>
              {periodGroups.map((group) => (
                <PeriodGroup
                  key={group.period}
                  label={formatPeriod(group.period, report.period)}
                  entries={group.entries}
                  sum={group.sum}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function PeriodGroup({
  label,
  entries,
  sum,
}: {
  label: string;
  entries: { key: string; name: string; counts: Counts }[];
  sum: Counts;
}) {
  return (
    <>
      {entries.map((entry, index) => (
        <TableRow
          key={entry.key}
          className={cn(index === 0 && "border-t-2 border-t-border")}
        >
          <TableCell className="whitespace-nowrap align-top font-medium">
            {index === 0 ? label : null}
          </TableCell>
          <TableCell>{entry.name}</TableCell>
          <CountCells counts={entry.counts} />
        </TableRow>
      ))}
      {entries.length > 1 ? (
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableCell />
          <TableCell className="text-muted-foreground">Total</TableCell>
          <CountCells counts={sum} strong />
        </TableRow>
      ) : null}
    </>
  );
}
