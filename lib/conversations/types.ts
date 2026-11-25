import type { ConversationVoiceRecording } from "./voice-recording-meta";

export type ConversationTab = "mine" | "unassigned" | "ai" | "all" | "social";

/**
 * The list's status filter (conversations.status). 'any' is every status (the
 * default on the AI Handled and All Messages views, which are browsing views);
 * 'all' is the live inbox — open + snoozed, surfaced as "Open & Snoozed" and the
 * default on the My Messages / Unassigned work queues — and 'resolved' narrows
 * to finished chats. See STATUSES_BY_FILTER in lib/conversations/queries.ts.
 */
export type ConversationStatusFilter =
  | "any"
  | "all"
  | "open"
  | "snoozed"
  | "resolved";

export type ConversationChannel =
  | "whatsapp"
  | "voice"
  | "instagram"
  | "facebook"
  | "messenger"
  | "threads"
  | "youtube"
  | "email"
  | "sms"
  | "telegram"
  | "web";

export type ConversationMessageAttachment = {
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
};

export type ConversationMessageSender = {
  type: string;
  name: string | null;
  isBot: boolean;
};

export type ConversationMessage = {
  id: string;
  direction: "in" | "out";
  text: string;
  /** Sent-at instant (messages.created_at) as ISO. Formatted for display by the
   *  client with formatTimestamp, so "today"/"yesterday" resolve in the
   *  viewer's timezone rather than the server's. */
  createdAtISO: string;
  avatar?: string;
  sender: ConversationMessageSender;
  aiResponse?: string;
  attachments: ConversationMessageAttachment[];
  /** Set on a voice call's summary message when its audio was recorded. The
   *  storage key stays server-side; the player asks for a signed link. */
  voiceRecording?: ConversationVoiceRecording | null;
  /** The visitor's like (1) / dislike (-1) on this AI reply; null when not
   *  rated. Captured by the widget's per-message feedback buttons. */
  rating: number | null;
  /** Typed by the business in the provider's own app on its own device (e.g.
   *  Telegram on the owner's phone), not in ReplyCleverly
   *  (messages.is_from_native_app). */
  fromNativeApp: boolean;
  /** This native-app message is the one that turned the AI off for the chat
   *  (messages.metadata.aiPaused). */
  pausedAi: boolean;
};

/**
 * Which writer recorded a status event — see the migration header
 * (supabase/migrations/20260906000000_conversation_status_events.sql).
 * 'dashboard' is the only manual one; the rest are the chat worker's timers and
 * the customer's own rating reply. 'backfill' is the migration's reconstruction
 * of conversations resolved before the table existed: its true origin is not
 * knowable, so the thread stays deliberately vague about those.
 */
export type ConversationStatusEventSource =
  | "dashboard"
  | "idle_timeout"
  | "csat_rating"
  | "idle_cron"
  | "backfill"
  | "escalation"
  | "agent_timeout"
  | "agent_reply";

/**
 * One moment in a conversation's life, as the Activity timeline shows it.
 *
 * Merged from the three places that record custody and lifecycle — the
 * conversation row itself, `conversation_agents` (ownership periods) and
 * `conversation_status_events` (escalations, timeouts, closes) — because none of
 * them alone is the story. See lib/conversations/timeline.ts.
 */
export type ConversationTimelineEntryKind =
  | "started"
  | "escalated"
  | "timed_out"
  | "took_over"
  | "released"
  | "resolved"
  | "reopened"
  | "csat_requested"
  | "csat_rated";

export type ConversationTimelineEntry = {
  /** Stable per entry, so React keys survive a refetch. */
  id: string;
  kind: ConversationTimelineEntryKind;
  /** ISO; formatted client-side like every other timestamp in the inbox. */
  atISO: string;
  /** The line itself, e.g. "Claimed by Sara". Resolved server-side so the
   *  wording lives in one tested place (lib/conversations/status-event-labels). */
  label: string;
  /** Optional second line — the escalation reason, the rating, the channel. */
  detail: string | null;
};

/**
 * A close/reopen the thread marks inline (public.conversation_status_events).
 * Rendered between the messages it sits between, so a conversation resolved
 * more than once reads as a sequence of rounds.
 */
export type ConversationStatusEvent = {
  id: string;
  status: "resolved" | "reopened";
  /** When it happened, as ISO; formatted client-side like every other
   *  timestamp in the thread (see ConversationMessage.createdAtISO). */
  createdAtISO: string;
  /** What closed it. Null when the row carries a source this build does not
   *  know, which reads the same as a backfill: the bare "Resolved on …". */
  source: ConversationStatusEventSource | null;
  /** The agent who did it, when a person did. Null for every worker-driven
   *  close, and for a dashboard close whose actor account was since deleted
   *  (actor_id is ON DELETE SET NULL). */
  actorName: string | null;
};

/**
 * The visitor's device, as captured on conversation_metadata when the widget
 * opened the conversation. Every field is independently nullable: the worker
 * writes the raw User-Agent verbatim and only fills browser/os/deviceType for
 * families it actually recognised, so the UI shows what is known and stays
 * silent about the rest. Null for conversations that predate device capture.
 */
