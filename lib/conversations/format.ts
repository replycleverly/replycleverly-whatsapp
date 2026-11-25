import { normalizeStatusEventSource } from "./status-event-labels";
import {
  readVoiceRecordingRef,
  type ConversationVoiceRecording,
} from "./voice-recording-meta";
import type {
  ConversationAppliedLabel,
  ConversationChannel,
  ConversationContact,
  ConversationCountry,
  ConversationDevice,
  ConversationListItem,
  ConversationPost,
  ConversationMessage,
  ConversationMessageAttachment,
  ConversationStatusEvent,
} from "./types";
import type {
  ConversationRow,
  ConversationStatusEventRow,
  MessageAttachmentRow,
  MessageRow,
} from "@/lib/db/schema";

const CHANNEL_LABELS: Record<ConversationChannel, string> = {
  whatsapp: "WhatsApp",
  voice: "Voice",
  instagram: "Instagram",
  facebook: "Facebook",
  messenger: "Messenger",
  threads: "Threads",
  youtube: "YouTube",
  email: "Email",
  sms: "SMS",
  telegram: "Telegram",
  web: "Web",
};

const KNOWN_CHANNELS = new Set<string>(Object.keys(CHANNEL_LABELS));

export function normalizeChannel(channel: string): ConversationChannel {
  const normalized = channel.toLowerCase();
  if (KNOWN_CHANNELS.has(normalized)) {
    return normalized as ConversationChannel;
  }
  return "web";
}

export function getChannelLabel(channel: ConversationChannel): string {
  return CHANNEL_LABELS[channel];
}

export function getDisplayName(conversation: ConversationRow): string {
  if (conversation.guestEmail) {
    return conversation.guestEmail.split("@")[0] ?? conversation.guestEmail;
  }

  if (conversation.visitorId) {
    return conversation.visitorId.replace(/^vis_/, "Visitor ");
  }

  return "Visitor";
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }

  return name.slice(0, 2).toUpperCase() || "VI";
}

function messageDirection(senderType: string): "in" | "out" {
  const type = senderType.toLowerCase();
  if (type === "user" || type === "visitor" || type === "contact") {
    return "in";
  }
  return "out";
}

export type MessageSenderProfile = {
  displayName: string | null;
  emailId: string;
};

export function resolveAgentDisplayName(profile: MessageSenderProfile): string {
  const displayName = profile.displayName?.trim();
  if (displayName) return displayName;

  const emailLocal = profile.emailId.split("@")[0]?.trim();
  return emailLocal || "Agent";
}

export function isBotSenderType(senderType: string): boolean {
  return senderType.toLowerCase() === "bot";
}

function resolveMessageSender(
  row: MessageRow,
  senderProfile?: MessageSenderProfile | null,
): ConversationMessage["sender"] {
  const isBot = isBotSenderType(row.senderType);

  if (isBot) {
    return {
      type: row.senderType,
      name: "Bot",
      isBot: true,
    };
  }

  if (senderProfile) {
    return {
      type: row.senderType,
      name: resolveAgentDisplayName(senderProfile),
      isBot: false,
    };
  }

  return {
    type: row.senderType,
    name: null,
    isBot: false,
  };
}

