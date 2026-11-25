"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpDown,
  BadgeCheck,
  Bot,
  Building2,
  Check,
  CheckCheck,
  ClipboardList,
  Clock,
  Copy,
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Smile,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  VolumeX,
  LayoutTemplate,
  MessageCircle,
  Monitor,
  Smartphone,
  Tablet,
  Tag,
  Ticket,
  X,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { CreateTicketSheet } from "@/components/dashboard/tickets/create-ticket-sheet";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  fetchConversationMessage,
  fetchConversationTimeline,
  fetchConversationsPageData,
  markConversationAsRead,
} from "@/lib/conversations/actions";
import { VoiceRecordingPlayer } from "@/components/dashboard/conversations/voice-recording-player";
import { MessageContent } from "@/components/dashboard/conversations/message-content";
import { setConversationAiEnabled } from "@/lib/conversations/takeover";
import { AI_CHANNEL_DISABLED_MESSAGE } from "@/lib/ai-agent/channel-ai";
import {
  claimConversation,
  releaseConversation,
} from "@/lib/conversations/claim";
import { resolveConversation } from "@/lib/conversations/resolve";
import {
  applyLabelToConversation,
  removeLabelFromConversation,
} from "@/lib/labels/actions";
import { sendConversationMessage, MAX_ATTACHMENT_BYTES } from "@/lib/conversations/send-message";
import { fetchCannedResponsesPageData } from "@/lib/canned-responses/actions";
import type { CannedResponse } from "@/lib/canned-responses/types";
import {
  confirmChatQuestionnaireSent,
  failChatQuestionnaire,
  fetchSendableQuestionnaires,
  prepareChatQuestionnaire,
  type SendableQuestionnaire,
} from "@/lib/questionnaires/chat-actions";
import {
  formatEventTimestamp,
  formatRelativeTime,
  formatTimestamp,
  getChannelLabel,
  getInitials,
} from "@/lib/conversations/format";
import { saveConversationContact } from "@/lib/conversations/contact";
import { conversationStatusEventLabel } from "@/lib/conversations/status-event-labels";
import type {
  ConversationAppliedLabel,
  ConversationChannel,
  ConversationDevice,
  ConversationKind,
  ConversationListItem,
  ConversationPost,
  ConversationMessageData,
  ConversationMessageError,
  ConversationMessage,
  ConversationStatusEvent,
  ConversationStatusFilter,
  ConversationTimelineEntry,
  ConversationTab,
  ConversationsPageData,
  ConversationsPageError,
  IncomingWebSocketMessagePayload,
  IncomingWebSocketTypingPayload,
} from "@/lib/conversations/types";
import { useIsMobile, useIsXl } from "@/hooks/use-mobile";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useWebSocket } from "@/contexts/websocket-context";
import { queueAlertToastId } from "@/lib/conversations/queue-alert";
import { useQueueAlert } from "@/components/dashboard/queue-alert-provider";
import { useAuthSession } from "@/contexts/auth-session-context";

const VIEW_LABELS: Record<ConversationTab, string> = {
  mine: "My Messages",
  unassigned: "Unassigned",
  ai: "AI Handled",
  all: "All Messages",
  social: "Comments",
};

const DEFAULT_VIEW: ConversationTab = "all";

/**
 * The list's status filter. "All" loads every status; "Open & Snoozed" is the
 * live inbox. Each view starts on its own default (defaultStatusFilterForTab)
 * and the filter then narrows it. The subtitle under the list heading names
 * whichever of these is active. Keep these labels in step with
 * STATUSES_BY_FILTER in lib/conversations/queries.ts.
 */
const CONVERSATION_STATUS_FILTERS: {
  value: ConversationStatusFilter;
  label: string;
  /** Shown under the list heading while this filter is active. */
  caption: string;
}[] = [
  { value: "any", label: "All", caption: "All conversations" },
  { value: "all", label: "Open & Snoozed", caption: "Open & snoozed" },
  { value: "open", label: "Open", caption: "Open only" },
  { value: "snoozed", label: "Snoozed", caption: "Snoozed only" },
  { value: "resolved", label: "Resolved", caption: "Resolved only" },
];

/**
 * A comment is either open or resolved — nobody snoozes one — so its view offers
 * only those, and "Open" is the live inbox for it.
 */
const COMMENT_STATUS_FILTERS = CONVERSATION_STATUS_FILTERS.filter(
  (option) => option.value !== "all" && option.value !== "snoozed",
).map((option) =>
  option.value === "open"
    ? { ...option, caption: "Open comments" }
    : option,
);

// Small fixed grid of common emoji for the composer picker (no external lib).
const COMPOSER_EMOJI = [
  "😀", "😅", "😂", "😊", "😍", "😎", "🤔", "👍", "👏", "🙏",
  "🎉", "🔥", "✨", "✅", "❤️", "💯", "🙌", "👋", "😉", "😢",
  "😮", "🤝", "💡", "📩", "📌", "⏰", "🚀", "💪", "🥳", "🤗",
];

/**
 * AI Handled and All Messages are browsing views: they open on every
 * conversation (the worker resolves AI-only chats after 15 idle minutes, so a
 * live-only default leaves them near-empty). My Messages and Unassigned are
 * work queues and open on the live inbox.
 */
function defaultStatusFilterForTab(
  tab: ConversationTab,
): ConversationStatusFilter {
  if (tab === "social") return "open";
  return tab === "ai" || tab === "all" ? "any" : "all";
}

function parseViewParam(value: string | null): ConversationTab {
  if (
    value === "mine" ||
    value === "unassigned" ||
    value === "ai" ||
    value === "all" ||
    value === "social"
  ) {
    return value;
  }
  return DEFAULT_VIEW;
}

const CHANNEL_BADGE_CLASSES: Record<ConversationChannel, string> = {
  whatsapp:
    "border-0 bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-500",
  instagram:
    "border-0 bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-950 dark:text-fuchsia-400",
  facebook:
    "border-0 bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-400",
  messenger:
    "border-0 bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-400",
  threads:
    "border-0 bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-900",
  youtube:
    "border-0 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-400",
  email:
    "border-0 bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-400",
  sms: "border-0 bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-400",
  voice: "border-0 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-400",
  telegram:
    "border-0 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-400",
  web: "border-0 bg-slate-100 text-slate-800 dark:bg-slate-950 dark:text-slate-400",
};

function isConversationsPageError(
  data: ConversationsPageData | ConversationsPageError,
): data is ConversationsPageError {
  return "message" in data && !("conversations" in data);
}

function isConversationMessageError(
  data: ConversationMessageData | ConversationMessageError,
): data is ConversationMessageError {
  return !("activityAt" in data);
}

function isIncomingSenderType(senderType: string): boolean {
  const type = senderType.toLowerCase();
  return type === "user" || type === "visitor" || type === "contact";
}

function WaitingBadge({ since }: { since: string | null }) {
  return (
    <Badge
      variant="secondary"
      className="gap-1 rounded px-1.5 py-0 text-xs font-medium border-0 bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-400"
    >
      <Clock className="size-2.5" />
      {since ? `Waiting ${formatRelativeTime(since)}` : "Waiting"}
    </Badge>
  );
}

/**
 * A conversation whose handover fell back to a ticket and is back with the AI:
 * nobody is waiting on it (the ticket carries the follow-up), but an agent may
 * still claim it — so it is flagged, not shown as waiting.
 */
function TicketBadge() {
  return (
    <Badge
      variant="secondary"
      className="gap-1 rounded border-0 bg-sky-100 px-1.5 py-0 text-xs font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-400"
    >
      <Ticket className="size-2.5" />
      Ticket raised
    </Badge>
  );
}

/**
 * Marks a finished chat in the list. Only rendered for 'resolved': open and
 * snoozed are the normal case and carry no badge, so this reads as "this one is
 * done" rather than as decoration on every row.
 */
function ResolvedBadge() {
  return (
    <Badge
      variant="secondary"
      className="gap-1 rounded border-0 bg-emerald-100 px-1.5 py-0 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400"
    >
      <CheckCheck className="size-2.5" />
      Resolved
    </Badge>
  );
}

/**
 * What a comment or story conversation is about: the post (or story) the
 * customer reacted to. Rendered at the top of the thread so an agent replying
 * to "how much is this?" can see what "this" is. Every field is optional and the
 * provider decides what it gives back, so it shows whatever arrived.
 */
