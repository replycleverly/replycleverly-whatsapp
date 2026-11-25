# Agent Assignment Flow

How a widget conversation gets handed off from the AI to a human agent, from
escalation detection to the visitor seeing "Online". All paths live in
`workers/rc-widget-websocket` unless noted.

## The moving parts

| Component | Scope | Role |
|---|---|---|
| **Widget client** (`public/widget/script.js`) | per browser tab | Sends visitor messages, holds a WebSocket to ChatRoom, shows availability |
| **ChatRoom DO** (`src/chat-room.ts`) | one per conversation | Owns the message flow; detects escalation; notifies visitor sockets |
| **AgentDispatcher DO** (`src/agent-dispatcher.ts`) | one per team | Waiting queue with retry + timeout for conversations awaiting an agent |
| **TeamPresence DO** (`src/team-presence.ts`) | one per team | Holds live agent WebSockets; the only source of *live* presence + capacity |
| **PostgreSQL (Supabase)** | durable | Source of truth for eligibility, availability preference, and the final assignment |
| **Dashboard** (Next.js app) | per agent | Agents sign in and connect a presence socket to TeamPresence |

## Prerequisite: agent presence

When an agent opens the dashboard, it connects a WebSocket to
`wss://…/presence/{teamId}?agent_id=…` (routed to the team's TeamPresence DO):

1. `authorizeAgentForPresence` (`utils/agents.ts`) validates the Supabase access
   token and loads two numbers that live on the socket attachment:
   - `maxCapacity` — resolved as `user_profile.agent_max_capacity` →
     `teams.agent_max_capacity` → default.
   - `activeConversationCount` — **seeded from Postgres at connect time**:
     `COUNT(*)` of conversations with `assigned_agent_id = agent AND status = 'open'`.
2. Presence is *computed*, never stored: socket must be OPEN **and** the last
   `ping`/`pong` must be fresher than 60 s (`HEARTBEAT_STALE_MS`). A stale
   heartbeat means OFFLINE even if the socket object still exists.
3. Every new agent connection pings the AgentDispatcher (`/agent-available`) so
   queued conversations retry immediately.

> Gotcha: `activeConversationCount` only changes in-memory via assign/release
> calls. Resolve, the AI-takeover toggle, and the 15-minute idle snooze all
> call `/release`; any path that skips it leaves the count inflated until the
> agent reconnects (it re-seeds from Postgres).

## Step 0 — Escalation is detected (ChatRoom)

A visitor message in an **unassigned** conversation (`assigned_agent_id IS NULL`)
goes through, in order:

1. **Trigger words** (deterministic): words configured in the dashboard
   (Customer Service → Triggers & alerts). A match escalates immediately with
   `confidence: 1`, skipping the LLM.
2. **LLM intent detection**: `preprocessConversationTurn`
   (`utils/escalation-detector.ts`, DeepSeek, 10 s timeout). If
   `shouldTriggerEscalation(turn)` is true → escalate; otherwise the normal AI
   reply flow (`triggerBotResponse`) continues.

Once a human owns the conversation, escalation detection is skipped entirely —
the AI never replies to an assigned conversation.

## Step 1 — Queue the handoff (ChatRoom → AgentDispatcher)

`executeEscalationHandoff` (`src/chat-room.ts`):

1. Sends the visitor a system message: *"Connecting you with a support agent now…"*.
2. POSTs `/enqueue` to the team's AgentDispatcher with the conversation ID,
   optional `groupId`, and escalation metadata. The entry expires at
   `escalatedAt + timeoutMinutes` (team config, `getAgentAssignmentConfig`).
3. Persists `assignment_status = 'queued'` (+ escalation summary/reason/confidence)
   on the `conversations` row.
4. Broadcasts `escalation_queued` to all conversation sockets.

If the enqueue fails, the escalation state is stored in the DO and a ChatRoom
alarm retries it later.

## Step 2 — Two-step candidate selection (AgentDispatcher → TeamPresence)

`processQueue` scans **every** queued conversation (so one blocked item doesn't
starve others) and runs `assignConversationToAgent` (`utils/assignment.ts`):

**Step 2a — Durable eligibility (PostgreSQL)** — `getEligibleAgentsForAssignment`:

- team is active, agent has `agent_role`, is active/`ACTIVE`
- `agent_availability_status = 'AVAILABLE'` (the agent's explicit preference)
- belongs to the team (`team_id` or `agent_team_id`)
- if the escalation targets a group: active membership in that agent group

No rows → `409 No eligible agents`, conversation stays queued.

**Step 2b — Live filter + pick (TeamPresence `/assign`)** — `getAssignableAgents`:

- socket OPEN and heartbeat fresh (< 60 s) → ONLINE
- `activeConversationCount < maxCapacity` → has capacity
- survivors are sorted by **load ratio** (`active / max`), tie-broken by absolute
  active count; the least-loaded agent wins

No survivors → `409 No available agents` — this is the error you see when the
only agent is online but at capacity. The conversation stays queued and is
retried on:

- a new agent presence socket connecting (`/agent-available`)
- a conversation being released back to AI
- the dispatcher's own alarm ticks

**Persistence** (still inside `/assign`): the winner's in-memory count is
incremented, then `assignConversationToAgentAuto` writes
`conversations.assigned_agent_id`, `assignment_status = 'assigned'`, and a
`conversation_agents` history row (`assigned_by = NULL` marks auto-assignment).
If the write fails the in-memory reservation is rolled back. If the
conversation moved from another agent, the previous agent's load is decremented.

## Step 3 — Everyone finds out

On success the dispatcher POSTs an `assignment-event` (`type: 'assigned'`) to
the conversation's ChatRoom (3 immediate retries, then a dead-letter queue
flushed by alarm). The ChatRoom then:

1. Sends `agent_assigned` (with the agent's display name) to **visitor** sockets
   → the widget flips the header to the agent's name and optimistically shows
   "Online", then re-checks the presence endpoint.
2. Sends a system message: *"Good news! An agent is now available…"*.

> **Comments and stories get none of this.** On a comment or story every outbound
> message is a public reply under the customer's post, so `handleAssignmentEvent`
> returns early for them and `deliverToChannel` refuses any `automated` message
> (`utils/channel-surface.ts` → `isAutomatedMessageAllowed`). Comments are also not
> claimed at all: any agent replies, and a successful public reply resolves the
> comment (`deliverAgentReplyToChannel`). The AI never answers either surface
> (`isAiAllowed`).

### Widget presence after assignment

The widget has **no availability poll**. Presence follows custody:

- **No assigned agent** (the AI holds the chat) → always Online, decided
  locally. No request is made.
- **Assigned agent** → that agent's presence, seeded by one
  `/presence/{teamId}/availability` call and then kept live by pushes.

TeamPresence pushes `agent_presence` to the ChatRooms of the agent's open
conversations whenever their presence socket connects or their last socket
closes, and pushes `agent_released` to a single conversation's ChatRoom when it
returns to AI custody (Release / Resolve / Takeover-to-AI — every path goes
through `TeamPresence.handleRelease`).

Stale-heartbeat offline produces no push (`computePresence` evaluates it lazily
on read), so the widget re-checks the presence endpoint on widget open and on
websocket reconnect — the moments the badge is actually visible or the pushes
could have been missed.

## Timeout path

If a queued conversation passes `expiresAt` before an agent frees up,
`handleWaitTimeout`:

1. Creates a support ticket (`createSupportTicket`) from the conversation
   summary / escalation reason.
2. Emails the visitor (when `guest_email` exists) with the ticket number.
3. Sets `assignment_status = 'timeout'`.
4. Notifies the ChatRoom (`type: 'timeout'`) → visitor sees *"Unfortunately no
   agents became available… our team will contact you by email shortly."*

## Other paths

- **Manual assignment** (`manuallyAssignConversation`, `utils/assignment.ts`):
  dashboard/admin picks the agent directly — bypasses candidate selection,
  records `assigned_by` for audit, and cancels any pending dispatcher queue
  entry for that conversation.
- **Release to AI** (TeamPresence `/release`, RC-API-key protected): closes the
  assignment history row, clears `assigned_agent_id`, decrements the agent's
  in-memory load, and pings the dispatcher so waiting conversations can grab
  the freed slot. Triggered from the dashboard
  (`releaseConversationAssignment`, `lib/conversations/do-messages.ts`) by:
  - **resolving a conversation** (`resolveConversation`) — a reopened
    conversation returns to the AI until it escalates again;
  - **flipping "AI Responding" back ON** (`setConversationAiEnabled`) — the
    direct Postgres writes remain as the durable fallback when the worker is
    unreachable (the DO load then self-heals on the agent's next reconnect).
- **Widget availability badge** (pre-assignment): `countAssignableAgents` runs
  the same two-step check (Postgres eligibility → TeamPresence live filter) to
  decide whether visitors see "Online".

## Conversation lifecycle (idle snooze)

`open → snoozed → resolved`, driven by two timers:

1. **15 minutes idle** (ChatRoom alarm, `handleIdleTimeout`): DO messages are
   flushed to Postgres, sockets close, any queued dispatch is cancelled, the
   assigned agent is **released** (capacity freed, dispatcher retries queued
   escalations), and status flips to `snoozed`. Snoozed conversations stay in
   the dashboard inbox and are excluded from agent-capacity counts (which only
   consider `status='open'`). Any customer reply reopens them
   (`reopenConversationIfResolved`) — back into the AI workflow, escalating
   again if needed.
2. **7 days idle** (worker cron, `autoResolveIdleConversations`): open *and*
   snoozed conversations with no messages for the window are marked
   `resolved`. Silent close — no CSAT prompt.

A CSAT rating reply pins the conversation to `resolved` regardless (never
reopens).

## Flow chart

```mermaid
flowchart TD
    A[Visitor message arrives<br/>ChatRoom DO] --> B{assigned_agent_id set?}
    B -- yes --> C[Forward to assigned agent<br/>no AI, no escalation check]
    B -- no --> D{Trigger word match?}
    D -- yes --> H
    D -- no --> E[LLM intent detection<br/>preprocessConversationTurn]
    E --> F{shouldTriggerEscalation?}
    F -- no --> G[AI replies<br/>triggerBotResponse]
    F -- yes --> H[executeEscalationHandoff<br/>system msg + status queued]

    H --> I[AgentDispatcher /enqueue<br/>expiresAt = escalatedAt + timeout]
    I --> J[processQueue]

    J --> K{Entry expired?}
    K -- yes --> L[handleWaitTimeout<br/>ticket + email + status timeout]
    L --> M[ChatRoom event timeout<br/>visitor sees apology msg]

    K -- no --> N["Step 1 · PostgreSQL<br/>getEligibleAgentsForAssignment<br/>(active + AVAILABLE + team/group)"]
    N --> O{Eligible agents?}
    O -- no --> P[Stay queued]
    O -- yes --> Q["Step 2 · TeamPresence /assign<br/>ONLINE (socket + heartbeat &lt; 60s)<br/>AND activeCount &lt; maxCapacity"]
    Q --> R{Assignable agents?}
    R -- "no (offline or capacity full)" --> P
    P -. retried on: agent connects,<br/>release, dispatcher alarm .-> J

    R -- yes --> S[Pick lowest load ratio<br/>increment in-memory count]
    S --> T[Persist to PostgreSQL<br/>assigned_agent_id + history row]
    T -- write fails --> U[Roll back reservation] --> P
    T -- ok --> V[Dispatcher → ChatRoom<br/>assignment-event: assigned]
    V --> W[agent_assigned frame to visitor<br/>+ 'agent joined' system msg]
    W --> X[Widget: header shows agent name,<br/>badge flips to Online]

    Y[Agent presence socket<br/>connect / last close] -. agent_presence push .-> X
    Z[Release / Resolve / Takeover-to-AI] -. agent_released push .-> X
```

## Happy-path sequence

```mermaid
sequenceDiagram
    participant V as Visitor (widget)
    participant CR as ChatRoom DO
    participant AD as AgentDispatcher DO
    participant PG as PostgreSQL
    participant TP as TeamPresence DO
    participant AG as Agent (dashboard)

    AG->>TP: WS connect /presence/{team}?agent_id
    TP->>PG: seed maxCapacity + open-conversation count
    TP->>AD: /agent-available (retry queue)

    V->>CR: "I want to talk to a human"
    CR->>CR: trigger words / LLM intent → escalate
    CR-->>V: system: "Connecting you with an agent…"
    CR->>AD: /enqueue (conversation, timeout window)
    AD->>PG: Step 1 — eligible agents (AVAILABLE, active, team/group)
    AD->>TP: Step 2 — /assign with candidate IDs
    TP->>TP: filter ONLINE + capacity, pick lowest load
    TP->>PG: assigned_agent_id + conversation_agents history
    TP-->>AD: agent_id
    AD->>CR: assignment-event: assigned
    CR-->>V: agent_assigned + "agent joined" system msg
    V->>V: badge → Online, header → agent name
```

## Debugging quick reference

| Symptom | Likely cause | Where to look |
|---|---|---|
| `No eligible agents` (409) | Agent not `AVAILABLE`, inactive, wrong team/group | Step 1 query, `utils/agents.ts` |
| `No available agents` (409), log says `ONLINE` + `Capacity Reached: YES` | `activeConversationCount >= maxCapacity` — agent already owns open conversations | resolve/release one of their conversations; reconnect agent socket to re-seed count |
| Agent online in dashboard but OFFLINE in logs | stale heartbeat (> 60 s without ping/pong) | `computePresence`, widget/dashboard ping loop |
| Assignment succeeded but widget never updates | assignment-event delivery failed | dispatcher dead-letter queue, ChatRoom logs |
| Queue never drains | all retry triggers missed; check dispatcher alarm | `processQueue`, `scheduleNextAlarm` |
