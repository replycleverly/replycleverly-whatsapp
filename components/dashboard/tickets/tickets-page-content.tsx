"use client";

import { toast } from "sonner";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { TicketTimelineEvent } from "@/lib/tickets/queries";
import {
  TICKETS_PLATFORM_DISABLED_REASON,
  TICKETS_TEAM_DISABLED_REASON,
} from "@/lib/tickets/eligibility-copy";
import {
  formatSlaMinutes,
  type SlaLeg,
  type SlaLegStatus,
} from "@/lib/customer-service/sla";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CreateTicketSheet } from "@/components/dashboard/tickets/create-ticket-sheet";
import {
  updateTicketAction,
  deleteTicketAction,
  closeTicketAction,
  setTicketsEnabledAction,
  getTicketDetailAction,
  getCloseFormDataAction,
  type CloseFormData,
} from "@/lib/tickets/actions";
import type {
  TicketDetail,
  TicketListItem,
  TicketListDateFilter,
  TicketListPriorityFilter,
  TicketListStatusFilter,
  TicketStats,
} from "@/lib/tickets/queries";

type TicketFilters = {
  search: string;
  status: TicketListStatusFilter;
  priority: TicketListPriorityFilter;
  dateFilter: TicketListDateFilter;
};

type Props = {
  tickets: TicketListItem[];
  stats: TicketStats;
  totalCount: number;
  page: number;
  pageSize: number;
  initialFilters: TicketFilters;
  /** Holds conversations.view — gates the drawer's link to the ticket's chat. */
  canViewConversations: boolean;
  /** Ticket to open in the drawer on load (`?ticket=` deep link). */
  openTicketId?: string | null;
  /** Holds tickets.manage — gates the creation switch and "New ticket". */
  canManage: boolean;
  /** This business's own switch (`teams.is_tickets_enabled`). */
  isTicketsEnabled: boolean;
  /** The platform switch (`tickets.enabled`). False = the toggle can't help. */
  platformTicketsEnabled: boolean;
};

type StatusKey = "OPEN" | "PENDING" | "RESOLVED" | "CLOSED";
type PriorityKey = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

/** Sentinel for the "Don't send an email" (empty) option — Radix forbids "". */
const NO_EMAIL_TEMPLATE = "__none__";

const STATUS_TABS: { key: TicketListStatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "pending", label: "Pending" },
  { key: "closed", label: "Closed" },
];

const PRIORITY_CLASS: Record<PriorityKey, string> = {
  URGENT: "border border-[rgba(239,68,68,0.3)] bg-[rgba(239,68,68,0.12)] text-[#EF4444]",
  HIGH: "border border-[rgba(249,115,22,0.3)] bg-[rgba(249,115,22,0.12)] text-[#F97316]",
  MEDIUM: "border border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.12)] text-[#EAB308]",
  LOW: "border border-[rgba(59,130,246,0.3)] bg-[rgba(59,130,246,0.12)] text-[#60A5FA]",
};

const STATUS_CLASS: Record<StatusKey, string> = {
  OPEN: "border border-[rgba(249,115,22,0.3)] bg-[rgba(249,115,22,0.12)] text-[#F97316]",
  PENDING: "border border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.12)] text-[#EAB308]",
  RESOLVED: "border border-[rgba(34,197,94,0.3)] bg-[rgba(34,197,94,0.12)] text-[#22C55E]",
  CLOSED: "border border-[rgba(34,197,94,0.3)] bg-[rgba(34,197,94,0.12)] text-[#22C55E]",
};

const STATUS_LABEL: Record<StatusKey, string> = {
  OPEN: "Open",
  PENDING: "Pending",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

const CHANNEL_ICON: Record<string, string> = {
  whatsapp: "ti-brand-whatsapp",
  instagram: "ti-brand-instagram",
  facebook: "ti-brand-facebook",
  email: "ti-mail",
  sms: "ti-message",
  voice: "ti-phone",
  web: "ti-message-chatbot",
};

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function PriorityBadge({ priority }: { priority: string }) {
  const key = priority.toUpperCase() as PriorityKey;
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_CLASS[key] ?? "border border-[rgba(59,130,246,0.3)] bg-[rgba(59,130,246,0.12)] text-[#60A5FA]"}`}>
      {titleCase(priority)}
    </span>
  );
}

const SLA_STATUS_META: Record<
  SlaLegStatus,
  { label: string; cls: string }
> = {
  met: {
    label: "Met",
    cls: "border border-[rgba(34,197,94,0.3)] bg-[rgba(34,197,94,0.12)] text-[#22C55E]",
  },
  breached: {
    label: "Breached",
    cls: "border border-[rgba(239,68,68,0.3)] bg-[rgba(239,68,68,0.12)] text-[#EF4444]",
  },
  pending: {
    label: "On track",
    cls: "border border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.12)] text-[#EAB308]",
  },
  none: {
    label: "No target",
    cls: "border border-border bg-surface-input text-content-muted",
  },
};

function formatSlaTime(value: Date | string | null): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

/** One row of the SLA card: label, status pill, and due/met detail line. */
function SlaLegRow({
  title,
  metLabel,
  leg,
  createdAt,
}: {
  title: string;
  metLabel: string;
  leg: SlaLeg;
  createdAt: Date | string;
}) {
  const meta = SLA_STATUS_META[leg.status];
  const targetLabel =
    leg.dueAt != null
      ? formatSlaMinutes(
          Math.round(
            (new Date(leg.dueAt).getTime() - new Date(createdAt).getTime()) /
              60_000,
          ),
        )
      : null;
  const detail =
    leg.status === "none"
      ? "No SLA target set for this priority"
      : leg.metAt
        ? `${metLabel} ${formatSlaTime(leg.metAt)}`
        : `Due ${formatSlaTime(leg.dueAt)}`;
  return (
    <div className="mb-2 flex items-start justify-between gap-2.5 last:mb-0">
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold text-content-primary">
          {title}
          {targetLabel ? (
            <span className="ml-1.5 text-[12px] font-normal text-content-muted">
              · Target {targetLabel}
            </span>
          ) : null}
        </div>
        <div className="text-[12px] text-content-muted">{detail}</div>
      </div>
      <span
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.cls}`}
      >
        {meta.label}
      </span>
    </div>
  );
}