function ConversationPostCard({
  kind,
  post,
}: {
  kind: ConversationKind;
  post: ConversationPost;
}) {
  const label = kind === "story" ? "Story" : "Post";
  return (
    <Card className="flex flex-row gap-3 rounded-[14px] border bg-muted/40 p-3 shadow-none">
      {post.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- provider CDN preview, dynamic host
        <img
          src={post.thumbnailUrl}
          alt=""
          className="size-16 shrink-0 rounded-lg object-cover"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">
          {label} this conversation is about
          {post.mediaType ? ` · ${post.mediaType.toLowerCase()}` : ""}
        </p>
        {post.caption ? (
          <p className="mt-1 line-clamp-3 text-sm text-foreground">
            {post.caption}
          </p>
        ) : null}
        {post.url ? (
          <a
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
          >
            View {label.toLowerCase()}
          </a>
        ) : null}
      </div>
    </Card>
  );
}

/**
 * In-thread marker for a close or a reopen, sitting between the messages it
 * happened between. A conversation can go through several rounds, so this is
 * per-event rather than a single banner at the bottom: the sequence itself is
 * the information ("resolved, reopened, resolved again"), and it is only
 * readable if each marker stays where it belongs in the timeline.
 *
 * Centred and full-width so it reads as a divider between rounds rather than as
 * a message from either side, and it never inherits the in/out bubble alignment.
 *
 * The wording names the agent when a person pressed Resolve and says the
 * software did it otherwise (conversationStatusEventLabel), because "who ended
 * this" is the first thing an agent scrolling back wants to know.
 */
function ConversationStatusMarker({ event }: { event: ConversationStatusEvent }) {
  const resolved = event.status === "resolved";
  const label = conversationStatusEventLabel(event);

  return (
    <div className="flex items-center gap-3 py-1">
      <Separator className="flex-1" />
      <Badge
        variant="secondary"
        className={cn(
          "shrink-0 gap-1.5 rounded-full border-0 px-2.5 py-0.5 text-xs font-medium",
          resolved
            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400"
            : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-400",
        )}
      >
        {resolved ? (
          <CheckCheck className="size-3" />
        ) : (
          <RotateCcw className="size-3" />
        )}
        {label} on {formatEventTimestamp(event.createdAtISO)}
      </Badge>
      <Separator className="flex-1" />
    </div>
  );
}

/**
 * How each kind of timeline entry is dotted. Colour carries the same meaning as
 * everywhere else in the inbox — emerald for a close, amber for a wait, red for
 * a wait that ran out — so the shape of a conversation is readable before any
 * of the labels are.
 */
const TIMELINE_DOT_CLASSES: Record<ConversationTimelineEntry["kind"], string> = {
  started: "bg-muted-foreground",
  escalated: "bg-amber-500",
  timed_out: "bg-red-500",
  took_over: "bg-primary",
  released: "bg-muted-foreground",
  resolved: "bg-emerald-500",
  reopened: "bg-amber-500",
  csat_requested: "bg-muted-foreground",
  csat_rated: "bg-primary",
};

/**
 * Activity — everything that happened to this conversation, oldest first, in
 * the same order as the thread beside it.
 *
 * A panel rather than more in-thread dividers: custody changes several times in
 * a busy conversation, and six markers between the messages would bury the
 * conversation itself. The two share their wording
 * (lib/conversations/status-event-labels.ts) so a resolve reads identically in
 * both places.
 */
function ConversationActivity({
  entries,
  loading,
}: {
  entries: ConversationTimelineEntry[];
  loading: boolean;
}) {
  // Only while there is nothing to show: a refetch after a claim should update
  // the list in place rather than blanking it.
  if (loading && entries.length === 0) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">Loading activity…</p>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        No activity recorded
      </p>
    );
  }

  return (
    <ol className="mt-2">
      {entries.map((entry, index) => {
        const isLast = index === entries.length - 1;

        return (
          <li key={entry.id} className="flex gap-2.5">
            {/* Dot plus the rail joining it to the next entry; the last entry
                ends the rail rather than trailing a line into nothing. */}
            <div className="flex flex-col items-center">
              <span
                className={cn(
                  "mt-1 size-1.5 shrink-0 rounded-full",
                  TIMELINE_DOT_CLASSES[entry.kind],
                )}
              />
              {!isLast && <span className="w-px flex-1 bg-border" />}
            </div>
            <div className={cn("min-w-0 flex-1", !isLast && "pb-3")}>
              <p className="text-xs font-medium text-foreground">
                {entry.label}
              </p>
              {entry.detail && (
                <p
                  className="truncate text-xs text-muted-foreground"
                  title={entry.detail}
                >
                  {entry.detail}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {formatEventTimestamp(entry.atISO)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The "AI Responding" pill shown switched off and locked when the team's
 * Deployment step has AI turned off for this conversation's channel. The
 * tooltip sits on the wrapper: a disabled switch emits no pointer events.
 */
const CONTACT_PANEL_STORAGE_KEY = "rc.conversations.contact-panel";

function AiChannelOffSwitch() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          tabIndex={0}
          className="flex cursor-not-allowed items-center gap-2 rounded-full border border-border bg-muted/40 px-2.5 py-1 opacity-70"
        >
          <Switch
            id="ai-toggle-channel-off"
            checked={false}
            disabled
            className="pointer-events-none"
          />
          <Label
            htmlFor="ai-toggle-channel-off"
            className="cursor-not-allowed text-sm text-muted-foreground"
          >
            AI Responding
          </Label>
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {AI_CHANNEL_DISABLED_MESSAGE}
      </TooltipContent>
    </Tooltip>
  );
}

function ChannelBadge({ channel }: { channel: ConversationChannel }) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "rounded px-1.5 py-0 text-xs font-medium",
        CHANNEL_BADGE_CLASSES[channel],
      )}
    >
      {getChannelLabel(channel)}
    </Badge>
  );
}

/** A labelled line in the contact panel. */
function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

/**
 * A contact detail with a copy button.
 *
 * The button appears only when there is something real to copy — "—" is the
 * panel's placeholder for a detail the customer never gave, and offering to
 * copy an em dash is worse than offering nothing. The copied state resets
 * itself, and the timer is cleared on unmount so switching conversations
 * mid-flash cannot set state on a gone component.
 */
/** The panel shows "—" for a missing detail; the ticket form wants it blank. */
function placeholderToEmpty(value: string): string {
  return value === "—" ? "" : value;
}

function CopyableValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    [],
  );

  const hasValue = value !== "—" && value.trim().length > 0;

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused (insecure origin, denied permission);
      // the value is on screen either way, so this stays silent.
      toast.error(`Could not copy the ${label.toLowerCase()}.`);
    }
  }, [label, value]);

  return (
    <div className="flex items-center gap-1">
      <p
        className={cn(
          "min-w-0 flex-1 truncate text-sm",
          hasValue ? "text-foreground" : "text-muted-foreground",
        )}
        title={hasValue ? value : undefined}
      >
        {value}
      </p>
      {hasValue && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Copy ${label.toLowerCase()}`}
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <Check className="text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{copied ? "Copied" : `Copy ${label.toLowerCase()}`}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

const DEVICE_ICONS = {
  Mobile: Smartphone,
  Tablet: Tablet,
  Desktop: Monitor,
} as const;

/**
 * The visitor's device, as captured when the conversation opened.
 *
 * Only the parts the worker actually identified are shown — an unrecognised
 * browser or OS is omitted rather than printed as "Unknown", and a row with
 * nothing but a raw User-Agent still renders (as "Unrecognised device") so the
 * header is never silently dropped. The full header is always in the tooltip.
 */
function DeviceLine({ device }: { device: ConversationDevice }) {
  const parts = [device.type, device.os, device.browser].filter(
    (part): part is string => Boolean(part),
  );
  const Icon = device.type ? DEVICE_ICONS[device.type as keyof typeof DEVICE_ICONS] : undefined;

  const line = (
    <p className="flex items-center gap-1.5 text-sm text-foreground">
      {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className={cn(parts.length === 0 && "text-muted-foreground")}>
        {parts.length > 0 ? parts.join(" · ") : "Unrecognised device"}
      </span>
    </p>
  );

  if (!device.userAgent) return line;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-default">{line}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-all">
        {device.userAgent}
      </TooltipContent>
    </Tooltip>
  );
}

function LabelChip({
  label,
  onRemove,
  removeDisabled,
}: {
  label: ConversationAppliedLabel;
  onRemove?: () => void;
  removeDisabled?: boolean;
}) {
  return (
    <Badge
      variant="outline"
      className="gap-1 rounded-full font-medium"
      style={{
        borderColor: label.color,
        color: label.color,
        backgroundColor: `${label.color}1A`,
      }}
    >
      <span
        className="inline-block size-2 rounded-full"
        style={{ backgroundColor: label.color }}
      />
      {label.name}
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${label.name}`}
          disabled={removeDisabled}
          onClick={onRemove}
          className="ml-0.5 rounded-full hover:opacity-70"
        >
          <X className="size-2.5" />
        </button>
      ) : null}
    </Badge>
  );
}

function ConvAvatar({
  initials,
  size = "default",
}: {
  initials: string;
  size?: "sm" | "default" | "lg";
}) {
  return (
    <Avatar size={size}>
      {/* Palette colours, NOT bg-primary/<opacity>: `--color-primary` is absent
          from the @theme inline block in globals.css, so Tailwind cannot mix it
          and every bg-primary/N in this app resolves to fully transparent —
          which is why these avatars had no background at all. Same
          hundred/nine-hundred pairing as the badges above, so the circle stays
          legible on the white panel and on the dark one. */}
      <AvatarFallback className="bg-blue-100 font-semibold text-blue-700 dark:bg-blue-900 dark:text-blue-100">
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="size-1 animate-pulse rounded-full bg-primary" />
      <span className="size-1 animate-pulse rounded-full bg-primary [animation-delay:200ms]" />
      <span className="size-1 animate-pulse rounded-full bg-primary [animation-delay:400ms]" />
    </span>
  );
}

function OutboundSenderLabel({
  message,
  channelLabel,
}: {
  message: ConversationListItem["messages"][number];
  /** The conversation's channel, e.g. "Telegram" — names the app a native-app message came from. */
  channelLabel: string;
}) {
  const { sender } = message;
  // Typed by the business in the provider's own app on their own device —
  // not through ReplyCleverly, so neither the bot nor a named agent.
  if (message.fromNativeApp) {
    return (
      <div className="mb-0.5 flex flex-col items-end gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              variant="outline"
              tabIndex={0}
              className="gap-1 text-xs text-muted-foreground"
            >
              <Smartphone className="size-2.5" />
              Sent from {channelLabel} app
            </Badge>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-xs">
            Typed by the business in the {channelLabel} app on their own
            device. It wasn&apos;t sent through ReplyCleverly.
          </TooltipContent>
        </Tooltip>
        {message.pausedAi && (
          <span className="text-xs text-muted-foreground">
            AI turned off for this chat
          </span>
        )}
      </div>
    );
  }

  if (sender.isBot) {
    return (
      <Badge
        variant="secondary"
        className="mb-0.5 gap-1 bg-primary/10 text-xs text-primary"
      >
        <Bot className="size-2.5" />
        {sender.name ?? "Bot"}
      </Badge>
    );
  }

  if (sender.name) {
    return (
      <p className="mb-0.5 text-right text-xs font-medium text-muted-foreground">
        {sender.name}
      </p>
    );
  }

  return null;
}

function ConversationPreviewText({
  preview,
  userTyping,
  aiTyping,
}: {
  preview: string;
  userTyping: boolean;
  aiTyping: boolean;
}) {
  if (userTyping) {
    return (
      <span className="inline-flex items-center gap-1.5 text-primary">
        Typing
        <TypingDots />
      </span>
    );
  }

  if (aiTyping) {
    return (
      <span className="inline-flex items-center gap-1.5">
        AI is typing
        <TypingDots />
      </span>
    );
  }

  return preview;
}

function ConversationsSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="w-full border-r border-border p-4 sm:w-[300px] sm:shrink-0">
        <Skeleton className="mb-4 h-6 w-40" />
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      </div>
      <div className="hidden flex-1 flex-col p-3 sm:flex">
        <Skeleton className="h-16 w-full p-3" />
        <div className="flex-1 space-y-3 py-2">
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="ml-auto h-12 w-1/2" />
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="ml-auto h-12 w-1/2" />          
        </div>
      </div>
    </div>
  );
}

function EmptyConversationPane() {
  return (
    <div className="flex flex-col items-center justify-center text-sm text-muted-foreground h-full gap-2">
      <MessageCircle className="size-10 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium text-muted-foreground">
        Select a conversation to view messages
      </p>
    </div>
  );
}

