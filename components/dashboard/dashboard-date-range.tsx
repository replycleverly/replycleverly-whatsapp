"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

import {
  DASHBOARD_RANGE_DEFAULT,
  formatDashboardDay,
  formatDashboardDayLabel,
  parseDashboardDay,
  type DashboardRangeKey,
  type DashboardRangeValue,
} from "@/lib/dashboard/date-range";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// Same limit the server applies in resolveDashboardRange.
const FUTURE_DAY_REASON = "Reports only cover days up to today.";

const RANGE_OPTIONS: { key: DashboardRangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "month", label: "This month" },
];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function sameDay(a: Date | null, b: Date | null): boolean {
  return (
    !!a &&
    !!b &&
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function DashboardDateRange({
  value,
  from,
  to,
  defaultRange = DASHBOARD_RANGE_DEFAULT,
}: {
  value: DashboardRangeValue;
  from?: string;
  to?: string;
  /** Preset used when ?range is absent; must match the server's fallback. */
  defaultRange?: DashboardRangeKey;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [start, setStart] = useState<Date | null>(null);
  const [end, setEnd] = useState<Date | null>(null);
  const [view, setView] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [isPending, startTransition] = useTransition();
  const containerRef = useRef<HTMLDivElement>(null);

  const appliedFrom = parseDashboardDay(from);
  const appliedTo = parseDashboardDay(to);
  const isCustom = value === "custom" && !!appliedFrom && !!appliedTo;

  const currentLabel = isCustom
    ? `${formatDashboardDayLabel(appliedFrom)} – ${formatDashboardDayLabel(appliedTo)}`
    : (
        RANGE_OPTIONS.find((o) => o.key === value) ??
        RANGE_OPTIONS.find((o) => o.key === defaultRange) ??
        RANGE_OPTIONS[0]
      ).label;

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function openPanel() {
    setOpen((o) => {
      const next = !o;
      if (next) {
        // Seed the calendar draft from the applied custom range, if any.
        setShowCalendar(isCustom);
        setStart(appliedFrom);
        setEnd(appliedTo);
        const seed = appliedFrom ?? new Date();
        setView(new Date(seed.getFullYear(), seed.getMonth(), 1));
      }
      return next;
    });
  }

  function pushRange(params: URLSearchParams) {
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `?${qs}` : "?");
    });
  }

  function selectPreset(key: DashboardRangeKey) {
    setOpen(false);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("from");
    params.delete("to");
    if (key === defaultRange) {
      params.delete("range");
    } else {
      params.set("range", key);
    }
    pushRange(params);
  }

  function applyCustom() {
    if (!start || !end) return;
    const [a, b] = start <= end ? [start, end] : [end, start];
    setOpen(false);
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", "custom");
    params.set("from", formatDashboardDay(a));
    params.set("to", formatDashboardDay(b));
    pushRange(params);
  }

  function pickDay(d: Date) {
    if (d > startOfToday()) return;
    // First click (or restart) sets start; second click sets end.
    if (!start || (start && end)) {
      setStart(d);
      setEnd(null);
    } else if (d < start) {
      setEnd(start);
      setStart(d);
    } else {
      setEnd(d);
    }
  }

  const selectionLabel =
    start && end
      ? `${formatDashboardDayLabel(start)} – ${formatDashboardDayLabel(end)}`
      : start
        ? `${formatDashboardDayLabel(start)} – …`
        : "Select a start and end date";

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={openPanel}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "10px",
          padding: "8px 14px",
          height: "38px",
          background: "var(--bg-elevated)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          fontSize: "13px",
          color: "var(--text-primary)",
          cursor: "pointer",
          opacity: isPending ? 0.7 : 1,
        }}
      >
        <Calendar size={15} style={{ color: "var(--text-muted)" }} />
        <span style={{ fontWeight: 600 }}>{currentLabel}</span>
        <ChevronDown size={14} style={{ color: "var(--text-muted)" }} />
      </button>
      {open ? (
        <div
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            right: 0,
            minWidth: showCalendar ? "280px" : "180px",
            background: "var(--bg-elevated)",
            border: "1px solid var(--border)",
            borderRadius: "10px",
            boxShadow: "0 8px 24px rgba(15,23,42,0.12)",
            padding: "6px",
            zIndex: 20,
          }}
        >
          {RANGE_OPTIONS.map((o) => {
            const active = o.key === value;
            return (
              <button
                key={o.key}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => selectPreset(o.key)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  padding: "8px 10px",
                  background: active ? "var(--bg-hover)" : "transparent",
                  border: "none",
                  borderRadius: "8px",
                  fontSize: "13px",
                  fontWeight: active ? 600 : 500,
                  color: "var(--text-primary)",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                {o.label}
                {active ? (
                  <Check size={14} style={{ color: "var(--accent)" }} />
                ) : null}
              </button>
            );
          })}
          <button
            type="button"
            role="option"
            aria-selected={value === "custom"}
            onClick={() => setShowCalendar((s) => !s)}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              padding: "8px 10px",
              background:
                value === "custom" ? "var(--bg-hover)" : "transparent",
              border: "none",
              borderRadius: "8px",
              fontSize: "13px",
              fontWeight: value === "custom" ? 600 : 500,
              color: "var(--text-primary)",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            Custom range
            {value === "custom" ? (
              <Check size={14} style={{ color: "var(--accent)" }} />
            ) : (
              <ChevronDown
                size={14}
                style={{
                  color: "var(--text-muted)",
                  transform: showCalendar ? "rotate(180deg)" : undefined,
                }}
              />
            )}
          </button>
          {showCalendar ? (
            <div
              style={{
                borderTop: "1px solid var(--border)",
                marginTop: "6px",
                paddingTop: "8px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 4px 6px",
                }}
              >
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() =>
                    setView(
                      (v) => new Date(v.getFullYear(), v.getMonth() - 1, 1),
                    )
                  }
                  style={{
                    background: "transparent",
                    border: "none",
                    borderRadius: "6px",
                    padding: "4px",
                    cursor: "pointer",
                    color: "var(--text-muted)",
                    display: "inline-flex",
                  }}
                >
                  <ChevronLeft size={15} />
                </button>
                <span
                  style={{
                    fontSize: "12.5px",
                    fontWeight: 600,
                    color: "var(--text-primary)",
                  }}
                >
                  {MONTHS[view.getMonth()]} {view.getFullYear()}
                </span>
                <NextMonthButton
                  view={view}
                  onNext={() =>
                    setView(
                      (v) => new Date(v.getFullYear(), v.getMonth() + 1, 1),
                    )
                  }
                />
              </div>
              <MonthGrid
                month={view}
                start={start}
                end={end}
                onPick={pickDay}
              />
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  borderTop: "1px solid var(--border)",
                  marginTop: "8px",
                  padding: "8px 4px 2px",
                }}
              >
                <span
                  style={{ fontSize: "11.5px", color: "var(--text-muted)" }}
                >
                  {selectionLabel}
                </span>
                <button
                  type="button"
                  disabled={!start || !end}
                  onClick={applyCustom}
                  style={{
                    background: "var(--accent)",
                    color: "#fff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "6px 14px",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    cursor: start && end ? "pointer" : "default",
                    opacity: start && end ? 1 : 0.5,
                  }}
                >
                  Apply
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function NextMonthButton({ view, onNext }: { view: Date; onNext: () => void }) {
  const today = startOfToday();
  // Nothing after the current month is selectable, so don't page into it.
  const atLatest =
    view.getFullYear() > today.getFullYear() ||
    (view.getFullYear() === today.getFullYear() &&
      view.getMonth() >= today.getMonth());
  const button = (
    <button
      type="button"
      aria-label="Next month"
      disabled={atLatest}
      onClick={onNext}
      style={{
        background: "transparent",
        border: "none",
        borderRadius: "6px",
        padding: "4px",
        cursor: atLatest ? "default" : "pointer",
        color: "var(--text-muted)",
        opacity: atLatest ? 0.35 : 1,
        display: "inline-flex",
      }}
    >
      <ChevronRight size={15} />
    </button>
  );
  if (!atLatest) return button;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        {/* A disabled button emits no pointer events; hover the wrapper. */}
        <TooltipTrigger asChild>
          <span className="inline-flex" tabIndex={0}>
            {button}
          </span>
        </TooltipTrigger>
        <TooltipContent>{FUTURE_DAY_REASON}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function MonthGrid({
  month,
  start,
  end,
  onPick,
}: {
  month: Date;
  start: Date | null;
  end: Date | null;
  onPick: (d: Date) => void;
}) {
  const year = month.getFullYear();
  const m = month.getMonth();
  const firstDow = new Date(year, m, 1).getDay();
  const daysInMonth = new Date(year, m + 1, 0).getDate();
  const cells: (Date | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, m, d));
  const today = startOfToday();

  return (
    <TooltipProvider delayDuration={300}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(7, 1fr)",
          gap: "2px",
          padding: "0 4px",
        }}
      >
        {DOW.map((d) => (
          <div
            key={d}
            style={{
              textAlign: "center",
              padding: "3px 0",
              fontSize: "10px",
              fontWeight: 600,
              color: "var(--text-muted)",
            }}
          >
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const isEdge = sameDay(d, start) || sameDay(d, end);
          const inRange = !!start && !!end && d > start && d < end;
          const isFuture = d > today;
          const dayButton = (
            <button
              key={d.getTime()}
              type="button"
              disabled={isFuture}
              onClick={() => onPick(d)}
              style={{
                width: "100%",
                height: "30px",
                borderRadius: "7px",
                border: "none",
                fontSize: "12px",
                cursor: isFuture ? "default" : "pointer",
                opacity: isFuture ? 0.35 : 1,
                background: isEdge
                  ? "var(--accent)"
                  : inRange
                    ? "var(--bg-hover)"
                    : "transparent",
                color: isEdge ? "#fff" : "var(--text-primary)",
                fontWeight: isEdge ? 600 : 500,
              }}
            >
              {d.getDate()}
            </button>
          );
          if (!isFuture) return dayButton;
          return (
            <Tooltip key={d.getTime()}>
              {/* A disabled button emits no pointer events; hover the wrapper. */}
              <TooltipTrigger asChild>
                <span style={{ display: "flex" }}>{dayButton}</span>
              </TooltipTrigger>
              <TooltipContent>{FUTURE_DAY_REASON}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
