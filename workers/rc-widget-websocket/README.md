# rc-widget-websocket

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-F38020?style=flat&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Durable Objects](https://img.shields.io/badge/Durable%20Objects-F38020?style=flat&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/durable-objects/)
[![Hyperdrive](https://img.shields.io/badge/Hyperdrive-F38020?style=flat&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/hyperdrive/)
[![Cloudflare R2](https://img.shields.io/badge/Cloudflare%20R2-F38020?style=flat&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2/)
[![Cloudflare KV](https://img.shields.io/badge/Cloudflare%20KV-F38020?style=flat&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/kv/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Hono](https://img.shields.io/badge/Hono-E36002?style=flat)](https://hono.dev/)
[![PartyServer](https://img.shields.io/badge/PartyServer-000000?style=flat)](https://www.npmjs.com/package/partyserver)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=flat&logo=supabase&logoColor=white)](https://supabase.com/)
[![Google Gemini](https://img.shields.io/badge/Google%20Gemini-8E75B2?style=flat&logo=googlegemini&logoColor=white)](https://ai.google.dev/)

A Cloudflare Workers + Durable Objects powered real-time chat and widget backend for Reply Cleverly.

This service provides:

- Real-time WebSocket chat rooms
- Team presence tracking
- Widget APIs
- Availability checking
- Form submission handling
- Session-based chat authentication
- AI-powered integrations using Google Gemini

## Architecture

### Technologies

- Cloudflare Workers
- Cloudflare Durable Objects
- TypeScript
- Hono
- PartyServer
- PostgreSQL
- Supabase
- Google Gemini

## Features

### Chat Rooms

Real-time chat communication is handled through Durable Objects.

Endpoint:

```text
/chat/:conversationId
```

Supports:

- WebSocket connections
- User authentication via session tokens
- Team-based conversation routing
- Conversation isolation using Durable Objects

### Appointment booking (chat)

When a business has booking switched on (`teams.is_booking_enabled`, plus the
platform switch), a customer asking for an appointment is answered from the
dashboard's real availability instead of the knowledge base:

1. `utils/booking-intent.ts` — a free, deterministic prefilter on the customer's
   turn ("book", "appointment", "see the dentist", Arabic equivalents…).
2. `utils/booking-client.ts` — three calls to the dashboard
   (`POST /api/internal/booking/{slots,hold,confirm}`, auth `X-RC-API-KEY`,
   origin `APP_BASE_URL`). The dashboard owns every rule; the worker never
   computes availability.
3. `utils/booking-flow.ts` — composes the numbered list, reads the pick ("2",
   "3:30pm", "Tuesday"), asks for name + phone, and keeps one small state
   record per conversation in the ChatRoom DO (`booking:flow`).

The turn handler is `ChatRoom.handleBookingTurn`, which runs before the intent
engine and claims only the turns it answered. A question mid-flow goes to the
ordinary AI and the list stays live; a decline releases the hold; an
unreachable dashboard says so and hands the customer to a person. Each bot
message in the flow is written with `messages.booking_kind` (and
`appointment_id` once one exists) so a booking can be traced back to the
conversation that made it.

Existing bookings: "cancel my appointment" / "can you move my booking to
Friday" (`detectManageIntent`) look the customer up through
`/api/internal/booking/lookup` (this conversation's contact, the visitor id, or
a phone/email they typed), then `/cancel` after a yes, or `/reschedule` from a
picked time. Several upcoming bookings → a numbered "which one?" first.

Local end-to-end: dashboard on :3000, `npm run dev` here, then
`node local-test/serve.mjs --token <widget token of a team with booking on>`.

### Team Presence

Track active users and team availability.

Endpoint:

```text
/presence/:teamId
```

### Widget APIs

Widget-related endpoints are available under:

```text
/widget/*
```

Current routes:

| Method | Route                 |
| ------ | --------------------- |
| GET    | `/widget/health`      |
| POST   | `/widget/submit-form` |

`GET /widget/availability` (team-wide online count) was removed: widget presence
is custody-driven, so the AI case needs no request at all and the human case
reads `/presence/{teamId}/availability` for the one assigned agent.

### Health Check

```http
GET /health
```

Response:

```json
{
	"status": "healthy",
	"datetime": "2026-06-19T00:00:00.000Z"
}
```

## Authentication

User WebSocket connections require:

- `session_token`
- `team_id`

Example:

```text
wss://your-worker-domain/chat/{conversationId}?team_id={teamId}&session_token={token}
```

Session tokens are validated before allowing user access.

## Development

### Prerequisites

- Node.js 20+
- Wrangler CLI
- Cloudflare Account
- PostgreSQL
- Supabase (optional depending on deployment)

### Installation

```bash
npm install
```

### Local Development

```bash
npm run dev
```

Remote development:

```bash
npm run dev:remote
```

### Generate Cloudflare Types

```bash
npm run cf-typegen
```

### Formatting

```bash
npm run format
```

Check formatting:

```bash
npm run format:check
```

## Deployment

Deploy to Cloudflare Workers:

```bash
npm run deploy
```

## Project Structure

```text
src/
├── index.ts              # Worker entrypoint
├── widget-app.ts         # Hono application
├── chat-room.ts          # Chat room Durable Object
├── team-presence.ts      # Presence Durable Object
└── team-metadata-do.ts   # Team metadata Durable Object

routes/
├── availability.ts
└── handle-form.ts

utils/
├── chat-auth.ts
├── conversations.ts
├── tokens.ts
├── knowledge.ts
├── gemini.ts
├── gemini-answer.ts
├── agents.ts
├── escalation.ts
├── assignment.ts
└── ...
```

## Environment Variables

Example configuration:

```env
WIDGET_SESSION_SECRET=your-secret
DATABASE_URL=postgres://...
SUPABASE_URL=https://...
SUPABASE_ANON_KEY=...
GOOGLE_API_KEY=...
```

Additional Cloudflare bindings may be required depending on your environment:

- CHAT_ROOM Durable Object
- TEAM_PRESENCE Durable Object
- Team metadata Durable Object
- R2 buckets
- KV namespaces

## Durable Objects

The application uses Durable Objects for:

### ChatRoom

- WebSocket connection management
- Message broadcasting
- Conversation state

### TeamPresence

- Online presence tracking
- Team availability

### TeamMetadataDO

- Team-level metadata storage

## License

Private/Internal project.

Copyright © Reply Cleverly.