export function AllConversationsPageContent({
  canCreateTickets = false,
  ticketsBlockedReason = null,
}: {
  /** Holds tickets.manage — gates the contact panel's "Create ticket" button. */
  canCreateTickets?: boolean;
  /** Why new tickets are switched off for this business (null = they're on).
   *  Disables the button with this as its tooltip; createTicketAction refuses
   *  with the same text. */
  ticketsBlockedReason?: string | null;
}) {
  const { selectedTeamId } = useSelectedTeam();
  const { agentId, accessToken } = useAuthSession();
  const isXl = useIsXl();
  // The agent can hide the contact panel to give the chat the room; the choice
  // is remembered per browser. Read after mount so the server render matches.
  const [contactPanelOpen, setContactPanelOpen] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(CONTACT_PANEL_STORAGE_KEY) === "hidden") {
        setContactPanelOpen(false);
      }
    } catch {
      // Storage blocked (private window): the panel just stays open.
    }
  }, []);
  const toggleContactPanel = useCallback(() => {
    setContactPanelOpen((open) => {
      const next = !open;
      try {
        window.localStorage.setItem(
          CONTACT_PANEL_STORAGE_KEY,
          next ? "shown" : "hidden",
        );
      } catch {
        // Not persisted; still applies for this visit.
      }
      return next;
    });
  }, []);
  const showContactPanel = isXl && contactPanelOpen;
  // On phones the list and chat can't sit side by side, so we show one pane at
  // a time: the list, or (once a conversation is tapped) the chat.
  const isMobile = useIsMobile();
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // The Mine / Unassigned / AI / All filter is driven entirely by the sidebar
  // nav via the `view` query param (mine | unassigned | ai | all | social). It defaults to "all"
  // when the param is missing or invalid. Reading it from useSearchParams keeps
  // the list reactive: navigating between the nav links re-derives the view and
  // re-runs the data load below.
  const activeTab = useMemo(
    () => parseViewParam(searchParams.get("view")),
    [searchParams],
  );
  // A `?label=<id>` query param (set by the sidebar label rows) pre-filters the
  // conversation list to that label. Reading it from useSearchParams keeps the
  // filter reactive when navigating between sidebar label links.
  const labelParam = searchParams.get("label");
  // `?conversation=<id>` (the ticket drawer's and a booking's link) opens that
  // conversation. Held in a ref until a load has selected it, so later reloads
  // (a filter change, a queue alert) go back to ordinary selection.
  const focusParam = searchParams.get("conversation");
  const pendingFocusRef = useRef<string | null>(focusParam);
  useEffect(() => {
    pendingFocusRef.current = focusParam;
  }, [focusParam]);
  const [conversations, setConversations] = useState<ConversationListItem[]>(
    [],
  );
  const [tabCounts, setTabCounts] = useState({
    mine: 0,
    unassigned: 0,
    ai: 0,
    all: 0,
    social: 0,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Null outside the dashboard shell (the provider lives there) — every call
  // site is optional for that reason.
  const queueAlert = useQueueAlert();
  const [activityEntries, setActivityEntries] = useState<
    ConversationTimelineEntry[]
  >([]);
  const [activityLoading, setActivityLoading] = useState(false);
  // Ref mirror so WebSocket callbacks can tell whether an incoming message
  // targets the conversation currently on screen without re-subscribing.
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  // Handovers this session has already refreshed the list for, keyed
  // `conversationId:escalated_at` — the same key the queue alert dedupes on, so
  // a re-alert for a still-waiting customer does not refetch again.
  const refreshedHandoversRef = useRef<Set<string>>(new Set());
  const listRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conversationsRef = useRef<ConversationListItem[]>([]);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  const [availableLabels, setAvailableLabels] = useState<
    ConversationAppliedLabel[]
  >([]);
  const [aiChannelEnabled, setAiChannelEnabled] = useState<
    Partial<Record<ConversationChannel, boolean>>
  >({});
  const [isTogglingAi, setIsTogglingAi] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [isReleasing, setIsReleasing] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelFilterId, setLabelFilterId] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isTabLoading, setIsTabLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageDraft, setMessageDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  // Client-side list controls (no backend filter/sort exists for these).
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  // Status filter — server-side, unlike search/sort. A choice applies to the
  // view it was made on; switching view returns to that view's default.
  const [statusOverride, setStatusOverride] = useState<{
    tab: ConversationTab;
    value: ConversationStatusFilter;
  } | null>(null);
  const defaultStatusFilter = defaultStatusFilterForTab(activeTab);
  const statusFilter =
    statusOverride?.tab === activeTab
      ? statusOverride.value
      : defaultStatusFilter;
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  // Per-conversation muted flag — UI-only (no conversation-metadata write action
  // exists), kept in a local set so the visual toggle survives list re-renders.
  // Canned responses (Templates menu) — fetched lazily when first opened.
  const [cannedResponses, setCannedResponses] = useState<CannedResponse[]>([]);
  const [cannedLoaded, setCannedLoaded] = useState(false);
  const [cannedLoading, setCannedLoading] = useState(false);
  // Questionnaires menu — published questionnaires, fetched each time it opens
  // (they change far more often than canned responses do).
  const [sendableQuestionnaires, setSendableQuestionnaires] = useState<
    SendableQuestionnaire[]
  >([]);
  const [questionnairesLoading, setQuestionnairesLoading] = useState(false);
  const [questionnairesNotice, setQuestionnairesNotice] = useState<
    string | null
  >(null);
  // AI assist draft state.
  const [isDrafting, setIsDrafting] = useState(false);
  // Edit-contact dialog (UI-only: the conversation contact has no linked CRM
  // record id, so edits update the on-screen conversation only).
  const [editContactOpen, setEditContactOpen] = useState(false);
  const [createTicketOpen, setCreateTicketOpen] = useState(false);
  const [isSavingContact, setIsSavingContact] = useState(false);
  const [contactDraft, setContactDraft] = useState({
    name: "",
    email: "",
    phone: "",
  });
  const { subscribe, isConnected, isEnabled: isLiveEnabled } = useWebSocket();
  const messagesScrollAreaRef = useRef<HTMLDivElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const prevSelectedIdRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const prevTeamIdRef = useRef<string | null>(null);

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const root = messagesScrollAreaRef.current;
        if (!root) return;

        const viewport = root.querySelector('[data-slot="scroll-area-viewport"]');
        if (!(viewport instanceof HTMLElement)) return;

        viewport.scrollTo({
          top: viewport.scrollHeight,
          behavior,
        });
      });
    });
  }, []);

  const loadMessageById = useCallback(
    async (convId: string, messageId: string) => {
      if (!selectedTeamId) return;

      const result = await fetchConversationMessage(
        selectedTeamId,
        convId,
        messageId,
        agentId,
      );

      if (isConversationMessageError(result)) {
        console.error("Failed to load message:", result.message);
        return;
      }

      const isIncoming = result.message.direction === "in";
      const isSelected = convId === selectedIdRef.current;

      setConversations((prev) => {
        const conversationIndex = prev.findIndex(
          (conversation) => conversation.id === convId,
        );

        if (conversationIndex === -1) {
          return prev;
        }

        const conversation = prev[conversationIndex]!;

        if (conversation.messages.some((message) => message.id === messageId)) {
          return prev;
        }

        const preview =
          result.message.text.trim() ||
          (result.message.attachments[0]?.fileName ?? conversation.preview);

        const updatedConversation: ConversationListItem = {
          ...conversation,
          messages: [...conversation.messages, result.message],
          preview,
          activityAtISO: result.activityAt,
          userTyping: false,
          aiTyping: false,
          // Customer message on a conversation that isn't on screen → unread.
          unread: conversation.unread || (isIncoming && !isSelected),
        };

        const next = [...prev];
        next[conversationIndex] = updatedConversation;
        return next;
      });

      // The conversation is on screen, so the agent sees the new customer
      // message immediately — advance the server-side read cursor so it
      // doesn't come back as unread on the next page load.
      if (isIncoming && isSelected) {
        void markConversationAsRead(selectedTeamId, convId);
      }
    },
    [agentId, selectedTeamId],
  );

  const handleTypingEvent = useCallback((payload: unknown) => {
    const data = payload as IncomingWebSocketTypingPayload;
    if (!data?.convId || typeof data.is_typing !== "boolean") return;

    const isUserTyping = isIncomingSenderType(data.sender_type ?? "");

    setConversations((prev) => {
      const conversationIndex = prev.findIndex(
        (conversation) => conversation.id === data.convId,
      );

      if (conversationIndex === -1) {
        return prev;
      }

      const conversation = prev[conversationIndex]!;

      const nextConversation: ConversationListItem = isUserTyping
        ? { ...conversation, userTyping: data.is_typing }
        : { ...conversation, aiTyping: data.is_typing };

      const next = [...prev];
      next[conversationIndex] = nextConversation;
      return next;
    });
  }, []);

  const loadConversations = useCallback(
    async (
      teamId: string,
      tab: ConversationTab,
      status: ConversationStatusFilter,
      // A background refresh (a live frame told us the list changed): no loading
      // veil, and a failed fetch leaves the list on screen instead of emptying it.
      silent = false,
    ) => {
      const isInitialLoad = !hasLoadedOnceRef.current;

      if (!silent) {
        if (isInitialLoad) {
          setIsInitialLoading(true);
        } else {
          setIsTabLoading(true);
        }
        setError(null);
      }

      const focusId = pendingFocusRef.current;
      const result = await fetchConversationsPageData(
        teamId,
        tab,
        status,
        focusId,
      );
      if (silent && isConversationsPageError(result)) {
        return;
      }
      if (isConversationsPageError(result)) {
        setConversations([]);
        setTabCounts({ mine: 0, unassigned: 0, ai: 0, all: 0, social: 0 });
        setSelectedId(null);
        setError(result.message);
      } else {
        setConversations(result.conversations);
        setTabCounts(result.tabCounts);
        setAvailableLabels(result.availableLabels);
        setAiChannelEnabled(result.aiChannelEnabled);

        const focused = focusId
          ? result.conversations.find((conversation) => conversation.id === focusId)
          : undefined;
        if (
          focused &&
          focused.status === "resolved" &&
          status !== "resolved" &&
          status !== "any"
        ) {
          // A finished chat belongs under Resolved: switch the filter so the
          // list matches it. The re-fetch that follows selects it (the focus
          // is still pending). "All" already lists it, so no switch there.
          setStatusOverride({ tab, value: "resolved" });
        } else if (focused) {
          pendingFocusRef.current = null;
          setMobileShowChat(true);
        } else if (focusId && result.focusNotFound) {
          pendingFocusRef.current = null;
          toast.error(
            "That conversation isn't in this business. Switch to the business it belongs to and open the link again.",
          );
        }

        setSelectedId((current) => {
          if (focused) return focused.id;
          if (
            current &&
            result.conversations.some(
              (conversation) => conversation.id === current,
            )
          ) {
            return current;
          }
          return result.conversations[0]?.id ?? null;
        });
        setError(null);
      }

      hasLoadedOnceRef.current = true;
      setIsInitialLoading(false);
      setIsTabLoading(false);
    },
    [],
  );

  useEffect(() => {
    if (!selectedTeamId) return;

    // The list is reloaded quietly, and at most once per burst: a new comment
    // thread, or a colleague resolving one, changes which rows exist.
    const scheduleListRefresh = () => {
      if (listRefreshTimerRef.current) return;
      listRefreshTimerRef.current = setTimeout(() => {
        listRefreshTimerRef.current = null;
        void loadConversations(selectedTeamId, activeTab, statusFilter, true);
      }, 300);
    };

    const unsubscribeMessage = subscribe("message", (payload) => {
      const data = payload as IncomingWebSocketMessagePayload;
      if (!data?.convId || !data?.messageId) return;

      // A message for a comment thread this list has no row for is a NEW comment.
      // loadMessageById can only append to a row that exists, so without this the
      // comment would not show until the agent refreshed the page.
      if (
        data.surface === "comment" &&
        !conversationsRef.current.some(
          (conversation) => conversation.id === data.convId,
        )
      ) {
        scheduleListRefresh();
        return;
      }

      void loadMessageById(data.convId, data.messageId);
    });

    // A comment was resolved (the reply that answered it, or a colleague's
    // Resolve): drop it from every agent's open list without a refresh.
    const unsubscribeResolved = subscribe("conversation_resolved", (payload) => {
      const data = (payload ?? {}) as { convId?: string; source?: string };
      if (!data.convId) return;
      if (
        data.source === "agent_reply" &&
        data.convId === selectedIdRef.current
      ) {
        toast.success("Reply posted — the comment is resolved.");
      }
      scheduleListRefresh();
    });

    const unsubscribeTyping = subscribe("typing", handleTypingEvent);

    // A customer started waiting for an agent. The app-wide QueueAlertProvider
    // raises the sound and the toast; the inbox's job is to actually SHOW the
    // conversation, otherwise the agent hears the alert and finds a list that
    // does not contain it until they reload.
    //
    // Refetching is what keeps the tab counts and the oldest-wait-first order
    // right, so it is a reload rather than a local insert. Once per handover
    // though: the queue watchdog re-alerts an unclaimed conversation every
    // couple of minutes with the same `escalated_at`, and on a tab that does
    // not list it (My Messages, say) there is no local state to notice the
    // repeat by — so the key is what stops those becoming a refetch loop.
    const unsubscribeQueued = subscribe("conversation_queued", (payload) => {
      const data = (payload ?? {}) as {
        convId?: string;
        escalated_at?: number | string;
      };
      if (!data.convId || !selectedTeamId) return;

      const handoverKey = `${data.convId}:${data.escalated_at ?? ""}`;
      if (refreshedHandoversRef.current.has(handoverKey)) return;
      refreshedHandoversRef.current.add(handoverKey);

      void loadConversations(selectedTeamId, activeTab, statusFilter);
    });

    return () => {
      unsubscribeMessage();
      unsubscribeResolved();
      unsubscribeTyping();
      unsubscribeQueued();
      if (listRefreshTimerRef.current) {
        clearTimeout(listRefreshTimerRef.current);
        listRefreshTimerRef.current = null;
      }
    };
  }, [
    activeTab,
    handleTypingEvent,
    loadConversations,
    loadMessageById,
    selectedTeamId,
    statusFilter,
    subscribe,
  ]);

  useEffect(() => {
    if (!selectedTeamId) {
      setConversations([]);
      setTabCounts({ mine: 0, unassigned: 0, ai: 0, all: 0, social: 0 });
      setSelectedId(null);
      setIsInitialLoading(false);
      setIsTabLoading(false);
      hasLoadedOnceRef.current = false;
      prevTeamIdRef.current = null;
      setError(null);
      return;
    }

    if (prevTeamIdRef.current !== selectedTeamId) {
      hasLoadedOnceRef.current = false;
      prevTeamIdRef.current = selectedTeamId;
    }

    // The status filter is part of the query, not a client-side slice: resolved
    // conversations are not in the default payload at all, so changing it
    // re-fetches.
    void loadConversations(selectedTeamId, activeTab, statusFilter);
    // focusParam: following a second conversation link from within the inbox
    // re-fetches so that conversation is included and selected.
  }, [selectedTeamId, activeTab, statusFilter, focusParam, loadConversations]);

  // Switching view or business returns the phone layout to the list so the
  // user isn't dropped into a stale chat.
  useEffect(() => {
    setMobileShowChat(false);
  }, [activeTab, selectedTeamId]);

  useEffect(() => {
    setMessageDraft("");
    setSendError(null);
    setAttachmentFile(null);
    if (attachmentInputRef.current) {
      attachmentInputRef.current.value = "";
    }
  }, [selectedId]);

  /**
   * Activity timeline for the OPEN conversation only — it is three extra
   * queries, and the list renders ~30 conversations that do not need it.
   *
   * `cancelled` guards the switch-before-it-lands case: clicking through the
   * list quickly would otherwise let a slow response for the previous
   * conversation paint over the current one's timeline.
   */
  useEffect(() => {
    if (!selectedTeamId || !selectedId) {
      setActivityEntries([]);
      return;
    }

    let cancelled = false;
    setActivityLoading(true);

    void fetchConversationTimeline(selectedTeamId, selectedId)
      .then((entries) => {
        if (!cancelled) setActivityEntries(entries);
      })
      .catch(() => {
        // The timeline annotates the conversation; failing to load it must not
        // take the panel (or the thread) down with it.
        if (!cancelled) setActivityEntries([]);
      })
      .finally(() => {
        if (!cancelled) setActivityLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedTeamId, selectedId]);

  const clearAttachment = useCallback(() => {
    setAttachmentFile(null);
    if (attachmentInputRef.current) {
      attachmentInputRef.current.value = "";
    }
  }, []);

  const handleAttachmentChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      if (file.size > MAX_ATTACHMENT_BYTES) {
        setSendError("File must be 10 MB or smaller.");
        event.target.value = "";
        return;
      }

      setAttachmentFile(file);
      if (sendError) setSendError(null);
    },
    [sendError],
  );

  // Sync the active label filter to the `?label=` URL param so the sidebar
  // label rows pre-filter the list. A null param clears the filter.
  useEffect(() => {
    setLabelFilterId(labelParam);
  }, [labelParam]);

  // Drop the active label filter if that label is no longer available (e.g.
  // deleted in Settings, or the team switched to one without it).
  useEffect(() => {
    if (
      labelFilterId &&
      !availableLabels.some((label) => label.id === labelFilterId)
    ) {
      setLabelFilterId(null);
    }
  }, [availableLabels, labelFilterId]);

  // List pipeline: label filter → text search → sort, all client-side over the
  // rows the current status query returned. Status itself is NOT filtered here:
  // it decides which rows are fetched (see loadConversations).
  const visibleConversations = useMemo(() => {
    let list = labelFilterId
      ? conversations.filter((conversation) =>
          conversation.appliedLabels.some(
            (label) => label.id === labelFilterId,
          ),
        )
      : conversations;

    const query = searchQuery.trim().toLowerCase();
    if (query) {
      list = list.filter(
        (conversation) =>
          conversation.name.toLowerCase().includes(query) ||
          conversation.preview.toLowerCase().includes(query),
      );
    }

    // `time` is a relative string, so sort by the last message id ordering as a
    // stable proxy for recency: the source list is already newest-first, so
    // "oldest" simply reverses it.
    if (sortOrder === "oldest") {
      list = [...list].reverse();
    }

    return list;
  }, [conversations, labelFilterId, searchQuery, sortOrder]);

  const activeLabel = labelFilterId
    ? availableLabels.find((label) => label.id === labelFilterId) ?? null
    : null;

  const statusFilterOptions =
    activeTab === "social"
      ? COMMENT_STATUS_FILTERS
      : CONVERSATION_STATUS_FILTERS;
  const activeStatusCaption =
    statusFilterOptions.find(
      (option) => option.value === statusFilter,
    )?.caption ?? "All conversations";

  const activeConversation =
    conversations.find((conversation) => conversation.id === selectedId) ??
    null;
  const isThreadResolved = activeConversation?.status === "resolved";

  /**
   * Messages and status markers in one ordered list, so a "Resolved on …"
   * marker lands after the last message of the round it closed instead of being
   * pinned to the bottom of the thread. Ties go to the message: a CSAT prompt
   * and the resolve that sent it share an instant, and the marker belongs after
   * the message it triggered.
   */
  const timeline = useMemo(() => {
    if (!activeConversation) return [];

    const entries: (
      | { kind: "message"; at: number; order: 0; item: ConversationMessage }
      | { kind: "event"; at: number; order: 1; item: ConversationStatusEvent }
    )[] = [
      ...activeConversation.messages.map(
        (item) =>
          ({
            kind: "message",
            at: new Date(item.createdAtISO).getTime(),
            order: 0,
            item,
          }) as const,
      ),
      ...activeConversation.statusEvents.map(
        (item) =>
          ({
            kind: "event",
            at: new Date(item.createdAtISO).getTime(),
            order: 1,
            item,
          }) as const,
      ),
    ];

    return entries.sort((a, b) => a.at - b.at || a.order - b.order);
  }, [activeConversation]);

  // Who owns the next reply. Nothing is auto-assigned, so a conversation is
  // either finished, the AI's, waiting in the queue for someone to claim, mine,
  // or another agent's — and only the owner can type.
  //
  // 'closed' is checked FIRST because the custody columns outlive the
  // conversation: resolving clears assigned_agent_id and sets assignment_status
  // back to 'none', but leaves ai_enabled false from the claim. That trips the
  // "AI is off, so a human is needed" rule below and made a resolved
  // conversation offer a Claim button — for a conversation nobody can reply to,
  // since resolved is terminal (a customer's next message opens a NEW one, see
  // workers/rc-widget-websocket/utils/supabase.ts).
  //
  // A COMMENT is the exception: it is not claimed. Every agent sees it, any of
  // them may reply, and the reply closes it — so it has its own state, with no
  // Claim, no Release and no AI hand-back (the server refuses those too).
  // The Deployment step's per-channel AI switch. When it is off the worker
  // leaves every conversation on that channel to humans, so an unassigned one
  // is waiting for a claim rather than "AI answering", and the per-conversation
  // AI switch has nothing to switch on. Voice is answered by call, outside it.
  const aiChannelOn =
    !activeConversation ||
    activeConversation.contact.channelBadge === "voice" ||
    aiChannelEnabled[activeConversation.contact.channelBadge] !== false;
  const custody:
    | "closed"
    | "comment"
    | "ai"
    | "ticket"
    | "queued"
    | "mine"
    | "other"
    | null =
    !activeConversation
      ? null
      : activeConversation.status === "resolved"
        ? "closed"
        : activeConversation.kind === "comment"
          ? "comment"
          : activeConversation.assignedAgentId
          ? activeConversation.assignedAgentId === agentId
            ? "mine"
            : "other"
          : // Handover fell back to a ticket and the AI is answering again:
            // not waiting on anyone, but still claimable.
            activeConversation.assignmentStatus === "timeout" &&
              activeConversation.aiEnabled
            ? "ticket"
            : activeConversation.assignmentStatus === "queued" ||
              activeConversation.assignmentStatus === "timeout" ||
              !activeConversation.aiEnabled ||
              !aiChannelOn
            ? "queued"
            : "ai";
  const canReply = custody === "mine" || custody === "comment";

  const lastActiveMessageId =
    activeConversation?.messages.at(-1)?.id ?? null;

  useEffect(() => {
    if (isInitialLoading || !selectedId || !lastActiveMessageId) return;

    const isConversationSwitch = prevSelectedIdRef.current !== selectedId;
    prevSelectedIdRef.current = selectedId;

    scrollMessagesToBottom(isConversationSwitch ? "auto" : "smooth");
  }, [
    isInitialLoading,
    selectedId,
    lastActiveMessageId,
    activeConversation?.userTyping,
    activeConversation?.aiTyping,
    scrollMessagesToBottom,
  ]);

  const handleSendMessage = useCallback(async () => {
    const content = messageDraft.trim();
    if (
      (!content && !attachmentFile) ||
      isSending ||
      // Only the agent who owns the conversation may reply — the worker rejects
      // sends on anything else. Also guards Enter-to-send, not just the button.
      !canReply ||
      !selectedTeamId ||
      !selectedId ||
      !accessToken ||
      !agentId
    ) {
      return;
    }

    setIsSending(true);
    setSendError(null);

    const result = await sendConversationMessage({
      teamId: selectedTeamId,
      accessToken,
      agentId,
      conversationId: selectedId,
      content: content || undefined,
      file: attachmentFile ?? undefined,
    });

    setIsSending(false);

    if (!result.ok) {
      setSendError(result.message);
      return;
    }

    setMessageDraft("");
    clearAttachment();

    if (!result.messageId) {
      setSendError("Message sent, but it could not be loaded. Please refresh.");
      return;
    }

    void loadMessageById(selectedId, result.messageId);
  }, [
    accessToken,
    agentId,
    attachmentFile,
    canReply,
    clearAttachment,
    isSending,
    loadMessageById,
    messageDraft,
    selectedId,
    selectedTeamId,
  ]);

  const updateConversationInState = useCallback(
    (convId: string, patch: Partial<ConversationListItem>) => {
      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === convId
            ? { ...conversation, ...patch }
            : conversation,
        ),
      );
    },
    [],
  );

  // Opening a conversation marks it read: clear the badge locally and stamp
  // conversations.last_read_at so the state survives reloads (shared by the
  // whole team — it's a team-inbox cursor, not a per-agent one).
  useEffect(() => {
    if (!selectedTeamId || !selectedId) return;
    const conversation = conversations.find((c) => c.id === selectedId);
    if (!conversation?.unread) return;

    updateConversationInState(selectedId, { unread: false });
    void markConversationAsRead(selectedTeamId, selectedId);
  }, [
    selectedId,
    selectedTeamId,
    conversations,
    updateConversationInState,
  ]);

  const handleToggleAi = useCallback(
    async (nextAiEnabled: boolean) => {
      if (!selectedTeamId || !selectedId || isTogglingAi) return;

      setIsTogglingAi(true);
      const result = await setConversationAiEnabled(
        selectedTeamId,
        selectedId,
        nextAiEnabled,
      );
      setIsTogglingAi(false);

      if (!result.ok) {
        toast.error(result.message);
        return;
      }

      updateConversationInState(selectedId, {
        aiEnabled: result.aiEnabled,
        assignedAgentId: result.assignedAgentId,
      });

      // Assignment changed, so membership of the assignment-based tabs (My
      // Messages / Unassigned / AI Handled) changed too — refresh the list and
      // counts.
      if (activeTab !== "all") {
        await loadConversations(selectedTeamId, activeTab, statusFilter);
      }
    },
    [
      activeTab,
      isTogglingAi,
      loadConversations,
      selectedId,
      selectedTeamId,
      statusFilter,
      updateConversationInState,
    ],
  );

  const handleClaim = useCallback(async () => {
    if (!selectedTeamId || !selectedId || isClaiming) return;

    setIsClaiming(true);
    const result = await claimConversation(selectedTeamId, selectedId);
    setIsClaiming(false);

    if (!result.ok) {
      toast.error(result.message);
      // A lost race means somebody else owns it now — refresh so the list and
      // the panel stop showing it as claimable.
      if (activeTab !== "all") {
        await loadConversations(selectedTeamId, activeTab, statusFilter);
      }
      return;
    }

    updateConversationInState(selectedId, {
      assignedAgentId: result.agentId,
      assignmentStatus: "assigned",
      aiEnabled: false,
    });
    // The waiting-customer alert is answered — stop the ringing and clear its
    // toast rather than leaving a "claim this" prompt for a conversation this
    // agent now owns. Done locally as well as from the worker's
    // `conversation_unqueued` frame, so the agent who claims never hears
    // another ring waiting for the round trip.
    queueAlert?.silence(selectedId);
    toast.dismiss(queueAlertToastId(selectedId));
    toast.success("You are now handling this conversation.");

    if (activeTab === "all") return;
    if (activeTab === "mine") {
      await loadConversations(selectedTeamId, activeTab, statusFilter);
      return;
    }
    // The chat just left this tab (Unassigned / AI Handled) for My Messages.
    // Follow it there instead of leaving the agent on a list that no longer
    // holds it: the `conversation` param is the same deep link the ticket
    // drawer uses, so My Messages loads with this chat selected.
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", "mine");
    params.set("conversation", selectedId);
    router.replace(`${pathname}?${params.toString()}`);
  }, [
    activeTab,
    isClaiming,
    loadConversations,
    pathname,
    queueAlert,
    router,
    searchParams,
    selectedId,
    selectedTeamId,
    statusFilter,
    updateConversationInState,
  ]);

  const handleRelease = useCallback(async () => {
    if (!selectedTeamId || !selectedId || isReleasing) return;

    setIsReleasing(true);
    const result = await releaseConversation(selectedTeamId, selectedId);
    setIsReleasing(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    updateConversationInState(selectedId, {
      assignedAgentId: null,
      assignmentStatus: "queued",
    });
    toast.success("Released — another agent can now take it.");

    if (activeTab !== "all") {
      await loadConversations(selectedTeamId, activeTab, statusFilter);
    }
  }, [
    activeTab,
    isReleasing,
    loadConversations,
    selectedId,
    selectedTeamId,
    statusFilter,
    updateConversationInState,
  ]);

  const handleResolve = useCallback(async () => {
    if (!selectedTeamId || !selectedId || isResolving) return;

    setIsResolving(true);
    const result = await resolveConversation(selectedTeamId, selectedId);
    setIsResolving(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    // On phones, drop back to the list — under every filter but "Resolved" the
    // chat has just left it.
    setMobileShowChat(false);

    // Reload under the active status filter: the chat drops out of the live
    // views and appears under "Resolved". Also refreshes the tab counts.
    await loadConversations(selectedTeamId, activeTab, statusFilter);
  }, [
    activeTab,
    isResolving,
    loadConversations,
    selectedId,
    selectedTeamId,
    statusFilter,
  ]);

  const handleApplyLabel = useCallback(
    async (label: ConversationAppliedLabel) => {
      if (!selectedTeamId || !selectedId || labelBusy) return;

      setLabelBusy(true);
      const result = await applyLabelToConversation(
        selectedTeamId,
        selectedId,
        label.id,
      );
      setLabelBusy(false);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      setConversations((prev) =>
        prev.map((conversation) => {
          if (conversation.id !== selectedId) return conversation;
          if (conversation.appliedLabels.some((l) => l.id === label.id)) {
            return conversation;
          }
          return {
            ...conversation,
            appliedLabels: [...conversation.appliedLabels, label],
            contact: {
              ...conversation.contact,
              labels: [...conversation.contact.labels, label.name],
            },
          };
        }),
      );
      setLabelPickerOpen(false);
    },
    [labelBusy, selectedId, selectedTeamId],
  );

  const handleRemoveLabel = useCallback(
    async (labelId: string) => {
      if (!selectedTeamId || !selectedId || labelBusy) return;

      setLabelBusy(true);
      const result = await removeLabelFromConversation(
        selectedTeamId,
        selectedId,
        labelId,
      );
      setLabelBusy(false);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      setConversations((prev) =>
        prev.map((conversation) => {
          if (conversation.id !== selectedId) return conversation;
          const removed = conversation.appliedLabels.find(
            (l) => l.id === labelId,
          );
          return {
            ...conversation,
            appliedLabels: conversation.appliedLabels.filter(
              (l) => l.id !== labelId,
            ),
            contact: {
              ...conversation.contact,
              labels: conversation.contact.labels.filter(
                (name) => name !== removed?.name,
              ),
            },
          };
        }),
      );
    },
    [labelBusy, selectedId, selectedTeamId],
  );

  // Templates: lazily load this team's canned responses the first time the menu
  // is opened, then insert the chosen response into the composer draft.
  const handleTemplatesOpenChange = useCallback(
    (open: boolean) => {
      if (!open || cannedLoaded || cannedLoading || !selectedTeamId) return;

      setCannedLoading(true);
      void fetchCannedResponsesPageData(selectedTeamId)
        .then((result) => {
          if ("responses" in result) {
            setCannedResponses(
              result.responses.filter((response) => response.isActive),
            );
          }
          setCannedLoaded(true);
        })
        .finally(() => setCannedLoading(false));
    },
    [cannedLoaded, cannedLoading, selectedTeamId],
  );

  const handleQuestionnairesOpenChange = useCallback(
    (open: boolean) => {
      if (!open || !selectedTeamId) return;
      setQuestionnairesLoading(true);
      void fetchSendableQuestionnaires(selectedTeamId)
        .then((result) => {
          if (result.ok) {
            setSendableQuestionnaires(result.questionnaires);
            setQuestionnairesNotice(null);
          } else {
            setSendableQuestionnaires([]);
            setQuestionnairesNotice(result.message);
          }
        })
        .finally(() => setQuestionnairesLoading(false));
    },
    [selectedTeamId],
  );

  // Send a questionnaire as a personal link. The server creates the link and
  // the wording; the message then goes out exactly like a typed reply (the
  // worker enforces that only the owner may reply), and the outcome is
  // recorded so "sent" only counts messages that really went out.
  const handleSendQuestionnaire = useCallback(
    async (questionnaireId: string) => {
      if (
        isSending ||
        custody !== "mine" ||
        !selectedTeamId ||
        !selectedId ||
        !accessToken ||
        !agentId
      ) {
        return;
      }

      setIsSending(true);
      setSendError(null);

      const prepared = await prepareChatQuestionnaire(
        selectedTeamId,
        selectedId,
        questionnaireId,
      );
      if (!prepared.ok) {
        setIsSending(false);
        setSendError(prepared.message);
        return;
      }

      const result = await sendConversationMessage({
        teamId: selectedTeamId,
        accessToken,
        agentId,
        conversationId: selectedId,
        content: prepared.message,
      });

      setIsSending(false);

      if (!result.ok) {
        void failChatQuestionnaire(
          selectedTeamId,
          prepared.invitationId,
          result.message,
        );
        setSendError(result.message);
        return;
      }

      void confirmChatQuestionnaireSent(selectedTeamId, prepared.invitationId);
      toast.success("Questionnaire sent.");
      if (result.messageId) {
        void loadMessageById(selectedId, result.messageId);
      }
    },
    [
      accessToken,
      agentId,
      custody,
      isSending,
      loadMessageById,
      selectedId,
      selectedTeamId,
    ],
  );

  const insertIntoComposer = useCallback((text: string) => {
    setMessageDraft((current) => {
      if (!current.trim()) return text;
      const needsSpace = !current.endsWith(" ") && !current.endsWith("\n");
      return `${current}${needsSpace ? " " : ""}${text}`;
    });
    setSendError(null);
  }, []);

  // AI assist: ask the assistant-chat endpoint to draft a reply to the last
  // inbound (customer) message, then drop the suggestion into the composer for
  // the agent to edit and send. Best-effort with a loading state.
  const handleAiAssist = useCallback(async () => {
    if (!activeConversation || isDrafting) return;

    const lastInbound = [...activeConversation.messages]
      .reverse()
      .find((message) => message.direction === "in" && message.text.trim());

    if (!lastInbound) {
      setSendError("No customer message to draft a reply for yet.");
      return;
    }

    // Recent turns for context (most recent last), mapped to the answer
    // engine's role shape: inbound (customer) → user, outbound (agent/AI) →
    // assistant. Internal notes are excluded.
    const history = activeConversation.messages
      .filter((message) => message.text.trim())
      .map((message) => ({
        role: message.direction === "in" ? ("user" as const) : ("assistant" as const),
        content: message.text.trim(),
      }))
      .slice(-10);

    setIsDrafting(true);
    setSendError(null);
    try {
      const res = await fetch("/api/ai/draft-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConversation.id,
          message: lastInbound.text.trim(),
          history,
        }),
      });
      const data = (await res.json()) as { reply?: string; error?: string };
      if (data.reply) {
        insertIntoComposer(data.reply.trim());
      } else {
        setSendError(
          data.error ?? "Could not draft a reply right now. Please try again.",
        );
      }
    } catch {
      setSendError("Could not draft a reply right now. Please try again.");
    } finally {
      setIsDrafting(false);
    }
  }, [activeConversation, insertIntoComposer, isDrafting]);

  // Edit contact: prefill the dialog from the on-screen conversation contact.
  // A verified contact never opens the dialog — its details are the tenant's
  // server-vouched ones, and saveConversationContact rejects the write anyway.
  const openEditContact = useCallback(() => {
    if (!activeConversation) return;
    if (activeConversation.verified) {
      toast.error(
        "Verified customer — these details come from your website and can't be edited here.",
      );
      return;
    }
    setContactDraft({
      name: activeConversation.name,
      email:
        activeConversation.contact.email === "—"
          ? ""
          : activeConversation.contact.email,
      phone:
        activeConversation.contact.phone === "—"
          ? ""
          : activeConversation.contact.phone,
    });
    setEditContactOpen(true);
  }, [activeConversation]);

  const handleSaveContact = useCallback(async () => {
    if (!selectedTeamId || !selectedId || isSavingContact) return;

    setIsSavingContact(true);
    const result = await saveConversationContact(selectedTeamId, selectedId, {
      name: contactDraft.name,
      email: contactDraft.email,
      phone: contactDraft.phone,
    });
    setIsSavingContact(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    const displayName = result.name ?? "Unknown";
    updateConversationInState(selectedId, {
      name: displayName,
      initials: getInitials(displayName),
      verified: result.verified,
      contact: {
        ...(activeConversation?.contact ?? {
          email: "—",
          phone: "—",
          country: null,
          device: null,
          channel: "",
          channelBadge: "web",
          labels: [],
          csat: 0,
          stats: { chats: 0, calls: 0, avgResp: "—" },
          quickReplies: [],
          voiceActive: false,
        }),
        email: result.email ?? "—",
        phone: result.phone ?? "—",
      },
    });
    setEditContactOpen(false);
    toast.success("Contact saved.");
  }, [
    activeConversation,
    contactDraft,
    isSavingContact,
    selectedId,
    selectedTeamId,
    updateConversationInState,
  ]);

  if (!selectedTeamId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-14 text-center">
        <Building2 className="size-10 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium text-foreground">No team selected</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Select a business from the header to view conversations.
        </p>
      </div>
    );
  }

  if (isInitialLoading) {
    return <ConversationsSkeleton />;
  }

  if (error && conversations.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <Alert variant="destructive" className="max-w-md">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  // Pane 1: Conversation list
  const listPane = (
    <>
      <header className="shrink-0">
        <div className="px-4 pb-2 pt-4">
          <div className="mb-1 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              {VIEW_LABELS[activeTab]}
              <Badge
                variant="secondary"
                className="bg-muted text-muted-foreground"
              >
                {tabCounts[activeTab]}
              </Badge>
            </h2>
            <div className="flex gap-1">
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Filter"
                        className={cn(
                          statusFilter !== defaultStatusFilter &&
                            "text-primary",
                        )}
                      >
                        <SlidersHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Filter</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Filter by status</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={statusFilter}
                    onValueChange={(value) =>
                      setStatusOverride({
                        tab: activeTab,
                        value: value as ConversationStatusFilter,
                      })
                    }
                  >
                    {statusFilterOptions.map((option) => (
                      <DropdownMenuRadioItem
                        key={option.value}
                        value={option.value}
                      >
                        {option.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label="Sort">
                        <ArrowUpDown />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Sort</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={sortOrder}
                    onValueChange={(value) =>
                      setSortOrder(value as "newest" | "oldest")
                    }
                  >
                    <DropdownMenuRadioItem value="newest">
                      Newest first
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="oldest">
                      Oldest first
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          {/* Three states, not two. A user who is not a live agent for this
              business holds no presence socket by design, so "reconnecting"
              would be a permanent lie — they simply get the list without live
              pushes. Only a socket that was meant to be up counts as down. */}
          <p
            className="flex items-center gap-1.5 text-xs text-muted-foreground"
            title={
              !isLiveEnabled
                ? "Live updates are off — you are not a live agent for this business"
                : isConnected
                  ? "Live updates connected"
                  : "Live updates disconnected — reconnecting"
            }
          >
            <span
              aria-hidden
              className={cn(
                "inline-block size-1.5 shrink-0 rounded-full",
                // Plain token, no /opacity modifier: --muted-foreground is a
                // var() chain, which Tailwind's opacity modifier resolves to
                // transparent. Matches the offline dot in agent-availability.
                !isLiveEnabled
                  ? "bg-muted-foreground"
                  : isConnected
                    ? "bg-green-500"
                    : "animate-pulse bg-red-500",
              )}
            />
            {isConnected || !isLiveEnabled
              ? activeStatusCaption
              : "Reconnecting…"}
          </p>
        </div>

        {searchOpen && (
          <div className="relative px-4 pb-2">
            <Search className="pointer-events-none absolute left-6 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by name or message…"
              className="h-8 pl-7 text-sm"
              aria-label="Search conversations"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-6 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        )}

        {/* The Mine / Unassigned / AI / All filter lives in the sidebar nav
                (via the `view` query param); the pane heading above reflects
                the active view. This row only surfaces an active label filter. */}
        {activeLabel && (
          <div className="flex items-center gap-2 px-4 pb-2">
            <span className="text-xs text-muted-foreground">Filtered by</span>
            <LabelChip label={activeLabel} />
          </div>
        )}

        <Separator />
      </header>
      <ScrollArea
        className={cn(
          "relative h-0 min-h-0 flex-1",
          // Radix wraps the content in a display:table div that grows to the
          // widest nowrap child, so a long preview widened every row, pushed
          // the timestamp out of view and made the pane jump while dragging.
          "[&_[data-slot=scroll-area-viewport]>div]:!block",
          isTabLoading && "pointer-events-none opacity-60",
        )}
      >
        {visibleConversations.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            {conversations.length === 0
              ? statusFilter === "any"
                ? "No conversations"
                : "No open conversations"
              : "No conversations match this label"}
          </div>
        ) : (
          visibleConversations.map((conv) => {
            const isActive = conv.id === selectedId;
            return (
              <Button
                key={conv.id}
                variant="ghost"
                onClick={() => {
                  setSelectedId(conv.id);
                  setMobileShowChat(true);
                }}
                className={cn(
                  // Surface tints, NOT bg-accent: in this theme `accent` is the
                  // solid brand blue (tailwind.config.ts → --accent-color), and
                  // the row's own children set text-foreground /
                  // text-muted-foreground, so a blue fill leaves dark text on
                  // dark blue. bg-accent/60 was also a no-op — Tailwind cannot
                  // apply an opacity modifier to a plain CSS variable.
                  "h-auto w-full min-w-0 justify-start overflow-hidden rounded-none border-b border-border/50 border-l-2 px-4 py-3 text-left hover:bg-surface-hover",
                  isActive
                    ? "border-l-primary bg-surface-active hover:bg-surface-active"
                    : "border-l-transparent",
                )}
              >
                <div className="w-full min-w-0">
                  <div className="mb-0.5 flex items-center justify-between gap-2">
                    {/* min-w-0 + truncate: the timestamp is now a date on older
                        chats, so a long visitor name has to give way rather
                        than push it off the row. */}
                    <span className="flex min-w-0 items-center gap-1 text-sm font-semibold text-foreground">
                      <span className="truncate">{conv.name}</span>
                      {conv.verified && (
                        <BadgeCheck
                          className="size-3.5 shrink-0 text-primary"
                          aria-label="Verified customer"
                        />
                      )}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimestamp(conv.activityAtISO)}
                    </span>
                  </div>
                  <p className="truncate text-sm text-muted-foreground">
                    <ConversationPreviewText
                      preview={conv.preview}
                      userTyping={conv.userTyping}
                      aiTyping={conv.aiTyping}
                    />
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    {conv.channels.map((ch) => (
                      <ChannelBadge key={ch} channel={ch} />
                    ))}
                    {conv.status === "resolved" && <ResolvedBadge />}
                    {/* Nobody is waiting on a resolved conversation, whatever
                        the custody columns still say — resolving does not reset
                        assignment_status, so one resolved straight out of the
                        queue keeps 'queued' forever. */}
                    {conv.status !== "resolved" &&
                      !conv.assignedAgentId &&
                      (conv.assignmentStatus === "timeout" && conv.aiEnabled ? (
                        <TicketBadge />
                      ) : conv.assignmentStatus === "queued" ||
                        conv.assignmentStatus === "timeout" ? (
                        <WaitingBadge since={conv.waitingSince} />
                      ) : null)}
                    {conv.unread && (
                      <span className="ml-auto size-1.5 shrink-0 rounded-full bg-primary" />
                    )}
                  </div>
                </div>
              </Button>
            );
          })
        )}
      </ScrollArea>
    </>
  );

  // Pane 2: Chat window
  const chatPane = !activeConversation ? (
    <EmptyConversationPane />
  ) : (
    <>
      <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {isMobile ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Back to conversations"
              className="shrink-0"
              onClick={() => setMobileShowChat(false)}
            >
              <ArrowLeft className="size-4" />
            </Button>
          ) : null}
          <ConvAvatar initials={activeConversation.initials} />
          <div>
            <div className="flex items-center text-sm font-semibold text-foreground">
              {activeConversation.name}
              {activeConversation.verified && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <BadgeCheck
                      className="ml-1 size-4 shrink-0 text-primary"
                      aria-label="Verified customer"
                    />
                  </TooltipTrigger>
                  <TooltipContent>
                    Verified customer (identity confirmed by your website)
                  </TooltipContent>
                </Tooltip>
              )}
              {activeConversation.online && (
                <span className="ml-1.5 inline-block size-1.5 rounded-full bg-green-600" />
              )}
            </div>
            <p className="mt-px flex items-center gap-1.5 text-sm text-muted-foreground">
              {activeConversation.kind !== "message" && (
                <Badge variant="secondary" className="rounded-full px-2 py-0 text-[11px]">
                  {activeConversation.kind === "story" ? "Story" : "Comment"}
                </Badge>
              )}
              {activeConversation.statusLine}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isXl && !contactPanelOpen && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Show contact details"
                  onClick={toggleContactPanel}
                >
                  <PanelRightOpen className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Show contact details</TooltipContent>
            </Tooltip>
          )}
          {/* Everything that is not the main job of this header lives in one
              menu, so the bar carries just the thing an agent does most:
              resolve. Call and Mute are listed but off,
              each with its reason, rather than sitting in the bar as dead
              icons. */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="More actions">
                    <MoreVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>More actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={() => setSearchOpen((open) => !open)}>
                <Search className="size-3.5" />
                {searchOpen ? "Hide conversation search" : "Search conversations"}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeConversation}
                onSelect={() => setLabelPickerOpen(true)}
              >
                <Tag className="size-3.5" />
                Apply a label
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled>
                <Phone className="size-3.5" />
                Call (needs phone provider)
              </DropdownMenuItem>
              <DropdownMenuItem disabled>
                <VolumeX className="size-3.5" />
                Mute (coming soon)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {isThreadResolved ? (
            <ResolvedBadge />
          ) : (
            <Button
              size="sm"
              className="gap-1.5 px-4"
              onClick={() => void handleResolve()}
              disabled={isResolving || !selectedId}
            >
              <Check className="size-3.5" />
              {isResolving ? "Resolving…" : "Resolve"}
            </Button>
          )}
        </div>
      </header>

      {/* Always-reachable labels strip (the contact panel that also
                  shows labels is hidden below the xl breakpoint, so this is the
                  primary place to view/apply labels on most screens). */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/20 px-5 py-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Labels
        </span>
        {activeConversation.appliedLabels.map((label) => (
          <LabelChip
            key={label.id}
            label={label}
            removeDisabled={labelBusy}
            onRemove={() => void handleRemoveLabel(label.id)}
          />
        ))}
        {activeConversation.appliedLabels.length === 0 && (
          <span className="text-xs text-muted-foreground">
            No labels applied
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="ml-1 gap-1"
          disabled={labelBusy}
          onClick={() => setLabelPickerOpen(true)}
        >
          <Plus className="size-3" />
          Apply a label
        </Button>
      </div>

      <div ref={messagesScrollAreaRef} className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3.5 p-5">
            {/* Keyed on the messages, not the timeline: a conversation can be
                closed without ever carrying a message (the inbox lists a few),
                and that thread should still say so above its marker. */}
            {activeConversation.kind !== "message" && activeConversation.post && (
              <ConversationPostCard
                kind={activeConversation.kind}
                post={activeConversation.post}
              />
            )}
            {activeConversation.messages.length === 0 && (
              <div className="py-8 text-center text-sm text-muted-foreground">
                No messages yet
              </div>
            )}
            {timeline.map((entry) => {
                if (entry.kind === "event") {
                  return (
                    <ConversationStatusMarker
                      key={`status-${entry.item.id}`}
                      event={entry.item}
                    />
                  );
                }

                const msg = entry.item;
                return msg.direction === "in" ? (
                  <div
                    key={msg.id}
                    data-message-id={msg.id}
                    className="flex max-w-[72%] gap-2"
                  >
                    <ConvAvatar
                      initials={msg.avatar ?? activeConversation.initials}
                      size="sm"
                    />
                    <div>
                      <Card className="rounded-[14px] rounded-bl-[4px] border bg-card px-3.5 py-2.5 shadow-none">
                        <MessageContent
                          text={msg.text}
                          tone="in"
                          className="text-foreground"
                        />
                        {msg.attachments.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {msg.attachments.map((attachment) => (
                              <div
                                key={attachment.id}
                                className="flex items-center gap-1.5 text-xs text-muted-foreground"
                              >
                                <Paperclip className="size-3" />
                                <span className="truncate">
                                  {attachment.fileName}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {msg.voiceRecording && selectedTeamId && (
                          <VoiceRecordingPlayer
                            teamId={selectedTeamId}
                            conversationId={activeConversation.id}
                            messageId={msg.id}
                            recording={msg.voiceRecording}
                          />
                        )}
                      </Card>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatTimestamp(msg.createdAtISO)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div
                    key={msg.id}
                    data-message-id={msg.id}
                    className="flex max-w-[72%] flex-row-reverse gap-2 self-end"
                  >
                    <div>
                      <Card
                        className={cn(
                          "rounded-[14px] rounded-br-[4px] px-3.5 py-2.5 shadow-none",
                          // Typed in the provider's own app: outlined, so it
                          // never reads as something sent from ReplyCleverly.
                          msg.fromNativeApp
                            ? "border bg-muted text-foreground"
                            : "border-0 bg-primary text-primary-foreground",
                        )}
                      >
                        <MessageContent
                          text={msg.text}
                          tone={msg.fromNativeApp ? "in" : "out"}
                          className="font-medium"
                        />
                        {msg.attachments.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {msg.attachments.map((attachment) => (
                              <div
                                key={attachment.id}
                                className="flex items-center gap-1.5 text-xs text-primary-foreground/80"
                              >
                                <Paperclip className="size-3" />
                                <span className="truncate">
                                  {attachment.fileName}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {msg.voiceRecording && selectedTeamId && (
                          <VoiceRecordingPlayer
                            teamId={selectedTeamId}
                            conversationId={activeConversation.id}
                            messageId={msg.id}
                            recording={msg.voiceRecording}
                          />
                        )}
                      </Card>
                      <div className="mt-1">
                        <div className="flex flex-col items-end">
                          {/* The customer's like/dislike on this AI reply
                              (messages.rating), when the widget's per-message
                              feedback is enabled. Read-only here. */}
                          {msg.rating === 1 || msg.rating === -1 ? (
                            <span
                              className={cn(
                                "mb-0.5 inline-flex items-center gap-1 text-xs",
                                msg.rating === 1
                                  ? "text-emerald-600"
                                  : "text-destructive",
                              )}
                              title={
                                msg.rating === 1
                                  ? "The customer marked this reply helpful"
                                  : "The customer marked this reply unhelpful"
                              }
                            >
                              {msg.rating === 1 ? (
                                <ThumbsUp className="size-3" />
                              ) : (
                                <ThumbsDown className="size-3" />
                              )}
                              {msg.rating === 1 ? "Helpful" : "Not helpful"}
                            </span>
                          ) : null}
                          <OutboundSenderLabel
                            message={msg}
                            channelLabel={getChannelLabel(
                              activeConversation.contact.channelBadge,
                            )}
                          />
                          {/* {msg.aiResponse && msg.sender.isBot && (
                                    <Badge
                                      variant="secondary"
                                      className="mb-0.5 gap-1 bg-primary/10 text-xs text-primary"
                                    >
                                      AI · {msg.aiResponse}
                                    </Badge>
                                  )} */}
                        </div>
                        <p className="text-right text-xs text-muted-foreground">
                          {formatTimestamp(msg.createdAtISO)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
            })}

            {activeConversation.userTyping && (
              <div className="flex max-w-[72%] gap-2">
                <ConvAvatar initials={activeConversation.initials} size="sm" />
                <Card className="rounded-[14px] rounded-bl-[4px] border bg-card px-3.5 py-2.5 shadow-none">
                  <TypingDots />
                </Card>
              </div>
            )}

            {activeConversation.aiTyping && (
              <div className="ml-9 flex items-center gap-2 self-start">
                <span className="text-xs text-muted-foreground">
                  AI is typing
                </span>
                <TypingDots />
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      <footer className="shrink-0 border-t border-border px-4 py-3">
        <input
          ref={attachmentInputRef}
          type="file"
          className="hidden"
          aria-label="Attach file"
          onChange={handleAttachmentChange}
          disabled={isSending}
        />
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            type="button"
            className="border-primary/25 text-primary hover:bg-primary/5"
            disabled={isDrafting || isSending}
            onClick={() => void handleAiAssist()}
          >
            <Sparkles />
            {isDrafting ? "Drafting…" : "AI assist"}
          </Button>
          <DropdownMenu onOpenChange={handleTemplatesOpenChange}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="xs" type="button">
                <LayoutTemplate />
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-72 w-72 overflow-y-auto"
            >
              <DropdownMenuLabel>Canned responses</DropdownMenuLabel>
              {cannedLoading ? (
                <div className="px-2 py-2 text-xs text-muted-foreground">
                  Loading…
                </div>
              ) : cannedResponses.length === 0 ? (
                <div className="px-2 py-2 text-xs text-muted-foreground">
                  No canned responses yet — add them in Settings → Canned
                  responses.
                </div>
              ) : (
                cannedResponses.map((response) => (
                  <DropdownMenuItem
                    key={response.id}
                    className="flex flex-col items-start gap-0.5"
                    onSelect={() => insertIntoComposer(response.content)}
                  >
                    <span className="text-xs font-semibold">
                      {response.shortcut} · {response.title}
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {response.content}
                    </span>
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Personal questionnaire link, tied to this conversation. Only
              for the owner of a chat: comments are public, and anyone else
              can't reply at all. */}
          {custody === "mine" && activeConversation.kind === "message" && (
            <DropdownMenu onOpenChange={handleQuestionnairesOpenChange}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="xs"
                  type="button"
                  disabled={isSending}
                >
                  <ClipboardList />
                  Questionnaire
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-72 w-72 overflow-y-auto"
              >
                <DropdownMenuLabel>Send a questionnaire</DropdownMenuLabel>
                {questionnairesLoading ? (
                  <div className="px-2 py-2 text-xs text-muted-foreground">
                    Loading…
                  </div>
                ) : questionnairesNotice ? (
                  <div className="px-2 py-2 text-xs text-muted-foreground">
                    {questionnairesNotice}
                  </div>
                ) : sendableQuestionnaires.length === 0 ? (
                  <div className="px-2 py-2 text-xs text-muted-foreground">
                    No published questionnaires. Publish one in
                    Questionnaires first.
                  </div>
                ) : (
                  sendableQuestionnaires.map((questionnaire) => (
                    <DropdownMenuItem
                      key={questionnaire.id}
                      onSelect={() =>
                        void handleSendQuestionnaire(questionnaire.id)
                      }
                    >
                      <span className="truncate text-xs">
                        {questionnaire.title}
                      </span>
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="outline"
            size="xs"
            type="button"
            disabled={isSending}
            onClick={() => attachmentInputRef.current?.click()}
          >
            <Paperclip />
            Attach
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="xs" type="button">
                <Smile />
                Emoji
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto">
              <div className="grid grid-cols-6 gap-0.5 p-1">
                {COMPOSER_EMOJI.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`Insert ${emoji}`}
                    onClick={() => insertIntoComposer(emoji)}
                    className="rounded-md p-1 text-lg leading-none hover:bg-surface-hover"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="ml-auto flex items-center gap-2">
            {custody === "closed" && (
              <span className="text-xs text-muted-foreground">
                Resolved — a new message from the customer starts a new
                conversation
              </span>
            )}
            {custody === "comment" && (
              <span className="text-xs text-muted-foreground">
                Your reply is posted publicly under the comment, then this
                conversation is resolved
              </span>
            )}
            {(custody === "queued" || custody === "ticket") && (
              <>
                <span className="text-xs text-muted-foreground">
                  {custody === "ticket"
                    ? "Ticket raised — AI is answering"
                    : "Waiting for an agent"}
                </span>
                {!aiChannelOn && <AiChannelOffSwitch />}
                <Button
                  size="sm"
                  disabled={isClaiming}
                  onClick={() => void handleClaim()}
                >
                  {isClaiming ? "Claiming…" : "Claim"}
                </Button>
              </>
            )}
            {custody === "mine" && (
              <>
                {/* The two ways to give up this conversation, and they hand it
                    to different owners — "Release to Team" puts it back in the
                    waiting queue for another AGENT (the AI stays off and the
                    customer waits), the toggle gives it back to the AI. Both
                    say so in a tooltip — "Release" and "Hand back" read as
                    near-synonyms, and the difference (who answers next, and
                    whether a wait timer is running) is not in either label. */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isReleasing}
                      onClick={() => void handleRelease()}
                    >
                      {isReleasing ? "Releasing…" : "Release to Team"}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    Puts this conversation back in the waiting queue so another
                    agent can take it. The AI stays off, so nobody replies until
                    someone claims it.
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="flex items-center gap-2 rounded-full border border-border bg-surface-input px-2.5 py-1">
                      <Switch
                        id="ai-toggle"
                        checked={activeConversation.aiEnabled}
                        disabled={isTogglingAi || !aiChannelOn}
                        onCheckedChange={(next) => void handleToggleAi(next)}
                        // The default unchecked track is bg-input (#f8fafc),
                        // which on this near-white composer is invisible —
                        // the control read as an unlabelled gap. A solid
                        // muted-foreground track carries its own contrast in
                        // both themes (dark gray on light, light gray on dark)
                        // against the white thumb.
                        className="data-[state=unchecked]:border-transparent data-[state=unchecked]:bg-muted-foreground/40"
                      />
                      <Label
                        htmlFor="ai-toggle"
                        className="cursor-pointer text-sm text-foreground"
                      >
                        Hand back to AI
                      </Label>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    {aiChannelOn
                      ? "Returns this conversation to the AI, which answers the customer’s next message. They can still ask for a human again."
                      : AI_CHANNEL_DISABLED_MESSAGE}
                  </TooltipContent>
                </Tooltip>
              </>
            )}
            {custody === "other" && (
              <span className="text-xs text-muted-foreground">
                Another agent is handling this conversation
              </span>
            )}
            {custody === "ai" && (
              // Same pill as the hand-back control above so the toggle reads as
              // one switch with two states, in the same spot, whoever holds the
              // conversation.
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-2 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-1">
                    <Switch
                      id="ai-toggle"
                      checked
                      disabled={isTogglingAi}
                      onCheckedChange={(next) => void handleToggleAi(next)}
                    />
                    <Label
                      htmlFor="ai-toggle"
                      className="cursor-pointer text-sm font-medium text-primary"
                    >
                      AI Responding
                    </Label>
                  </div>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  The AI is answering this customer. Switch it off to take the
                  conversation over yourself.
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
        {sendError && (
          <p className="mb-2 text-xs text-destructive">{sendError}</p>
        )}
        {attachmentFile && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5">
            <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">
              {attachmentFile.name}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Remove attachment"
              disabled={isSending}
              onClick={clearAttachment}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            className="min-h-10 max-h-[100px] resize-none rounded-lg py-2.5"
            placeholder={
              custody === "closed"
                ? "This conversation is resolved — a customer reply starts a new one…"
                : custody === "comment"
                  ? "Write a public reply to this comment — it resolves the conversation…"
                  : custody === "mine"
                  ? "Type your reply — AI is paused while you own this conversation…"
                  : custody === "ticket"
                    ? "A ticket is open and the AI is answering — claim this conversation to reply yourself…"
                  : custody === "queued"
                    ? "Waiting for an agent — claim this conversation to reply…"
                    : custody === "other"
                      ? "Another agent is handling this conversation…"
                      : "AI is answering this conversation — switch off AI Responding to reply yourself…"
            }
            rows={1}
            value={messageDraft}
            onChange={(event) => {
              setMessageDraft(event.target.value);
              if (sendError) setSendError(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              void handleSendMessage();
            }}
            disabled={isSending}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0}>
                <Button
                  size="icon-lg"
                  className={cn(
                    "shrink-0 rounded-lg",
                    !canReply && "pointer-events-none",
                  )}
                  onClick={() => void handleSendMessage()}
                  disabled={
                    isSending ||
                    !canReply ||
                    (messageDraft.trim().length === 0 && !attachmentFile)
                  }
                >
                  <Send className="size-4" />
                  <span className="sr-only">Send message</span>
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {custody === "closed"
                ? "This conversation is resolved"
                : custody === "comment"
                  ? "Post public reply and resolve"
                  : custody === "mine"
                  ? "Send"
                  : custody === "queued" || custody === "ticket"
                    ? "Claim this conversation to reply"
                    : custody === "other"
                      ? "Another agent is handling this conversation"
                      : "AI is responding — switch off AI Responding to reply"}
            </TooltipContent>
          </Tooltip>
        </div>
      </footer>
    </>
  );

  // Pane 3: Contact panel
  const contactPane = (
    <>
      <header className="flex shrink-0 items-center justify-between border-b border-border bg-muted/30 px-4 py-3.5">
        <span className="text-sm font-bold text-foreground">
          Contact details
        </span>
        <div className="flex items-center gap-1">
        {activeConversation && (
          <Tooltip>
            {/* A disabled button emits no pointer events, so the trigger has to
                be the wrapper — otherwise the agent sees a dead pencil and no
                explanation of why it is off. */}
            <TooltipTrigger asChild>
              <span
                className="inline-flex"
                tabIndex={activeConversation.verified ? 0 : -1}
              >
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Edit contact"
                  onClick={openEditContact}
                  disabled={activeConversation.verified}
                >
                  <Pencil />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {activeConversation.verified
                ? "Verified customer — these details come from your website and can't be edited here."
                : "Edit contact"}
            </TooltipContent>
          </Tooltip>
        )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Hide contact details"
                onClick={toggleContactPanel}
              >
                <PanelRightClose />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Hide contact details</TooltipContent>
          </Tooltip>
        </div>
      </header>

      <ScrollArea className="h-0 min-h-0 flex-1">
        {!activeConversation ? (
          <div className="flex h-full items-center justify-center px-4 py-8 text-center text-sm text-muted-foreground">
            Select a conversation to view contact details
          </div>
        ) : (
          (() => {
            const { contact } = activeConversation;
            return (
              <>
                <div className="border-b border-border px-4 py-3.5">
                  <div className="mb-4 flex items-center gap-2.5">
                    <ConvAvatar
                      initials={activeConversation.initials}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-sm font-semibold text-foreground">
                        <span className="truncate">
                          {activeConversation.name}
                        </span>
                        {activeConversation.verified && (
                          <BadgeCheck
                            className="size-4 shrink-0 text-primary"
                            aria-label="Verified customer"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* One row per detail, each with its own copy affordance —
                      an agent's most common action here is pasting the
                      address or number somewhere else. */}
                  <div className="space-y-3">
                    <DetailRow label="Email">
                      <CopyableValue value={contact.email} label="Email" />
                    </DetailRow>
                    <DetailRow label="Phone">
                      <CopyableValue value={contact.phone} label="Phone" />
                    </DetailRow>
                    {contact.country && (
                      <DetailRow label="Country">
                        <p className="flex items-center gap-1.5 text-sm text-foreground">
                          <span aria-hidden>{contact.country.flag}</span>
                          <span>{contact.country.name}</span>
                        </p>
                      </DetailRow>
                    )}
                    {contact.device && (
                      <DetailRow label="Device">
                        <DeviceLine device={contact.device} />
                      </DetailRow>
                    )}
                  </div>
                </div>

                {canCreateTickets && (
                  <div className="border-b border-border px-4 py-3.5">
                    {/* A disabled button emits no pointer events, so the
                        tooltip trigger goes on a wrapping span. */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          className="block"
                          tabIndex={ticketsBlockedReason ? 0 : undefined}
                        >
                          <Button
                            size="sm"
                            className="w-full"
                            disabled={Boolean(ticketsBlockedReason)}
                            onClick={() => setCreateTicketOpen(true)}
                          >
                            <Ticket />
                            Create ticket
                          </Button>
                        </span>
                      </TooltipTrigger>
                      {ticketsBlockedReason && (
                        <TooltipContent className="max-w-xs">
                          {ticketsBlockedReason}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </div>
                )}

                <div className="border-b border-border px-4 py-3.5">
                  <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Channel
                  </Label>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <ChannelBadge channel={contact.channelBadge} />
                    <span className="text-sm text-muted-foreground">
                      {contact.channel}
                    </span>
                  </div>
                  {contact.voiceActive && (
                    <Alert className="mt-2 border-red-200 bg-red-50 py-2 dark:border-red-900 dark:bg-red-950/50">
                      <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
                      <AlertDescription className="text-sm text-red-700 dark:text-red-300">
                        AI voice active on this line
                      </AlertDescription>
                    </Alert>
                  )}
                </div>

                <div className="border-b border-border px-4 py-3.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Labels
                    </Label>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Add label"
                      disabled={labelBusy}
                      onClick={() => setLabelPickerOpen(true)}
                    >
                      <Plus />
                    </Button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {activeConversation.appliedLabels.length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        No labels applied
                      </span>
                    ) : (
                      activeConversation.appliedLabels.map((label) => (
                        <LabelChip
                          key={label.id}
                          label={label}
                          removeDisabled={labelBusy}
                          onRemove={() => void handleRemoveLabel(label.id)}
                        />
                      ))
                    )}
                  </div>
                </div>

                {contact.csat > 0 && (
                  <div className="border-b border-border px-4 py-3.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        CSAT score
                      </Label>
                      <span className="text-sm font-bold text-primary">
                        {contact.csat}/5
                      </span>
                    </div>
                    {/* csat is a 1–5 rating, not a percentage — the bar has to
                        scale it, or a top score of 5 renders as a 5% sliver. */}
                    <Progress
                      value={(contact.csat / 5) * 100}
                      className="mt-1.5 h-1"
                    />
                  </div>
                )}

                <div className="border-b border-border px-4 py-3.5">
                  <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Activity
                  </Label>
                  <ConversationActivity
                    entries={activityEntries}
                    loading={activityLoading}
                  />
                </div>
              </>
            );
          })()
        )}
      </ScrollArea>
    </>
  );

  return (
    <TooltipProvider delayDuration={300}>
      {isMobile ? (
        <div className="flex h-full min-h-0 w-full flex-col">
          {mobileShowChat && activeConversation ? chatPane : listPane}
        </div>
      ) : (
        <ResizablePanelGroup orientation="horizontal" className="rounded-none">
          <ResizablePanel
            defaultSize="25%"
            minSize="240px"
            maxSize="45%"
            className="flex flex-col"
          >
            {listPane}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            defaultSize="55%"
            minSize="360px"
            className="flex flex-col"
          >
            {chatPane}
          </ResizablePanel>
          {showContactPanel && (
            <>
              <ResizableHandle withHandle />
              <ResizablePanel
                defaultSize="20%"
                minSize="280px"
                maxSize="45%"
                className="flex flex-col"
              >
                {contactPane}
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      )}

      <Dialog open={labelPickerOpen} onOpenChange={setLabelPickerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply a label</DialogTitle>
            <DialogDescription>
              Select a label to add to this conversation. Manage labels in
              Settings → Labels.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2 py-2">
            {availableLabels.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No labels exist yet for this business.
              </p>
            ) : (
              availableLabels.map((label) => {
                const alreadyApplied = Boolean(
                  activeConversation?.appliedLabels.some(
                    (l) => l.id === label.id,
                  ),
                );
                return (
                  <Button
                    key={label.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={alreadyApplied || labelBusy}
                    onClick={() => void handleApplyLabel(label)}
                    className="gap-1.5"
                  >
                    <span
                      className="inline-block size-2 rounded-full"
                      style={{ backgroundColor: label.color }}
                    />
                    {label.name}
                    {alreadyApplied && <Check className="size-3.5" />}
                  </Button>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {canCreateTickets && activeConversation && (
        <CreateTicketSheet
          open={createTicketOpen}
          onOpenChange={setCreateTicketOpen}
          conversationId={activeConversation.id}
          initial={{
            customerName: activeConversation.name,
            customerEmail: placeholderToEmpty(activeConversation.contact.email),
            customerPhone: placeholderToEmpty(activeConversation.contact.phone),
            channel: activeConversation.contact.channelBadge,
          }}
          onCreated={() =>
            toast.success("Ticket created. Find it under Tickets.")
          }
        />
      )}

      <Dialog open={editContactOpen} onOpenChange={setEditContactOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit contact</DialogTitle>
            <DialogDescription>
              Update the contact shown for this conversation. Changes apply to
              the current view.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="edit-contact-name">Name</Label>
              <Input
                id="edit-contact-name"
                value={contactDraft.name}
                onChange={(event) =>
                  setContactDraft((draft) => ({
                    ...draft,
                    name: event.target.value,
                  }))
                }
                placeholder="Contact name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-contact-email">Email</Label>
              <Input
                id="edit-contact-email"
                type="email"
                value={contactDraft.email}
                onChange={(event) =>
                  setContactDraft((draft) => ({
                    ...draft,
                    email: event.target.value,
                  }))
                }
                placeholder="name@example.com"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-contact-phone">Phone</Label>
              <Input
                id="edit-contact-phone"
                value={contactDraft.phone}
                onChange={(event) =>
                  setContactDraft((draft) => ({
                    ...draft,
                    phone: event.target.value,
                  }))
                }
                placeholder="+1 555 000 0000"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditContactOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => void handleSaveContact()}
              disabled={isSavingContact}
            >
              {isSavingContact ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