const TIMELINE_DOT_CLASS: Record<string, string> = {
  c: "bg-[var(--accent)]",
  s: "bg-[#3B82F6]",
  cl: "bg-[#22C55E]",
  n: "bg-border",
};

function TimelineList({ events }: { events: TicketTimelineEvent[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {events.map((tl, i) => (
        <div className="flex items-start gap-2.5" key={`${tl.event}-${i}`}>
          <div className={`mt-1 size-2 shrink-0 rounded-full ${TIMELINE_DOT_CLASS[tl.dot] ?? "bg-border"}`} />
          <div>
            <div className="text-[13.5px] text-content-body">{tl.event}</div>
            <div className="mt-px text-xs text-content-muted">{tl.time}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const key = status.toUpperCase() as StatusKey;
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLASS[key] ?? ""}`}>
      {STATUS_LABEL[key] ?? status}
    </span>
  );
}

function initialsFor(name: string | null, email: string | null): string {
  const source = (name ?? email ?? "?").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "?";
}

function complaintPreview(item: TicketListItem): string {
  return item.ticket.description ?? item.ticket.subject;
}

function formatCreated(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const datePart = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${datePart} · ${timePart}`;
}

/**
 * Build a gradient SVG data-URI tile (matching the mockup's tkAttImg) so each
 * attachment shows a colored thumbnail with an image glyph and the file-type
 * badge. The badge text is the uppercased file extension (PNG/JPG/…).
 */
const ATT_PALETTES: [string, string][] = [
  ["#4F46E5", "#7C3AED"],
  ["#0EA5E9", "#0D9488"],
  ["#F97316", "#DC2626"],
  ["#8B5CF6", "#DB2777"],
  ["#0891B2", "#2563EB"],
];

function attTile(fileName: string, idx: number): string {
  const [c1, c2] = ATT_PALETTES[idx % ATT_PALETTES.length]!;
  const ext = fileName.split(".").pop();
  const label = (ext && ext.length <= 5 ? ext : "IMG").toUpperCase();
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='480' height='360'>" +
    "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>" +
    `<stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/>` +
    "</linearGradient></defs>" +
    "<rect width='480' height='360' fill='url(#g)'/>" +
    "<g transform='translate(240,162)' stroke='#ffffff' stroke-width='7' fill='none' opacity='0.92' stroke-linecap='round' stroke-linejoin='round'>" +
    "<rect x='-66' y='-50' width='132' height='100' rx='12'/>" +
    "<circle cx='-28' cy='-16' r='13'/>" +
    "<path d='M-64 44 L-14 -4 L22 32 L44 12 L64 44'/>" +
    "</g>" +
    "<text x='240' y='270' fill='#ffffff' opacity='0.92' font-size='24' font-weight='600' font-family='sans-serif' text-anchor='middle'>" +
    label +
    "</text>" +
    "</svg>";
  return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}

function channelLabel(channel: string | null): string {
  if (!channel) return "—";
  const known: Record<string, string> = {
    whatsapp: "WhatsApp",
    instagram: "Instagram",
    facebook: "Facebook",
    messenger: "Messenger",
    threads: "Threads",
    youtube: "YouTube",
    email: "Email",
    sms: "SMS",
    voice: "Voice",
    web: "Website Chat",
  };
  return known[channel.toLowerCase()] ?? titleCase(channel);
}

function channelIcon(channel: string | null): string {
  if (!channel) return "ti-message";
  return CHANNEL_ICON[channel.toLowerCase()] ?? "ti-message";
}

const SEARCH_DEBOUNCE_MS = 400;

export function TicketsPageContent({
  tickets,
  stats,
  totalCount,
  page,
  pageSize,
  initialFilters,
  canViewConversations,
  openTicketId = null,
  canManage,
  isTicketsEnabled,
  platformTicketsEnabled,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Why new tickets can't be raised right now; the server action refuses with
  // the same sentence (lib/tickets/eligibility.ts).
  const creationBlocked = !isTicketsEnabled || !platformTicketsEnabled;
  const switchBlockedReason = !canManage
    ? "You do not have permission to manage tickets."
    : !platformTicketsEnabled && !isTicketsEnabled
      ? TICKETS_PLATFORM_DISABLED_REASON
      : null;
  const newTicketBlockedReason = !canManage
    ? "You do not have permission to manage tickets."
    : !isTicketsEnabled
      ? TICKETS_TEAM_DISABLED_REASON
      : !platformTicketsEnabled
        ? TICKETS_PLATFORM_DISABLED_REASON
        : null;
  const toggleTicketCreation = (enabled: boolean) =>
    startTransition(async () => {
      const result = await setTicketsEnabledAction(enabled);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success(
        enabled ? "Ticket creation is on." : "Ticket creation is off.",
      );
      router.refresh();
    });

  // Toolbar filters are server-side: changing any of them (or the search box,
  // debounced) navigates to a new URL that the server re-renders from.
  const [search, setSearch] = useState(initialFilters.search);
  const [statusFilter, setStatusFilter] = useState<TicketListStatusFilter>(
    initialFilters.status,
  );
  const [priorityFilter, setPriorityFilter] =
    useState<TicketListPriorityFilter>(initialFilters.priority);
  const [dateFilter, setDateFilter] = useState<TicketListDateFilter>(
    initialFilters.dateFilter,
  );

  // Keep local state in sync when the URL changes from elsewhere (back/forward).
  useEffect(() => {
    setSearch(initialFilters.search);
    setStatusFilter(initialFilters.status);
    setPriorityFilter(initialFilters.priority);
    setDateFilter(initialFilters.dateFilter);
  }, [
    initialFilters.search,
    initialFilters.status,
    initialFilters.priority,
    initialFilters.dateFilter,
  ]);

  const navigate = useCallback(
    (next: Partial<TicketFilters & { page: number }>) => {
      const merged = {
        search: next.search ?? search,
        status: next.status ?? statusFilter,
        priority: next.priority ?? priorityFilter,
        dateFilter: next.dateFilter ?? dateFilter,
        page: next.page ?? 1,
      };
      const params = new URLSearchParams();
      if (merged.search) params.set("q", merged.search);
      if (merged.status !== "all") params.set("status", merged.status);
      if (merged.priority !== "all") params.set("priority", merged.priority);
      if (merged.dateFilter !== "all") params.set("date", merged.dateFilter);
      if (merged.page > 1) params.set("page", String(merged.page));
      const qs = params.toString();
      startTransition(() => {
        router.push(`/dashboard/tickets${qs ? `?${qs}` : ""}`);
      });
    },
    [router, search, statusFilter, priorityFilter, dateFilter],
  );

  // Debounce the search box before it triggers a server round-trip.
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === initialFilters.search) return;
    const timer = setTimeout(() => {
      navigate({ search: trimmed });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const rangeStart = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalCount);

  // create dialog
  const [createOpen, setCreateOpen] = useState(false);

  // drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detail, setDetail] = useState<TicketDetail | null>(null);

  // lightbox
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(
    null,
  );

  // close form
  const [closeFormOpen, setCloseFormOpen] = useState(false);
  const [closeData, setCloseData] = useState<CloseFormData | null>(null);
  const [closingReasonId, setClosingReasonId] = useState("");
  const [emailTemplateId, setEmailTemplateId] = useState("");
  const [noteToCustomer, setNoteToCustomer] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [closeError, setCloseError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (lightbox) setLightbox(null);
      else if (drawerOpen) setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox, drawerOpen]);

  function remove(id: string) {
    if (!window.confirm("Delete this ticket?")) return;
    startTransition(async () => {
      await deleteTicketAction(id);
      router.refresh();
    });
  }

  function resetCloseForm() {
    setCloseFormOpen(false);
    setClosingReasonId("");
    setEmailTemplateId("");
    setNoteToCustomer("");
    setInternalNote("");
    setCloseError(null);
  }

  function openDrawer(id: string) {
    setDetail(null);
    setDrawerOpen(true);
    resetCloseForm();
    setCloseData(null);
    startTransition(async () => {
      const [res, form] = await Promise.all([
        getTicketDetailAction(id),
        getCloseFormDataAction(),
      ]);
      if ("error" in res) {
        toast.error(res.error);
        setDrawerOpen(false);
      } else setDetail(res);
      if ("error" in form) toast.error(form.error);
      else setCloseData(form);
    });
  }

  // Deep link (`?ticket=<id>`): open that ticket's drawer once, then drop the
  // param so a refresh or a close doesn't reopen it.
  const deepLinkHandled = useRef<string | null>(null);
  useEffect(() => {
    if (!openTicketId || deepLinkHandled.current === openTicketId) return;
    deepLinkHandled.current = openTicketId;
    openDrawer(openTicketId);
    router.replace("/dashboard/tickets", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTicketId]);

  function setStatus(id: string, next: StatusKey) {
    if (!detail || detail.ticket.status === next) return;
    startTransition(async () => {
      const updated = await updateTicketAction(id, { status: next });
      if (updated && "error" in updated) {
        toast.error(updated.error);
        return;
      }
      const res = await getTicketDetailAction(id);
      if (!("error" in res)) setDetail(res);
      router.refresh();
    });
  }

  function confirmClose(id: string) {
    setCloseError(null);
    if (!closingReasonId) {
      setCloseError("Please select a closing reason.");
      return;
    }
    startTransition(async () => {
      const res = await closeTicketAction(id, {
        closingReasonId,
        emailTemplateId: emailTemplateId || null,
        noteToCustomer: noteToCustomer || null,
        internalNote: internalNote || null,
      });
      if ("error" in res) {
        setCloseError(res.error);
        return;
      }
      setDrawerOpen(false);
      router.refresh();
    });
  }

  const drawerStatus = detail?.ticket.status as StatusKey | undefined;
  const isClosed =
    drawerStatus === "CLOSED" || drawerStatus === "RESOLVED";

  /**
   * Merge the two attachment sources the drawer can render:
   * - conversation-message attachments (`detail.attachments`) — from customer
   * - ticket-metadata attachments (`detail.metadataAttachments`) — uploaded on
   *   manual creation. Each carries its own public R2 URL.
   * Deduplicate by underlying source URL so a file present in both is shown once.
   */
  const drawerAttachments = useMemo(() => {
    type DrawerAttachment = {
      key: string;
      name: string;
      /** Real image URL to open in the lightbox, or null when not an image. */
      imageUrl: string | null;
    };

    const seen = new Set<string>();
    const out: DrawerAttachment[] = [];
    if (!detail) return out;

    for (const a of detail.attachments) {
      if (seen.has(a.filePath)) continue;
      seen.add(a.filePath);
      out.push({
        key: a.id,
        name: a.fileName,
        imageUrl: a.isImage ? a.filePath : null,
      });
    }
    for (const a of detail.metadataAttachments) {
      if (seen.has(a.url)) continue;
      seen.add(a.url);
      out.push({ key: a.url, name: a.name, imageUrl: a.url });
    }
    return out;
  }, [detail]);

  return (
    <div className="flex flex-col overflow-hidden md:h-full">
      <div className="flex shrink-0 flex-col gap-4 px-4 pb-4 pt-5 sm:px-7">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 font-display text-[22px] font-extrabold text-content-primary">
            Tickets <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-[3px] text-sm font-semibold text-[var(--accent)]">{stats.total}</span>
          </div>
          <TooltipProvider>
            <div className="flex items-center gap-4">
              {/* The business's own switch, same column and server action
                  wherever it is offered. Off stops NEW tickets from agents and
                  from the AI/queue; existing tickets are untouched. */}
              <div className="flex items-center gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={switchBlockedReason ? 0 : undefined}>
                      <Switch
                        id="tickets-enabled"
                        checked={isTicketsEnabled}
                        disabled={Boolean(switchBlockedReason) || isPending}
                        onCheckedChange={toggleTicketCreation}
                      />
                    </span>
                  </TooltipTrigger>
                  {switchBlockedReason && (
                    <TooltipContent className="max-w-xs">
                      {switchBlockedReason}
                    </TooltipContent>
                  )}
                </Tooltip>
                <Label htmlFor="tickets-enabled" className="text-sm">
                  Creating tickets
                </Label>
              </div>

              {/* A disabled button emits no pointer events, so the tooltip
                  trigger goes on a wrapping span. */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={newTicketBlockedReason ? 0 : undefined}>
                    <Button
                      onClick={() => setCreateOpen(true)}
                      disabled={Boolean(newTicketBlockedReason)}
                    >
                      <i className="ti ti-plus" style={{ fontSize: 13 }} /> New
                      ticket
                    </Button>
                  </span>
                </TooltipTrigger>
                {newTicketBlockedReason && (
                  <TooltipContent className="max-w-xs">
                    {newTicketBlockedReason}
                  </TooltipContent>
                )}
              </Tooltip>
            </div>
          </TooltipProvider>
        </div>

        {creationBlocked && (
          <div className="rounded-lg border border-border bg-surface-panel px-4 py-2.5 text-sm text-content-secondary">
            {!isTicketsEnabled
              ? "New tickets are off for this business. Nothing will open one — not agents, and not the AI when nobody is available — so those chats stay in the Unassigned inbox for a person to pick up. Existing tickets are unaffected."
              : TICKETS_PLATFORM_DISABLED_REASON}
          </div>
        )}

        {/* Stats strip */}
        <div className="cs-stats">
          <div className="cs-stat cs-stat-total">
            <div className="cs-stat-num">{stats.total}</div>
            <div className="cs-stat-lbl">Total Tickets</div>
          </div>
          <div className="cs-stat cs-stat-open">
            <div className="cs-stat-num">{stats.open}</div>
            <div className="cs-stat-lbl">Open Tickets</div>
          </div>
          <div className="cs-stat cs-stat-pending">
            <div className="cs-stat-num">{stats.pending}</div>
            <div className="cs-stat-lbl">Pending</div>
          </div>
          <div className="cs-stat cs-stat-closed">
            <div className="cs-stat-num">{stats.closedToday}</div>
            <div className="cs-stat-lbl">Closed Today</div>
          </div>
          <div className="cs-stat cs-stat-avg">
            <div className="cs-stat-num">
              {stats.avgResolutionHours === null
                ? "—"
                : `${stats.avgResolutionHours.toFixed(1)}h`}
            </div>
            <div className="cs-stat-lbl">Avg Resolution</div>
          </div>
        </div>

        {/* Toolbar */}
        <div className="cs-toolbar">
          <div className="cs-search-wrap">
            <i className="ti ti-search" />
            <input
              type="text"
              placeholder="Search tickets, customers…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`cs-filter-btn${statusFilter === t.key ? " active" : ""}`}
              onClick={() => {
                setStatusFilter(t.key);
                navigate({ status: t.key });
              }}
            >
              {t.label}
            </button>
          ))}
          <Select
            value={priorityFilter}
            onValueChange={(v) => {
              const next = v as TicketListPriorityFilter;
              setPriorityFilter(next);
              navigate({ priority: next });
            }}
          >
            <SelectTrigger
              className={`cs-filter-select${priorityFilter !== "all" ? " is-set" : ""}`}
              style={{ backgroundImage: "none" }}
              title="Filter by priority"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Priorities</SelectItem>
              <SelectItem value="URGENT">Urgent</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="MEDIUM">Medium</SelectItem>
              <SelectItem value="LOW">Low</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={dateFilter}
            onValueChange={(v) => {
              const next = v as TicketListDateFilter;
              setDateFilter(next);
              navigate({ dateFilter: next });
            }}
          >
            <SelectTrigger
              className={`cs-filter-select${dateFilter !== "all" ? " is-set" : ""}`}
              style={{ backgroundImage: "none" }}
              title="Filter by date created"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any Date</SelectItem>
              <SelectItem value="today">Created Today</SelectItem>
              <SelectItem value="7">Last 7 Days</SelectItem>
              <SelectItem value="30">Last 30 Days</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Scrollable body. On phones the page flows and #dashboard-main scrolls;
          from md up it becomes an internal scroll region under the fixed header. */}
      <div className="px-4 pb-14 sm:px-7 md:flex-1 md:overflow-y-auto">
        <div className="overflow-x-auto rounded-xl border border-border bg-white dark:bg-surface-elevated">
          <table className="w-full min-w-[680px] border-collapse [&_tbody_tr:hover]:bg-surface-hover [&_tbody_tr:last-child]:border-b-0 [&_tbody_tr]:cursor-pointer [&_tbody_tr]:border-b [&_tbody_tr]:border-[var(--border-soft)] [&_td]:px-3.5 [&_td]:py-[11px] [&_td]:align-middle [&_td]:text-[13.5px] [&_td]:text-content-body [&_thead_th]:whitespace-nowrap [&_thead_th]:border-b [&_thead_th]:border-border [&_thead_th]:bg-surface-input [&_thead_th]:px-3.5 [&_thead_th]:py-2.5 [&_thead_th]:text-left [&_thead_th]:text-[10.5px] [&_thead_th]:font-bold [&_thead_th]:uppercase [&_thead_th]:tracking-[0.04em] [&_thead_th]:text-content-muted">
            <thead>
              <tr>
                <th>Ticket ID</th>
                <th>Customer</th>
                <th>Complaint</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tickets.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    style={{
                      textAlign: "center",
                      padding: 40,
                      color: "var(--text-muted)",
                      fontSize: 13,
                    }}
                  >
                    No tickets found
                  </td>
                </tr>
              ) : (
                tickets.map((item) => {
                  const t = item.ticket;
                  return (
                    <tr key={t.id} onClick={() => openDrawer(t.id)}>
                      <td>
                        <span className="font-display text-[13.5px] font-bold text-content-primary">{t.reference ?? t.id.slice(0, 8)}</span>
                      </td>
                      <td>
                        <div className="flex items-center gap-[9px]">
                          <div
                            className="avatar av-purple"
                            style={{
                              width: 30,
                              height: 30,
                              fontSize: 10,
                              flexShrink: 0,
                            }}
                          >
                            {initialsFor(item.contactName, item.contactEmail)}
                          </div>
                          <div
                            style={{
                              fontWeight: 600,
                              color: "var(--text-primary)",
                              fontSize: 13.5,
                            }}
                          >
                            {item.contactName ?? "Unknown customer"}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          {item.hasAttachments ? (
                            <i
                              className="ti ti-paperclip"
                              style={{
                                fontSize: 13,
                                color: "var(--text-muted)",
                                flexShrink: 0,
                              }}
                              title="Has attachments"
                            />
                          ) : null}
                          <div className="max-w-60 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-content-muted">
                            {complaintPreview(item)}
                          </div>
                        </div>
                      </td>
                      <td>
                        <PriorityBadge priority={t.priority} />
                      </td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td
                        style={{
                          whiteSpace: "nowrap",
                          fontSize: 13,
                          color: "var(--text-muted)",
                        }}
                      >
                        {formatCreated(t.createdAt)}
                      </td>
                      <td style={{ textAlign: "right", paddingRight: 14 }}>
                        <button
                          type="button"
                          className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-border bg-surface-input px-[11px] py-[5px] text-[12.5px] font-semibold text-content-muted transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-softest)] hover:text-[var(--accent)]"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrawer(t.id);
                          }}
                        >
                          <i className="ti ti-eye" style={{ fontSize: 11 }} /> View
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "10px 16px",
          borderTop: "1px solid var(--border)",
          fontSize: 13,
          color: "var(--text-muted)",
          flexShrink: 0,
        }}
      >
        <span>
          {totalCount === 0
            ? "No tickets"
            : `Showing ${rangeStart}–${rangeEnd} of ${totalCount}`}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || isPending}
            onClick={() => navigate({ page: page - 1 })}
          >
            Previous
          </Button>
          <span>
            Page {page} of {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages || isPending}
            onClick={() => navigate({ page: page + 1 })}
          >
            Next
          </Button>
        </div>
      </div>

      <CreateTicketSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => router.refresh()}
      />

      {/* Drawer overlay */}
      <div
        className={`fixed inset-0 z-[450] bg-black/45 transition-opacity duration-300 ${drawerOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={() => setDrawerOpen(false)}
      />

      {/* Detail drawer */}
      <div className={`fixed right-0 top-0 z-[500] flex h-screen w-[500px] max-w-[96vw] flex-col overflow-hidden border-l border-border bg-surface-panel shadow-[-8px_0_32px_rgba(0,0,0,0.3)] transition-transform duration-300 ${drawerOpen ? "translate-x-0" : "translate-x-full"}`}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-[18px] pb-3.5 pt-4">
          <div>
            <div className="mb-1 font-display text-lg font-bold text-content-primary">
              {detail ? detail.ticket.reference ?? detail.ticket.id.slice(0, 8) : "…"}
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                marginTop: 5,
              }}
            >
              {detail ? (
                <>
                  <PriorityBadge priority={detail.ticket.priority} />
                  <StatusBadge status={detail.ticket.status} />
                </>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface-input text-sm text-content-muted transition-all hover:bg-surface-hover hover:text-content-primary"
            onClick={() => setDrawerOpen(false)}
          >
            <i className="ti ti-x" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-[18px]">
          {!detail ? (
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
              Loading ticket…
            </div>
          ) : (
            <>
              {/* Customer */}
              <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                  <i className="ti ti-user" /> Customer
                </div>
                <div className="px-3.5 py-3">
                  <div className="mb-2 flex items-center justify-between gap-2.5 last:mb-0">
                    <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Name</span>
                    <span className="min-w-0 flex-1 break-words text-right text-[13.5px] font-semibold text-content-primary">
                      {detail.customer.name ?? "—"}
                    </span>
                  </div>
                  <div className="mb-2 flex items-center justify-between gap-2.5 last:mb-0">
                    <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Email</span>
                    <span className="min-w-0 flex-1 break-words text-right text-[13.5px] font-semibold text-content-primary">
                      {detail.customer.email ?? "—"}
                    </span>
                  </div>
                  <div className="mb-2 flex items-center justify-between gap-2.5 last:mb-0">
                    <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Phone</span>
                    <span className="min-w-0 flex-1 break-words text-right text-[13.5px] font-semibold text-content-primary">
                      {detail.customer.phone ?? "—"}
                    </span>
                  </div>
                  <div className="mb-2 flex items-center justify-between gap-2.5 last:mb-0" style={{ marginBottom: 0 }}>
                    <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Channel</span>
                    <span className="min-w-0 flex-1 break-words text-right text-[13.5px] font-semibold text-content-primary">
                      <i
                        className={`ti ${channelIcon(detail.channel)}`}
                        style={{ fontSize: 11, marginRight: 3 }}
                      />
                      {channelLabel(detail.channel)}
                    </span>
                  </div>
                  {detail.ticket.conversationId ? (
                    <div className="mt-2 flex items-center justify-between gap-2.5">
                      <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Conversation</span>
                      {canViewConversations ? (
                        <Link
                          href={`/dashboard/conversations/all?conversation=${detail.ticket.conversationId}`}
                          className="text-[13.5px] font-semibold text-[var(--accent)] underline underline-offset-4"
                        >
                          View conversation
                        </Link>
                      ) : (
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span
                                tabIndex={0}
                                className="cursor-not-allowed text-[13.5px] font-semibold text-content-muted"
                              >
                                View conversation
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="z-[600]">
                              You don&apos;t have permission to view conversations.
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Complaint */}
              <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                  <i className="ti ti-message-exclamation" /> Customer Complaint
                </div>
                <div className="px-3.5 py-3">
                  <div className="rounded-r-lg border-l-[3px] border-[var(--accent)] bg-[#FFFBEB] px-3 py-2.5 text-sm italic leading-relaxed text-content-body dark:bg-surface-input">
                    {detail.ticket.description ?? detail.ticket.subject}
                  </div>
                </div>
              </div>

              {/* SLA — first response & resolution vs the ticket's priority
                  targets (snapshotted at creation from Customer Service →
                  General). Data comes straight from the ticket's SLA columns. */}
              <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                  <i className="ti ti-clock-hour-4" /> SLA
                </div>
                <div className="px-3.5 py-3">
                  <SlaLegRow
                    title="First response"
                    metLabel="Responded"
                    leg={detail.sla.firstResponse}
                    createdAt={detail.ticket.createdAt}
                  />
                  <SlaLegRow
                    title="Resolution"
                    metLabel="Resolved"
                    leg={detail.sla.resolution}
                    createdAt={detail.ticket.createdAt}
                  />
                </div>
              </div>

              {/* Attachments: conversation-message attachments (from customer)
                  merged with ticket-metadata attachments (uploaded on manual
                  creation). Deduped by source URL; count reflects what's shown. */}
              {drawerAttachments.length > 0 ? (
                <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                  <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                    <i className="ti ti-paperclip" /> Attachments{" "}
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 400,
                        color: "var(--text-dim)",
                        textTransform: "none",
                        letterSpacing: 0,
                      }}
                    >
                      ({drawerAttachments.length} from customer)
                    </span>
                  </div>
                  <div className="px-3.5 py-3">
                    <div className="grid grid-cols-3 gap-2">
                      {drawerAttachments.map((a, i) => {
                        const tile = attTile(a.name, i);
                        return (
                          <div
                            key={a.key}
                            className="group relative aspect-[4/3] cursor-pointer overflow-hidden rounded-lg border border-border bg-surface-input transition-all hover:-translate-y-px hover:border-[var(--accent)] [&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover"
                            onClick={() =>
                              setLightbox({
                                src: a.imageUrl ?? tile,
                                name: a.name,
                              })
                            }
                          >
                            <img src={a.imageUrl ?? tile} alt={a.name} />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100 [&_i]:text-xl [&_i]:text-white">
                              <i className="ti ti-zoom-in" />
                            </div>
                            <div className="absolute inset-x-0 bottom-0 overflow-hidden text-ellipsis whitespace-nowrap bg-gradient-to-b from-transparent to-black/70 px-[7px] pb-[5px] pt-3 text-[10.5px] font-medium text-white">{a.name}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Additional Details (collected by AI) */}
              {detail.collectedFields.length > 0 ? (
                <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                  <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                    <i className="ti ti-list-details" /> Additional Details{" "}
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 400,
                        color: "var(--text-dim)",
                        textTransform: "none",
                        letterSpacing: 0,
                      }}
                    >
                      (collected by AI)
                    </span>
                  </div>
                  <div className="px-3.5 py-3">
                    {detail.collectedFields.map((f, i) => (
                      <div className="flex justify-between border-b border-[var(--border-soft)] py-[7px] text-[13.5px] last:border-b-0 last:pb-0" key={`${f.label}-${i}`}>
                        <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">{f.label}</span>
                        <span
                          style={{
                            fontSize: 13.5,
                            color: "var(--text-primary)",
                            fontWeight: 600,
                          }}
                        >
                          {f.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* AI Trigger (only when the ticket was AI-created from a trigger) */}
              {detail.aiTrigger ? (
                <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                  <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                    <i className="ti ti-bolt" /> AI Trigger
                  </div>
                  <div className="px-3.5 py-3">
                    <span className="inline-flex items-center gap-[5px] rounded-full border border-[var(--accent-border)] bg-[var(--accent-softest)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                      <i className="ti ti-robot" style={{ fontSize: 11 }} />{" "}
                      {detail.aiTrigger}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Timeline (built from real ticket fields) */}
              {detail.timeline.length > 0 ? (
                <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                  <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                    <i className="ti ti-clock" /> Timeline
                  </div>
                  <div className="px-3.5 py-3">
                    <TimelineList events={detail.timeline} />
                  </div>
                </div>
              ) : null}

              {/* Resolution (shown when closed) */}
              {isClosed && detail.closing.closingReason ? (
                <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated">
                  <div className="flex items-center gap-1.5 border-b border-border bg-surface-input px-3.5 py-[9px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-content-muted">
                    <i className="ti ti-circle-check" /> Resolution
                  </div>
                  <div className="px-3.5 py-3">
                    <div className="mb-2 flex items-center justify-between gap-2.5 last:mb-0" style={{ marginBottom: 0 }}>
                      <span className="shrink-0 text-[13.5px] font-semibold text-content-muted">Reason</span>
                      <span
                        className="min-w-0 flex-1 break-words text-right text-[13.5px] font-semibold text-content-primary"
                        style={{ color: "#22C55E", fontWeight: 600 }}
                      >
                        {detail.closing.closingReason}
                      </span>
                    </div>
                    {detail.closing.emailBody ? (
                      <div style={{ marginTop: 12 }}>
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: "var(--text-muted)",
                            textTransform: "uppercase",
                            letterSpacing: ".05em",
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            marginBottom: 5,
                          }}
                        >
                          <i
                            className="ti ti-mail"
                            style={{ fontSize: 12, color: "var(--accent)" }}
                          />{" "}
                          {detail.closing.emailSent
                            ? "Email Sent to Customer"
                            : "Email Prepared (not sent — SMTP off)"}
                        </div>
                        {detail.closing.emailSubject ? (
                          <div
                            style={{
                              fontSize: 12,
                              color: "var(--text-medium)",
                              fontWeight: 600,
                              marginBottom: 5,
                            }}
                          >
                            Subject: {detail.closing.emailSubject}
                          </div>
                        ) : null}
                        <div
                          style={{
                            fontSize: 13.5,
                            color: "var(--text-body)",
                            lineHeight: 1.6,
                            background: "var(--bg-input)",
                            borderLeft: "3px solid var(--accent)",
                            borderRadius: "0 8px 8px 0",
                            padding: "10px 12px",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {detail.closing.emailBody}
                        </div>
                      </div>
                    ) : null}
                    {detail.closing.internalNote ? (
                      <div style={{ marginTop: 12 }}>
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: "var(--text-muted)",
                            textTransform: "uppercase",
                            letterSpacing: ".05em",
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            marginBottom: 5,
                          }}
                        >
                          <i className="ti ti-lock" style={{ fontSize: 12 }} />{" "}
                          Internal Note
                        </div>
                        <div
                          style={{
                            fontSize: 13.5,
                            color: "var(--text-body)",
                            lineHeight: 1.6,
                            background: "var(--bg-input)",
                            borderRadius: 8,
                            padding: "10px 12px",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {detail.closing.internalNote}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Footer: update status / close */}
        <div className="max-h-[60vh] shrink-0 overflow-y-auto border-t border-border px-[18px] py-3.5">
          {!detail ? null : isClosed ? (
            <div
              style={{
                textAlign: "center",
                fontSize: 13.5,
                color: "var(--text-muted)",
              }}
            >
              <i
                className="ti ti-circle-check"
                style={{ color: "#22C55E", fontSize: 14, marginRight: 4 }}
              />{" "}
              This ticket has been closed
            </div>
          ) : (
            <>
              <div
                style={{
                  marginBottom: 8,
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--text-muted)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Update Status
              </div>
              <div className="flex gap-2" style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className={`flex flex-1 cursor-pointer items-center justify-center gap-[5px] rounded-lg border-[1.5px] px-2.5 py-2 text-[13px] font-semibold transition-all ${drawerStatus === "OPEN" ? "border-[rgba(249,115,22,0.4)] bg-[rgba(249,115,22,0.12)] text-[#F97316]" : "border-border bg-surface-input text-content-muted hover:border-[var(--accent)] hover:bg-[var(--accent-softest)] hover:text-[var(--accent)]"}`}
                  onClick={() => setStatus(detail.ticket.id, "OPEN")}
                  disabled={isPending}
                >
                  <i className="ti ti-circle-dot" style={{ fontSize: 12 }} /> Open
                </button>
                <button
                  type="button"
                  className={`flex flex-1 cursor-pointer items-center justify-center gap-[5px] rounded-lg border-[1.5px] px-2.5 py-2 text-[13px] font-semibold transition-all ${drawerStatus === "PENDING" ? "border-[rgba(234,179,8,0.4)] bg-[rgba(234,179,8,0.12)] text-[#EAB308]" : "border-border bg-surface-input text-content-muted hover:border-[var(--accent)] hover:bg-[var(--accent-softest)] hover:text-[var(--accent)]"}`}
                  onClick={() => setStatus(detail.ticket.id, "PENDING")}
                  disabled={isPending}
                >
                  <i className="ti ti-clock-pause" style={{ fontSize: 12 }} />{" "}
                  Pending
                </button>
              </div>
              <button
                type="button"
                className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-dashed border-[rgba(239,68,68,0.4)] bg-[rgba(239,68,68,0.06)] px-2.5 py-2 text-[13px] font-semibold text-[#EF4444] transition-all hover:border-solid hover:bg-[rgba(239,68,68,0.12)]"
                onClick={() => setCloseFormOpen((v) => !v)}
              >
                <i className="ti ti-lock" style={{ fontSize: 12 }} /> Close Ticket
              </button>

              <div className={`mt-2.5 rounded-[10px] border border-border bg-[#F8FAFC] p-3.5 dark:bg-surface-input [&_.form-row:last-child]:mb-0 [&_.form-row]:mb-2.5 ${closeFormOpen ? "block" : "hidden"}`}>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text-medium)",
                      display: "block",
                      marginBottom: 5,
                    }}
                  >
                    Closing Reason <span style={{ color: "var(--danger)" }}>*</span>
                  </label>
                  <Select
                    value={closingReasonId}
                    onValueChange={setClosingReasonId}
                  >
                    <SelectTrigger className="form-input w-full">
                      <SelectValue placeholder="— Select reason —" />
                    </SelectTrigger>
                    {/* Above the drawer (z-[500]) — the portal otherwise opens behind it. */}
                    <SelectContent className="z-[600]">
                      {(closeData?.closingReasons ?? []).map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text-medium)",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 5,
                    }}
                  >
                    <i
                      className="ti ti-mail"
                      style={{ fontSize: 13, color: "var(--accent)" }}
                    />{" "}
                    Email to Send{" "}
                    <span
                      style={{
                        fontWeight: 400,
                        color: "var(--text-dim)",
                        fontSize: 11.5,
                      }}
                    >
                      · from Customer Service templates
                    </span>
                  </label>
                  <Select
                    value={emailTemplateId || NO_EMAIL_TEMPLATE}
                    onValueChange={(v) =>
                      setEmailTemplateId(v === NO_EMAIL_TEMPLATE ? "" : v)
                    }
                  >
                    <SelectTrigger className="form-input w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-[600]">
                      {(closeData?.emailTemplates ?? []).map((tpl) => (
                        <SelectItem key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </SelectItem>
                      ))}
                      <SelectItem value={NO_EMAIL_TEMPLATE}>
                        Don&apos;t send an email
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {closeData && !closeData.smtpConfigured ? (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--text-dim)",
                        marginTop: 5,
                      }}
                    >
                      SMTP is not configured — the email will be prepared and
                      saved but not sent.
                    </div>
                  ) : null}
                </div>

                {emailTemplateId ? (
                  <div className="form-row" style={{ marginBottom: 12 }}>
                    <label
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-medium)",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        marginBottom: 5,
                      }}
                    >
                      <i
                        className="ti ti-pencil"
                        style={{ fontSize: 13, color: "var(--accent)" }}
                      />{" "}
                      Note to Customer{" "}
                      <span
                        style={{
                          fontWeight: 400,
                          color: "var(--text-dim)",
                          fontSize: 11.5,
                        }}
                      >
                        · inserted into the email above
                      </span>
                    </label>
                    <textarea
                      className="form-input"
                      rows={3}
                      value={noteToCustomer}
                      onChange={(e) => setNoteToCustomer(e.target.value)}
                      placeholder="e.g. We've issued your refund. It should appear in 3-5 working days."
                      style={{ resize: "vertical", lineHeight: 1.6 }}
                    />
                  </div>
                ) : null}

                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text-medium)",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 5,
                    }}
                  >
                    <i
                      className="ti ti-lock"
                      style={{ fontSize: 13, color: "var(--text-muted)" }}
                    />{" "}
                    Internal Note{" "}
                    <span
                      style={{
                        fontWeight: 400,
                        color: "var(--text-dim)",
                        fontSize: 11.5,
                      }}
                    >
                      · team only, never shared
                    </span>
                  </label>
                  <textarea
                    className="form-input"
                    rows={3}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Add a private note for your team about how this was resolved…"
                    style={{ resize: "vertical", lineHeight: 1.6 }}
                  />
                </div>

                {closeError ? (
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--danger)",
                      marginBottom: 8,
                    }}
                  >
                    {closeError}
                  </div>
                ) : null}

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn-accent"
                    style={{ flex: 1, fontSize: 13 }}
                    onClick={resetCloseForm}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-accent"
                    style={{ flex: 1, fontSize: 13, gap: 5 }}
                    onClick={() => confirmClose(detail.ticket.id)}
                    disabled={isPending}
                  >
                    <i className="ti ti-check" style={{ fontSize: 13 }} />{" "}
                    {isPending ? "Closing…" : "Confirm Close"}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => remove(detail.ticket.id)}
                disabled={isPending}
                style={{
                  width: "100%",
                  marginTop: 8,
                  background: "transparent",
                  border: "none",
                  color: "var(--text-dim)",
                  fontSize: 12,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                }}
              >
                <i className="ti ti-trash" style={{ fontSize: 12 }} /> Delete
                ticket
              </button>
            </>
          )}
        </div>
      </div>

      {/* Lightbox */}
      <div
        className={`fixed inset-0 z-[700] bg-black/80 backdrop-blur-[3px] ${lightbox ? "flex items-center justify-center p-10" : "hidden"}`}
        onClick={() => setLightbox(null)}
      >
        <button
          type="button"
          className="absolute right-[26px] top-[22px] flex size-10 cursor-pointer items-center justify-center rounded-[10px] border border-white/20 bg-white/10 text-lg text-white transition-colors hover:bg-white/25"
          onClick={(e) => {
            e.stopPropagation();
            setLightbox(null);
          }}
          title="Close"
        >
          <i className="ti ti-x" />
        </button>
        <div
          className="flex max-h-[86vh] max-w-[90vw] flex-col items-center gap-3 [&_img]:max-h-[78vh] [&_img]:max-w-[90vw] [&_img]:rounded-[10px] [&_img]:object-contain [&_img]:shadow-[0_12px_48px_rgba(0,0,0,0.5)]"
          onClick={(e) => e.stopPropagation()}
        >
          {lightbox ? <img src={lightbox.src} alt={lightbox.name} /> : null}
          <div className="text-[13.5px] font-medium text-white/85">{lightbox?.name ?? ""}</div>
        </div>
      </div>
    </div>
  );
}