function formatClockTime(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Whole calendar days between two instants, in the viewer's local timezone. */
function calendarDaysAgo(date: Date, now: Date): number {
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
}

/**
 * Conversation + message timestamps, as the inbox shows them:
 *   today      → "2:15 PM"
 *   yesterday  → "Yesterday 2:15 PM"
 *   older      → "Aug 12, 2:15 PM"  (plus the year once it differs from now;
 *                day/month order follows the viewer's locale)
 *
 * Call this on the CLIENT. "Today" and "yesterday" are calendar-day
 * comparisons, so formatting on the server would answer them in the server's
 * timezone (UTC on Vercel) and mislabel every evening chat for anyone east or
 * west of it. That is why the list and message payloads carry ISO strings and
 * the components format at render.
 */
export function formatTimestamp(
  value: Date | string,
  now: Date = new Date(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const time = formatClockTime(date);
  const daysAgo = calendarDaysAgo(date, now);

  // Future timestamps (clock skew between the worker and the browser) read as
  // "now" rather than as a date — treat them like today.
  if (daysAgo <= 0) return time;
  if (daysAgo === 1) return `Yesterday ${time}`;

  const datePart = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);

  return `${datePart}, ${time}`;
}

/**
 * Timestamp for the thread's status markers: always an absolute date + time,
 * never "Yesterday" or a bare clock. A marker is a permanent record of when a
 * conversation closed — "Resolved on 2:15 PM" would leave the reader guessing
 * which day, and would silently change meaning tomorrow. Year is added once it
 * differs from the current one, matching formatTimestamp. Client-side, so the
 * date lands in the viewer's timezone.
 */
export function formatEventTimestamp(
  value: Date | string,
  now: Date = new Date(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const datePart = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);

  return `${datePart}, ${formatClockTime(date)}`;
}

export function formatRelativeTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / 60_000);

  if (diffMinutes < 1) return "now";
  if (diffMinutes < 60) return `${diffMinutes}m`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function mapAttachment(row: MessageAttachmentRow): ConversationMessageAttachment {
  return {
    id: row.id,
    fileName: row.fileName,
    filePath: row.filePath,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
  };
}

export function mapMessageRow(
  row: MessageRow,
  attachments: MessageAttachmentRow[],
  initials: string,
  senderProfile?: MessageSenderProfile | null,
): ConversationMessage {
  const direction = messageDirection(row.senderType);
  const sender = resolveMessageSender(row, senderProfile);
  const isAi = sender.isBot || Boolean(row.aiModel || row.aiFamily);

  return {
    id: row.id,
    direction,
    text: row.content,
    createdAtISO: new Date(row.createdAt).toISOString(),
    avatar: direction === "in" ? initials : undefined,
    sender,
    aiResponse:
      direction === "out" && isAi
        ? row.aiModel ?? row.aiFamily ?? "AI"
        : undefined,
    attachments: attachments.map(mapAttachment),
    voiceRecording: toVoiceRecording(row.metadata),
    rating: row.rating ?? null,
    fromNativeApp: row.isFromNativeApp,
    pausedAi: row.isFromNativeApp && readAiPaused(row.metadata),
  };
}

/** messages.metadata.aiPaused — set by the chat worker on the native-app message that turned the AI off. */
function readAiPaused(metadata: unknown): boolean {
  return (
    !!metadata &&
    typeof metadata === "object" &&
    (metadata as { aiPaused?: unknown }).aiPaused === true
  );
}

/** The recording's shape for the client — the storage key is dropped here on purpose. */
function toVoiceRecording(metadata: unknown): ConversationVoiceRecording | null {
  const ref = readVoiceRecordingRef(metadata);
  return ref ? { mimeType: ref.mimeType, durationMs: ref.durationMs } : null;
}

/** conversation_metadata's visitor-context columns, as loaded by the inbox query. */
export type DeviceSummary = {
  userAgent: string | null;
  browser: string | null;
  os: string | null;
  deviceType: string | null;
  country: string | null;
};

/**
 * ISO 3166-1 alpha-2 → name + flag for the contact panel.
 *
 * The name comes from Intl.DisplayNames rather than a bundled country table:
 * it is already in the runtime and stays current. It can throw (an ICU build
 * without region data) and can echo the code back for one it does not know, so
 * the code itself is always the fallback — a country is never rendered blank.
 *
 * The flag is the code's two letters shifted into the regional-indicator block,
 * which is how every flag emoji is composed; a platform without flag glyphs
 * shows the two letters instead, which is still readable.
 */
function buildCountry(code: string | null | undefined): ConversationCountry | null {
  const normalized = (code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalized)) return null;

  let name = normalized;
  try {
    name =
      new Intl.DisplayNames(["en"], { type: "region" }).of(normalized) ??
      normalized;
  } catch {
    /* no region data in this ICU build — the code stands in */
  }

  const flag = String.fromCodePoint(
    ...[...normalized].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65),
  );
  return { code: normalized, name, flag };
}

/** DB device_type ('mobile') → the label the panel shows ('Mobile'). */
const DEVICE_TYPE_LABELS: Record<string, string> = {
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
};

