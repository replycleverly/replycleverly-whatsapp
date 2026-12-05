import type { AlertRow } from "@/lib/db/schema";

/**
 * UI-facing alert categories used by the Alerts page filter bar. These map the
 * raw DB `alert_type_enum` values onto the buckets shown in the mockup.
 */
export type AlertCategory =
  | "tickets"
  | "messages"
  | "sla"
  | "system"
  | "reviews"
  | "bookings";

export const ALERT_CATEGORY_ORDER: readonly AlertCategory[] = [
  "tickets",
  "messages",
  "sla",
  "system",
  "reviews",
  "bookings",
] as const;

export const ALERT_CATEGORY_LABELS: Record<AlertCategory, string> = {
  tickets: "Tickets",
  messages: "Messages",
  sla: "SLA",
  system: "System",
  reviews: "Reviews",
  bookings: "Bookings",
};

/**
 * Map a raw alert `type` to a UI category bucket.
 *
 * - TICKET_RAISED        → tickets
 * - HUMAN_REQUESTED      → messages (a human-handoff request on a conversation)
 * - ANGRY_CUSTOMER       → messages (sentiment detected mid-conversation)
 * - SLA_BREACH           → sla
 * - NEW_REVIEW           → reviews
 * - BOOKING_*            → bookings (a customer booked, moved or cancelled in chat)
 * - OTHER / anything else → system
 */
export function categoryForAlertType(type: AlertRow["type"]): AlertCategory {
  switch (type) {
    case "TICKET_RAISED":
      return "tickets";
    case "HUMAN_REQUESTED":
    case "ANGRY_CUSTOMER":
      return "messages";
    case "SLA_BREACH":
      return "sla";
    case "NEW_REVIEW":
      return "reviews";
    case "BOOKING_CONFIRMED":
    case "BOOKING_RESCHEDULED":
    case "BOOKING_CANCELLED":
      return "bookings";
    case "OTHER":
    default:
      return "system";
  }
}

/**
 * Inverse of {@link categoryForAlertType}: the raw DB `type` values that make
 * up each UI bucket. Used by the server-side list query to filter by category.
 * Must stay in sync with the switch above and `alert_type_enum`.
 */
export const ALERT_CATEGORY_TYPES: Record<
  AlertCategory,
  AlertRow["type"][]
> = {
  tickets: ["TICKET_RAISED"],
  messages: ["HUMAN_REQUESTED", "ANGRY_CUSTOMER"],
  sla: ["SLA_BREACH"],
  system: ["OTHER"],
  reviews: ["NEW_REVIEW"],
  bookings: ["BOOKING_CONFIRMED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"],
};

/** Type guard for a category string coming from the URL / client. */
export function isAlertCategory(value: string | null): value is AlertCategory {
  return value !== null && ALERT_CATEGORY_ORDER.includes(value as AlertCategory);
}

type AlertMetadata = { reviewId?: unknown };

function readReviewId(metadata: AlertRow["metadata"]): string | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const value = (metadata as AlertMetadata).reviewId;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A resolved navigation target for an alert's "View" / "Reply" actions. */
export type AlertTarget = {
  /** Where "View" should navigate. Always present (falls back to a list page). */
  viewHref: string;
  /**
   * Where "Reply" should navigate, when a reliable reply surface exists for the
   * alert (a review with a known id, or a conversation/message). `null` when no
   * honest reply target is available.
   */
  replyHref: string | null;
  /**
   * Where "View conversation" should navigate. Only set when "View" opens
   * something other than the conversation (a ticket) and a conversation is
   * attached, so the two buttons never point at the same place.
   */
  conversationHref: string | null;
};

/** Deep link that opens a ticket's detail drawer on the Tickets page. */
export function ticketHref(ticketId: string): string {
  return `/dashboard/tickets?ticket=${encodeURIComponent(ticketId)}`;
}

/**
 * Derive the View/Reply navigation targets for an alert from its stored related
 * ids (conversationId / ticketId) and metadata (reviewId).
 *
 * A conversation alert deep-links into the "All Messages" inbox with
 * `?conversation=<id>`, which the inbox opens directly.
 */
export function conversationHref(conversationId: string | null): string {
  const base = "/dashboard/conversations/all?view=all";
  return conversationId
    ? `${base}&conversation=${encodeURIComponent(conversationId)}`
    : base;
}

function readJourneyId(metadata: unknown): string | null {
  const m = metadata as { from?: unknown; automationId?: unknown } | null;
  return m?.from === "WhatsApp journey" && typeof m.automationId === "string" ? m.automationId : null;
}

export function targetForAlert(alert: AlertRow): AlertTarget {
  const category = categoryForAlertType(alert.type);
  const reviewId = readReviewId(alert.metadata);

  if (category === "reviews") {
    // The review inbox list page; reply happens there.
    const href = "/dashboard/reviews";
    return {
      viewHref: href,
      replyHref: reviewId ? href : href,
      conversationHref: null,
    };
  }

  if (category === "messages") {
    // Human-requested / angry-customer alerts hang off a conversation: open it,
    // and treat it as the reply surface only when one is actually attached.
    const href = conversationHref(alert.conversationId);
    return {
      viewHref: href,
      replyHref: alert.conversationId ? href : null,
      conversationHref: null,
    };
  }

  if (category === "bookings") {
    return {
      viewHref: "/dashboard/booking",
      replyHref: null,
      conversationHref: null,
    };
  }

  // A ticket-backed alert: "View" opens the ticket itself; the chat it came
  // from stays one click away as "View conversation".
  if (alert.ticketId) {
    const chat = alert.conversationId
      ? conversationHref(alert.conversationId)
      : null;
    return {
      viewHref: ticketHref(alert.ticketId),
      replyHref: chat,
      conversationHref: chat,
    };
  }

  // "Tell my team" from a WhatsApp journey: its report lists the customer.
  const journeyId = readJourneyId(alert.metadata);
  if (journeyId) {
    return {
      viewHref: `/dashboard/marketing/whatsapp/journeys/${encodeURIComponent(journeyId)}`,
      replyHref: null,
      conversationHref: null,
    };
  }

  // Alerts with no ticket (system / OTHER): open the conversation the alert
  // came from when there is one, else the tickets list.
  if (alert.conversationId) {
    const href = conversationHref(alert.conversationId);
    return { viewHref: href, replyHref: href, conversationHref: null };
  }
  return {
    viewHref: "/dashboard/tickets",
    replyHref: null,
    conversationHref: null,
  };
}
