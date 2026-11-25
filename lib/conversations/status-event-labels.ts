/**
 * How an in-thread status marker reads.
 *
 * The table records both WHO closed a conversation and WHICH writer did it, so
 * the marker can say "Resolved by Sara" rather than leaving an agent to guess
 * whether a colleague finished the chat or a timer did. Only 'dashboard' is a
 * person pressing Resolve; every other source is the software closing the
 * conversation on its own, and says so.
 *
 * Pure and client-safe on purpose: the marker renders in a client component,
 * and the wording is the part worth testing (status-event-labels.test.ts).
 */
import type {
  ConversationStatusEvent,
  ConversationStatusEventSource,
} from "./types";

/** The phrase the marker shows before its timestamp ("… on 5 Sep, 14:03"). */
export function conversationStatusEventLabel(
  event: Pick<ConversationStatusEvent, "status" | "source" | "actorName">,
): string {
  const manual = event.status === "resolved" ? "Resolved" : "Reopened";
  const automatic =
    event.status === "resolved" ? "Auto-resolved" : "Auto-reopened";

  switch (event.source) {
    case "dashboard": {
      // The account can be gone (actor_id is ON DELETE SET NULL) while the
      // event stays. Still worth saying a person did it, just not who.
      const actor = event.actorName?.trim();
      return actor ? `${manual} by ${actor}` : `${manual} by an agent`;
    }
    // Both idle paths are the same thing to whoever is reading the thread —
    // nobody replied for long enough — so they get one wording.
    case "idle_timeout":
    case "idle_cron":
      return `${automatic} after inactivity`;
    case "csat_rating":
      return `${automatic} after rating`;
    // A comment closes itself once an agent's public reply is posted.
    case "agent_reply":
      return `${automatic} after reply`;
    // 'backfill' was reconstructed by the migration and knows nothing about its
    // own origin; null is a source added after this build. Claiming either was
    // manual or automatic would be a guess, so both stay bare.
    case "backfill":
    case null:
    default:
      return manual;
  }
}

/**
 * Timeline entries whose wording carries no actor and no variation.
 *
 * 'timed_out' deliberately names the outcome rather than the mechanism: an agent
 * reading the timeline needs to know a ticket now exists, not that a Durable
 * Object alarm fired.
 */
export const CONVERSATION_TIMELINE_FIXED_LABELS = {
  started: "Conversation started",
  escalated: "Escalated to a human",
  timed_out: "Wait expired — converted to a ticket",
  csat_requested: "Rating requested",
} as const;

/** "Rated 4/5" — the customer's CSAT score, on the 1–5 scale the prompt uses. */
export function conversationRatedLabel(rating: number): string {
  return `Rated ${rating}/5`;
}

/**
 * How a custody change reads in the Activity timeline.
 *
 * `conversation_agents` cannot tell a Claim from an AI-Responding takeover —
 * both record the agent as their own `assigned_by` — so the wording covers both
 * rather than guessing at one. A differing `assigned_by` is the case worth
 * naming: somebody else put this conversation on them.
 */
export function conversationTookOverLabel(input: {
  agentName: string | null;
  assignedByName: string | null;
  /** True when assigned_by is the agent themselves (or is not recorded). */
  selfAssigned: boolean;
}): string {
  const agent = input.agentName?.trim() || "An agent";

  if (input.selfAssigned || !input.assignedByName?.trim()) {
    return `${agent} took the conversation`;
  }
  return `${agent} was assigned by ${input.assignedByName.trim()}`;
}

/** How the end of a custody period reads. */
export function conversationReleasedLabel(agentName: string | null): string {
  const agent = agentName?.trim() || "An agent";
  return `${agent} released the conversation`;
}

const KNOWN_SOURCES = new Set<ConversationStatusEventSource>([
  "dashboard",
  "idle_timeout",
  "csat_rating",
  "idle_cron",
  "backfill",
  "escalation",
  "agent_timeout",
  "agent_reply",
]);

/**
 * Narrow the raw `source` text to what this build renders. A value the DB
 * gained later degrades to the bare wording rather than to a wrong claim about
 * who closed the conversation.
 */
export function normalizeStatusEventSource(
  source: string,
): ConversationStatusEventSource | null {
  return KNOWN_SOURCES.has(source as ConversationStatusEventSource)
    ? (source as ConversationStatusEventSource)
    : null;
}