/**
 * The device block for the contact panel, or null when nothing was recorded.
 *
 * 'unknown' is a real stored value (the worker writes it when the header named
 * no device it recognised), so it maps to no label rather than to the word
 * "Unknown" — a row whose only content is 'unknown' has nothing to show and
 * collapses to null, which hides the panel section entirely.
 */
function buildDevice(summary: DeviceSummary | undefined): ConversationDevice | null {
  if (!summary) return null;
  const device: ConversationDevice = {
    type: DEVICE_TYPE_LABELS[summary.deviceType ?? ""] ?? null,
    os: summary.os?.trim() || null,
    browser: summary.browser?.trim() || null,
    userAgent: summary.userAgent?.trim() || null,
  };
  const hasAnything =
    device.type !== null ||
    device.os !== null ||
    device.browser !== null ||
    device.userAgent !== null;
  return hasAnything ? device : null;
}

function buildContact(
  conversation: ConversationRow,
  channel: ConversationChannel,
  contactSummary?: ContactSummary,
  visitorContext?: DeviceSummary,
): ConversationContact {
  // The linked contact record is the source of truth: the widget captures
  // volunteered details straight onto contacts (see the worker's
  // contact-capture), and conversations.guest_email is only ever set by the
  // channels that carry an address on the conversation itself. Preferring the
  // contact here is what makes a captured email/phone show in the sidebar.
  return {
    email:
      contactSummary?.email?.trim() || conversation.guestEmail?.trim() || "—",
    phone: contactSummary?.phone?.trim() || "—",
    country: buildCountry(visitorContext?.country),
    device: buildDevice(visitorContext),
    channel: getChannelLabel(channel),
    channelBadge: channel,
    labels: [],
    csat: readCsatRating(conversation.csatRating),
    stats: { chats: 0, calls: 0, avgResp: "—" },
    quickReplies: [],
    voiceActive: channel === "voice",
  };
}

export type ConversationMetadata = {
  labels?: unknown;
};

/**
 * Normalize conversations.csat_rating for display: a valid 1–5 score, or 0 when
 * the conversation was never rated. The DB CHECK already constrains the range;
 * this keeps the UI honest if a row predates it.
 */
export function readCsatRating(rating: number | null | undefined): number {
  if (
    typeof rating === "number" &&
    Number.isInteger(rating) &&
    rating >= 1 &&
    rating <= 5
  ) {
    return rating;
  }
  return 0;
}

export function readLabelIds(metadata: unknown): string[] {
  if (
    metadata &&
    typeof metadata === "object" &&
    Array.isArray((metadata as ConversationMetadata).labels)
  ) {
    return ((metadata as ConversationMetadata).labels as unknown[]).filter(
      (id): id is string => typeof id === "string",
    );
  }
  return [];
}

/** Contact fields the conversation list needs (display name, details, verified). */
export type ContactSummary = {
  name: string | null;
  email: string | null;
  phone: string | null;
  identityVerified: boolean;
};

type MapConversationsInput = {
  conversations: ConversationRow[];
  messagesByConversationId: Map<string, MessageRow[]>;
  attachmentsByMessageId: Map<string, MessageAttachmentRow[]>;
  sendersById: Map<string, MessageSenderProfile>;
  teamName?: string | null;
  labelsById?: Map<string, ConversationAppliedLabel>;
  contactsById?: Map<string, ContactSummary>;
  devicesByConversationId?: Map<string, DeviceSummary>;
  statusEventsByConversationId?: Map<string, ConversationStatusEventWithActor[]>;
};

/**
 * A status event with the profile of whoever caused it, as the thread needs it.
 * `actor` is null for every worker-driven close and for a dashboard close whose
 * agent account has since been deleted; the loader
 * (lib/conversations/status-events.ts) joins it.
 */
export type ConversationStatusEventWithActor = ConversationStatusEventRow & {
  actor: MessageSenderProfile | null;
};

/**
 * Rows the thread can mark. Anything else in the table (a status this build
 * does not render) is dropped rather than shown as an unlabelled divider.
 */