export type ConversationDevice = {
  /** 'Mobile' | 'Tablet' | 'Desktop' — already title-cased for display. */
  type: string | null;
  os: string | null;
  browser: string | null;
  /** The raw header, kept for the tooltip when a family was not recognised. */
  userAgent: string | null;
};

/** The visitor's country, resolved from the ISO code Cloudflare reported. */
export type ConversationCountry = {
  /** ISO 3166-1 alpha-2, e.g. "QA". */
  code: string;
  /** Localised country name, e.g. "Qatar" — falls back to the code. */
  name: string;
  /** Flag emoji built from the code, e.g. "🇶🇦". */
  flag: string;
};

export type ConversationContact = {
  email: string;
  phone: string;
  country: ConversationCountry | null;
  device: ConversationDevice | null;
  channel: string;
  channelBadge: ConversationChannel;
  labels: string[];
  csat: number;
  stats: { chats: number; calls: number; avgResp: string };
  quickReplies: string[];
  voiceActive: boolean;
};

export type ConversationAppliedLabel = {
  id: string;
  name: string;
  color: string;
};

/** conversations.kind — a chat, a public comment thread, or an IG story reaction. */
export type ConversationKind = "message" | "comment" | "story";

/**
 * The post a comment is on, or the story a reaction is to
 * (conversations.metadata.post, written by the chat worker). Every field is
 * optional: the provider decides what it gives back, and a story's address is a
 * short-lived CDN link.
 */
export type ConversationPost = {
  id: string | null;
  /** Public link to the post (permalink). */
  url: string | null;
  /** The post's caption / text, trimmed. */
  caption: string | null;
  /** Provider's media type, e.g. IMAGE, VIDEO, CAROUSEL_ALBUM, REELS. */
  mediaType: string | null;
  /** A preview image. */
  thumbnailUrl: string | null;
};

export type ConversationListItem = {
  id: string;
  name: string;
  initials: string;
  /** Last-activity instant as ISO; see ConversationMessage.createdAtISO. */
  activityAtISO: string;
  preview: string;
  channels: ConversationChannel[];
  unread: boolean;
  online: boolean;
  statusLine: string;
  /** Raw conversations.status ('open' | 'snoozed' | 'resolved'), so the list can
   *  mark a finished chat when the filter mixes statuses. */
  status: string;
  messages: ConversationMessage[];
  aiTyping: boolean;
  userTyping: boolean;
  contact: ConversationContact;
  /** conversations.kind. Comments and stories are manual-reply only. */
  kind: ConversationKind;
  /** The post / story this conversation is about; null for chats and when the
   *  provider gave us nothing. */
  post: ConversationPost | null;
  /** Whether the AI is responding for this conversation (conversations.ai_enabled). */
  aiEnabled: boolean;
  /** Human agent currently assigned (null when unassigned). */
  assignedAgentId: string | null;
  /**
   * Where the conversation sits in the human-handoff pipeline
   * (conversations.assignment_status): 'queued' is waiting for an agent to
   * claim it, 'timeout' went unclaimed and raised a ticket, 'assigned' has an
   * owner, 'none' means the AI still has it.
   */
  assignmentStatus: "none" | "queued" | "assigned" | "timeout";
  /**
   * When the conversation entered the human-handoff queue
   * (conversations.escalated_at), as an ISO string — used to show how long a
   * waiting customer has gone unclaimed. Null when it never escalated, or when
   * the escalation carried no metadata timestamp (older/no-metadata handoffs).
   */
  waitingSince: string | null;
  /** Resolved labels currently applied to this conversation. */
  appliedLabels: ConversationAppliedLabel[];
  /** True when the contact's identity was proven via the setUser HMAC flow. */
  verified: boolean;
  /** Closes and reopens, oldest first — the thread's inline status markers. */
  statusEvents: ConversationStatusEvent[];
};

export type ConversationTabCounts = {
  mine: number;
  unassigned: number;
  ai: number;
  all: number;
  /** Comments — public social posts, kept out of the chat views. */
  social: number;
};

export type ConversationsPageData = {
  conversations: ConversationListItem[];
  tabCounts: ConversationTabCounts;
  teamId: string;
  /** Labels available for this team (for manual apply/remove + display). */
  availableLabels: ConversationAppliedLabel[];
  /**
   * Whether the team's Deployment step lets the AI answer on each channel. The
   * panel disables the per-conversation AI switch where it is false — the
   * worker would not answer there whatever the switch says. A channel missing
   * from the map is treated as enabled.
   */
  aiChannelEnabled: Partial<Record<ConversationChannel, boolean>>;
  /**
   * Set only when a focus conversation was requested (`?conversation=<id>`) and
   * no conversation with that id exists in this business.
   */
  focusNotFound?: boolean;
};

export type ConversationsPageError = {
  message: string;
  denied?: boolean;
};

export type IncomingWebSocketMessagePayload = {
  message?: string;
  sender_type?: string;
  /** 'comment' | 'story' on a public-surface conversation (set by the chat worker). */
  surface?: string;
  convId: string;
  messageId: string;
};

export type IncomingWebSocketTypingPayload = {
  convId: string;
  is_typing: boolean;
  sender_type: string;
  visitor_id?: string;
};

export type ConversationMessageData = {
  message: ConversationMessage;
  activityAt: string;
};

export type ConversationMessageError = {
  message: string;
  denied?: boolean;
};
