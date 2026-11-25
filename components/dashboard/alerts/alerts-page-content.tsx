"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  AlertTriangle,
  UserRound,
  Frown,
  Clock,
  Star,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  Check,
  CheckCheck,
  MessageSquare,
  ChevronRight,
  ChevronsLeft,
  ExternalLink,
  Reply,
  Search,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { LocalDateTime } from "@/components/ui/local-date-time";
import type { AlertRow } from "@/lib/db/schema";
import {
  markAlertReadAction,
  markAllAlertsReadAction,
} from "@/lib/alerts/actions";
import {
  ALERT_CATEGORY_LABELS,
  ALERT_CATEGORY_ORDER,
  categoryForAlertType,
  targetForAlert,
  type AlertCategory,
} from "@/lib/alerts/categories";
import type { AlertCategoryCounts } from "@/lib/alerts/queries";

const SEARCH_DEBOUNCE_MS = 400;

type Props = {
  alerts: AlertRow[];
  onlyUnread: boolean;
  activeCategory: AlertCategory | null;
  search: string;
  /** Cursor of the currently displayed page (null on the newest page). */
  cursor: string | null;
  /** Cursor for the next (older) page, null when there is none. */
  nextCursor: string | null;
  unreadCount: number;
  categoryCounts: AlertCategoryCounts;
};

function iconFor(type: AlertRow["type"]) {
  switch (type) {
    case "TICKET_RAISED":
      return AlertTriangle;
    case "HUMAN_REQUESTED":
      return UserRound;
    case "ANGRY_CUSTOMER":
      return Frown;
    case "SLA_BREACH":
      return Clock;
    case "NEW_REVIEW":
      return Star;
    case "BOOKING_CONFIRMED":
      return CalendarCheck;
    case "BOOKING_RESCHEDULED":
      return CalendarClock;
    case "BOOKING_CANCELLED":
      return CalendarX;
    default:
      return Bell;
  }
}

function severityVariant(
  s: string,
): "default" | "secondary" | "destructive" | "outline" {
  if (s === "CRITICAL") return "destructive";
  if (s === "WARNING") return "secondary";
  return "outline";
}

export function AlertsPageContent({
  alerts,
  onlyUnread,
  activeCategory,
  search: initialSearch,
  cursor,
  nextCursor,
  unreadCount,
  categoryCounts,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(initialSearch);

  // Keep the search box in sync when the URL changes from elsewhere
  // (back/forward navigation).
  useEffect(() => {
    setSearch(initialSearch);
  }, [initialSearch]);

  function navigate(href: string) {
    startTransition(() => {
      router.push(href);
    });
  }

  function markRead(id: string) {
    startTransition(async () => {
      const result = await markAlertReadAction(id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      router.refresh();
    });
  }
  function markAll() {
    startTransition(async () => {
      const result = await markAllAlertsReadAction();
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      router.refresh();
    });
  }

  function buildHref(next: {
    category?: AlertCategory | null;
    unread?: boolean;
    search?: string;
    cursor?: string | null;
  }): string {
    const category =
      next.category === undefined ? activeCategory : next.category;
    const unread = next.unread === undefined ? onlyUnread : next.unread;
    const query = next.search === undefined ? initialSearch : next.search;
    const params = new URLSearchParams();
    if (unread) params.set("filter", "unread");
    if (category) params.set("category", category);
    if (query) params.set("q", query);
    // The cursor is never carried over implicitly: changing any filter or the
    // search restarts pagination from the newest page.
    if (next.cursor) params.set("cursor", next.cursor);
    const qs = params.toString();
    return qs ? `/dashboard/alerts?${qs}` : "/dashboard/alerts";
  }

  // Debounce the search box before it triggers a server round-trip.
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === initialSearch) return;
    const timer = setTimeout(() => {
      navigate(buildHref({ search: trimmed }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">Alerts</h1>
            {unreadCount > 0 ? (
              <Badge variant="destructive">{unreadCount} new</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            Things that need a human right now — escalations, human requests,
            and unhappy customers.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={markAll}
          disabled={isPending || unreadCount === 0}
        >
          <CheckCheck className="size-4" /> Mark all read
        </Button>
      </div>

      <div className="relative sm:max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search alerts…"
          className="pl-9"
          maxLength={200}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={!activeCategory && !onlyUnread ? "default" : "outline"}
          onClick={() => navigate(buildHref({ category: null, unread: false }))}
        >
          All
        </Button>
        <Button
          size="sm"
          variant={onlyUnread ? "default" : "outline"}
          onClick={() => navigate(buildHref({ unread: !onlyUnread }))}
        >
          Unread
          {unreadCount > 0 ? (
            <span className="ml-1 text-xs opacity-80">({unreadCount})</span>
          ) : null}
        </Button>

        <span className="mx-1 hidden w-px self-stretch bg-border sm:block" />

        {ALERT_CATEGORY_ORDER.map((category) => {
          const isActive = activeCategory === category;
          const count = categoryCounts[category];
          return (
            <Button
              key={category}
              size="sm"
              variant={isActive ? "default" : "outline"}
              onClick={() =>
                navigate(buildHref({ category: isActive ? null : category }))
              }
            >
              {ALERT_CATEGORY_LABELS[category]}
              <span className="ml-1 text-xs opacity-80">({count})</span>
            </Button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2">
        {alerts.length === 0 ? (
          <div className="rounded-[16px] border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            <Bell className="mx-auto mb-2 size-6 opacity-50" />
            {initialSearch || cursor
              ? "No alerts match your filters."
              : "You're all caught up."}
          </div>
        ) : (
          alerts.map((a) => {
            const Icon = iconFor(a.type);
            const target = targetForAlert(a);
            return (
              <div
                key={a.id}
                className={`flex items-start gap-3 rounded-[14px] border border-border p-4 ${
                  a.isRead ? "bg-card" : "bg-accent/40"
                }`}
              >
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.title}</span>
                    <Badge variant={severityVariant(a.severity)}>
                      {a.severity}
                    </Badge>
                    <Badge variant="outline">
                      {ALERT_CATEGORY_LABELS[categoryForAlertType(a.type)]}
                    </Badge>
                    {!a.isRead ? (
                      <span className="size-2 rounded-full bg-primary" />
                    ) : null}
                  </div>
                  {a.body ? (
                    <p className="mt-1 text-sm text-muted-foreground">{a.body}</p>
                  ) : null}
                  <LocalDateTime
                    value={a.createdAt}
                    options={{ dateStyle: "short", timeStyle: "medium" }}
                    className="mt-1 block text-xs text-muted-foreground"
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(target.viewHref)}
                    >
                      <ExternalLink className="size-4" /> View
                    </Button>
                    {target.conversationHref ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(target.conversationHref!)}
                      >
                        <MessageSquare className="size-4" /> View conversation
                      </Button>
                    ) : null}
                    {target.replyHref ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(target.replyHref!)}
                      >
                        <Reply className="size-4" /> Reply
                      </Button>
                    ) : null}
                    {!a.isRead ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => markRead(a.id)}
                        disabled={isPending}
                      >
                        <Check className="size-4" /> Mark read
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {cursor || nextCursor ? (
        <div className="flex items-center justify-between">
          <Button
            size="sm"
            variant="outline"
            disabled={isPending || !cursor}
            onClick={() => navigate(buildHref({ cursor: null }))}
          >
            <ChevronsLeft className="size-4" /> Newest
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isPending || !nextCursor}
            onClick={() => navigate(buildHref({ cursor: nextCursor }))}
          >
            Older <ChevronRight className="size-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