function mapStatusEventRow(
  row: ConversationStatusEventWithActor,
): ConversationStatusEvent | null {
  if (row.status !== "resolved" && row.status !== "reopened") return null;

  return {
    id: row.id,
    status: row.status,
    createdAtISO: new Date(row.createdAt).toISOString(),
    source: normalizeStatusEventSource(row.source),
    // Same name the agent's messages carry in this thread, so "Resolved by …"
    // matches the bubbles above it rather than introducing a second spelling.
    actorName: row.actor ? resolveAgentDisplayName(row.actor) : null,
  };
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** conversations.metadata.post, read defensively — it is worker-written jsonb. */
function readPost(metadata: unknown): ConversationPost | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const raw = (metadata as Record<string, unknown>).post;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const post = raw as Record<string, unknown>;
  const result: ConversationPost = {
    id: readString(post.id),
    url: readString(post.url),
    caption: readString(post.caption),
    mediaType: readString(post.mediaType),
    thumbnailUrl: readString(post.thumbnailUrl),
  };
  return Object.values(result).some((value) => value !== null) ? result : null;
}

export function mapConversationsToListItems({
  conversations,
  messagesByConversationId,
  attachmentsByMessageId,
  sendersById,
  teamName,
  labelsById,
  contactsById,
  devicesByConversationId,
  statusEventsByConversationId,
}: MapConversationsInput): ConversationListItem[] {
  return conversations.map((conversation) => {
    const channel = normalizeChannel(conversation.channel);
    const contactSummary = conversation.contactId
      ? contactsById?.get(conversation.contactId)
      : undefined;
    // Prefer the contact's real name (setUser / channel profile) over the
    // guest-email/visitor-id fallbacks derived from the conversation row.
    const name = contactSummary?.name?.trim() || getDisplayName(conversation);
    const initials = getInitials(name);
    const messageRows = messagesByConversationId.get(conversation.id) ?? [];
    const lastMessage = messageRows.at(-1);
    const activityAt =
      lastMessage?.createdAt ?? conversation.updatedAt ?? conversation.createdAt;

    // Unread = a customer message newer than the team's read cursor
    // (conversations.last_read_at, stamped when an agent opens the
    // conversation). Never-opened conversations count as unread only once a
    // customer message exists.
    const lastReadAt = conversation.lastReadAt;
    const unread = messageRows.some(
      (row) =>
        messageDirection(row.senderType) === "in" &&
        (!lastReadAt || row.createdAt > lastReadAt),
    );

    const messages = messageRows.map((row) =>
      mapMessageRow(
        row,
        attachmentsByMessageId.get(row.id) ?? [],
        initials,
        row.senderId ? sendersById.get(row.senderId) : undefined,
      ),
    );

    const labelIds = readLabelIds(conversation.metadata);
    const appliedLabels: ConversationAppliedLabel[] = labelsById
      ? labelIds
          .map((id) => labelsById.get(id))
          .filter((label): label is ConversationAppliedLabel => Boolean(label))
      : [];

    const contact = buildContact(
      conversation,
      channel,
      contactSummary,
      devicesByConversationId?.get(conversation.id),
    );
    contact.labels = appliedLabels.map((label) => label.name);

    return {
      id: conversation.id,
      name,
      initials,
      activityAtISO: new Date(activityAt).toISOString(),
      preview: lastMessage?.content ?? "No messages yet",
      channels: [channel],
      unread,
      online: false,
      statusLine: `Via ${getChannelLabel(channel)}${teamName ? ` · ${teamName}` : ""}`,
      status: conversation.status,
      messages,
      aiTyping: false,
      userTyping: false,
      contact,
      kind: conversation.kind,
      post: conversation.kind === "message" ? null : readPost(conversation.metadata),
      aiEnabled: conversation.aiEnabled,
      assignedAgentId: conversation.assignedAgentId ?? null,
      assignmentStatus: conversation.assignmentStatus,
      waitingSince: conversation.escalatedAt
        ? new Date(conversation.escalatedAt).toISOString()
        : null,
      appliedLabels,
      verified: contactSummary?.identityVerified ?? false,
      statusEvents: (statusEventsByConversationId?.get(conversation.id) ?? [])
        .map(mapStatusEventRow)
        .filter((event): event is ConversationStatusEvent => event !== null),
    };
  });
}
