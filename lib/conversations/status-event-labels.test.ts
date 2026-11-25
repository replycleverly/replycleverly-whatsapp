/**
 * Tests for the in-thread status marker's wording — what an agent is told about
 * who ended a conversation. No test framework is configured, so this runs
 * directly on Node's type stripping:
 *
 *     node --experimental-strip-types lib/conversations/status-event-labels.test.ts
 *     npm test
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";

import {
  conversationRatedLabel,
  conversationReleasedLabel,
  conversationStatusEventLabel,
  conversationTookOverLabel,
  normalizeStatusEventSource,
} from "./status-event-labels.ts";

// --- a person pressed Resolve ------------------------------------------------

assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "dashboard",
    actorName: "Sara",
  }),
  "Resolved by Sara",
);

// The account was deleted (actor_id is ON DELETE SET NULL) but the event stays:
// it must still read as a human close, just an anonymous one — never as an
// automatic one, which would be a false claim about how the chat ended.
assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "dashboard",
    actorName: null,
  }),
  "Resolved by an agent",
);

assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "dashboard",
    actorName: "   ",
  }),
  "Resolved by an agent",
  "a blank name is no name",
);

// --- the software closed it -------------------------------------------------

// Both idle paths read the same on purpose: "the 7-day sweep" versus "the idle
// timeout" is a distinction inside the worker, not one an agent can act on.
for (const source of ["idle_timeout", "idle_cron"] as const) {
  assert.equal(
    conversationStatusEventLabel({
      status: "resolved",
      source,
      actorName: null,
    }),
    "Auto-resolved after inactivity",
  );
}

assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "csat_rating",
    actorName: null,
  }),
  "Auto-resolved after rating",
);

// --- nothing knowable -------------------------------------------------------

// Backfilled rows were reconstructed from updated_at by the migration and carry
// no real origin; an unknown source is one this build predates. Both must stay
// bare rather than guess at manual or automatic.
assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "backfill",
    actorName: null,
  }),
  "Resolved",
);

assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: null,
    actorName: null,
  }),
  "Resolved",
);

// --- reopens mirror the closes ----------------------------------------------

assert.equal(
  conversationStatusEventLabel({
    status: "reopened",
    source: "dashboard",
    actorName: "Sara",
  }),
  "Reopened by Sara",
);

assert.equal(
  conversationStatusEventLabel({
    status: "reopened",
    source: "idle_timeout",
    actorName: null,
  }),
  "Auto-reopened after inactivity",
);

// --- a comment closes itself after an agent's reply -------------------------

assert.equal(
  conversationStatusEventLabel({
    status: "resolved",
    source: "agent_reply",
    actorName: "Sara",
  }),
  "Auto-resolved after reply",
);
assert.equal(normalizeStatusEventSource("agent_reply"), "agent_reply");

// --- source narrowing -------------------------------------------------------

for (const source of [
  "dashboard",
  "idle_timeout",
  "csat_rating",
  "idle_cron",
  "backfill",
] as const) {
  assert.equal(normalizeStatusEventSource(source), source);
}

for (const source of ["escalation", "agent_timeout"] as const) {
  assert.equal(
    normalizeStatusEventSource(source),
    source,
    "the dispatcher's own sources are recognised",
  );
}

assert.equal(
  normalizeStatusEventSource("some_future_writer"),
  null,
  "a source this build does not know degrades to the bare wording",
);
assert.equal(normalizeStatusEventSource(""), null);

// --- custody wording (Activity timeline) ------------------------------------

// conversation_agents cannot tell Claim from the AI-Responding takeover — both
// record the agent as their own assigned_by — so one wording covers both rather
// than the timeline asserting something it does not know.
assert.equal(
  conversationTookOverLabel({
    agentName: "Sara",
    assignedByName: "Sara",
    selfAssigned: true,
  }),
  "Sara took the conversation",
);

assert.equal(
  conversationTookOverLabel({
    agentName: "Sara",
    assignedByName: "Omar",
    selfAssigned: false,
  }),
  "Sara was assigned by Omar",
  "somebody else putting the conversation on them is the case worth naming",
);

// assigned_by is ON DELETE SET NULL, so "assigned by nobody" must not read as
// an assignment by a phantom — it falls back to the self-assigned wording.
assert.equal(
  conversationTookOverLabel({
    agentName: "Sara",
    assignedByName: null,
    selfAssigned: false,
  }),
  "Sara took the conversation",
);

assert.equal(
  conversationTookOverLabel({
    agentName: null,
    assignedByName: null,
    selfAssigned: true,
  }),
  "An agent took the conversation",
);

assert.equal(
  conversationReleasedLabel("Sara"),
  "Sara released the conversation",
);
assert.equal(
  conversationReleasedLabel("  "),
  "An agent released the conversation",
);

// --- rating -----------------------------------------------------------------

assert.equal(conversationRatedLabel(4), "Rated 4/5");
assert.equal(conversationRatedLabel(1), "Rated 1/5");

console.log("status-event-labels: all assertions passed");
