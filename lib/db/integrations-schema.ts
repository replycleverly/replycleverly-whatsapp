/**
 * Integrations schema: API keys, outbound webhooks, and inbound external-API
 * connections. Lets customers (a) use the ReplyCleverly API from their own
 * systems, (b) receive real-time webhooks in their tools, and (c) register a
 * third-party API the AI can call for live data. Mirror of
 * migrations/integrations.sql (idempotent). String enums are plain text.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organizations, teams } from "./schema";

/**
 * A hashed API key the customer uses to call our public API. Scoped to a single
 * team (business): a key authenticates as its team, so a request made with it
 * operates within that team. `orgId` is retained as the billing anchor.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** First chars shown in the UI, e.g. "rc_live_a1b2". */
    prefix: text("prefix").notNull(),
    lastFour: text("last_four").notNull(),
    /** SHA-256 of the full key. The plaintext is shown only once at creation. */
    keyHash: text("key_hash").notNull().unique(),
    /** read | write */
    scope: text("scope").notNull().default("read"),
    createdBy: uuid("created_by"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Request audit info (ip/user-agent/geo) per mutation — see lib/audit. */
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_api_keys_org").on(t.orgId),
    index("idx_api_keys_team").on(t.teamId),
    index("idx_api_keys_hash").on(t.keyHash),
  ],
);

/**
 * An outbound webhook endpoint the customer registers. Scoped to a single team
 * (business): each team owns its own endpoints and receives only that team's
 * events. `orgId` is retained as the billing anchor.
 */
export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /**
     * Last four chars of this endpoint's signing secret — display only. The
     * full per-endpoint secret lives in Supabase Vault under the name
     * `webhook_<team_id>_<webhook_id>` (X-RC-Signature HMAC key).
     */
    secret: text("secret").notNull(),
    /** Comma-separated event names, e.g. "lead.created,ticket.created". */
    events: text("events").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    lastStatus: integer("last_status"),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    /** Request audit info (ip/user-agent/geo) per mutation — see lib/audit. */
    metadata: jsonb("metadata").notNull().default({}),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_webhooks_org").on(t.orgId),
    index("idx_webhooks_team").on(t.teamId),
  ],
);

/**
 * Delivery log for outbound customer webhooks: one row per (webhook, event),
 * updated on every attempt by the rc-webhook-consumer worker (or the Next.js
 * fallback). `body` is the exact signed JSON and is kept only while the row is
 * not delivered, so a failed delivery can be replayed byte-for-byte.
 * `eventId` is minted once per event and is the receiver's dedupe key.
 */
export const WEBHOOK_DELIVERY_STATUSES = [
  "retrying",
  "delivered",
  "failed",
] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().default(sql`public.uuid_generate_v7()`),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    eventId: uuid("event_id").notNull(),
    status: text("status").$type<WebhookDeliveryStatus>().notNull().default("retrying"),
    attempts: integer("attempts").notNull().default(0),
    lastHttpStatus: integer("last_http_status"),
    lastError: text("last_error"),
    body: text("body"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("uq_webhook_deliveries_webhook_event").on(t.webhookId, t.eventId),
    index("idx_webhook_deliveries_webhook_recent").on(t.webhookId, t.createdAt),
  ],
);
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;

/**
 * A third-party API the AI can call for live data while talking to customers.
 * Scoped to a single team (business): each team owns its own connections so
 * one business can wire up a CRM/order API another business in the same org
 * never sees. `orgId` is retained as the billing anchor; the credential lives
 * in Vault under `external_api_<team_id>_<connection_id>` (see
 * lib/integrations/vault.ts), and `teamId` is the ownership/scoping key every
 * read and write filters on. The callable endpoints are rows of
 * `externalApiOperations` below.
 */
export const externalApiConnections = pgTable(
  "external_api_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    baseUrl: text("base_url").notNull(),
    /** NONE | BEARER | HEADER | BASIC */
    authType: text("auth_type").notNull().default("NONE"),
    /**
     * Last four chars of the credential — display only. The full token /
     * header value / basic creds live in Supabase Vault under the name
     * `external_api_<team_id>_<connection_id>`.
     */
    authValue: text("auth_value"),
    /** Header name when authType = HEADER (e.g. "X-Api-Key"). */
    authHeader: text("auth_header"),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Non-secret headers sent on every call: `[{ name, value }]`. Never a
     * credential — auth is built from the Vault secret and always wins.
     */
    defaultHeaders: jsonb("default_headers")
      .$type<ExternalApiHeader[]>()
      .notNull()
      .default([]),
    /** Last dashboard "Test connection": HTTP status (0 = no response). */
    lastTestAt: timestamp("last_test_at", { withTimezone: true }),
    lastTestStatus: integer("last_test_status"),
    /** Outcome label of the last test (e.g. "success", "auth_error"). */
    lastTestMessage: text("last_test_message"),
    /** Request audit info (ip/user-agent/geo) per mutation — see lib/audit. */
    metadata: jsonb("metadata").notNull().default({}),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_ext_api_org").on(t.orgId),
    index("idx_ext_api_team").on(t.teamId),
  ],
);

export type ExternalApiHeader = { name: string; value: string };

/** One input of an operation — see lib/integrations/external-api-validation.ts. */
export type ExternalApiParameter = {
  name: string;
  label: string | null;
  location: "path" | "query" | "body";
  type:
    | "string"
    | "number"
    | "integer"
    | "boolean"
    | "date"
    | "datetime"
    | "email";
  required: boolean;
  description: string | null;
  source:
    | "customer"
    | "contact_name"
    | "contact_email"
    | "contact_phone"
    | "conversation_id"
    | "fixed";
  value: string | null;
  options: string[];
  pattern: string | null;
};

/**
 * One callable endpoint of an External API connection — method, path
 * template, typed inputs, body, headers, response handling and whether the
 * customer must confirm it. The chat worker (workers/rc-widget-websocket/
 * utils/external-api.ts) exposes ACTIVE operations of ACTIVE connections to
 * the AI and builds every request itself; the model only proposes which
 * operation and which input values. A connection with NO operations keeps the
 * legacy free-path GET behaviour. Never holds a secret.
 */
export const externalApiOperations = pgTable(
  "external_api_operations",
  {
    id: uuid("id")
      .default(sql`public.uuid_generate_v7()`)
      .primaryKey(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => externalApiConnections.id, { onDelete: "cascade" }),
    /** Always the connection's team — denormalised for scoping. */
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** What it does and WHEN the AI should call it — the planner reads this. */
    description: text("description").notNull(),
    /** GET | POST | PUT | PATCH | DELETE */
    method: text("method").notNull().default("GET"),
    /** Relative to the base URL; `{name}` placeholders are path inputs. */
    path: text("path").notNull(),
    /** read = retrieves information; action = changes the external system. */
    interactionType: text("interaction_type").notNull().default("read"),
    parameters: jsonb("parameters")
      .$type<ExternalApiParameter[]>()
      .notNull()
      .default([]),
    headers: jsonb("headers")
      .$type<ExternalApiHeader[]>()
      .notNull()
      .default([]),
    /** none | json | form */
    bodyType: text("body_type").notNull().default("none"),
    /** JSON with "{{input}}" placeholders; null = built from body inputs. */
    bodyTemplate: text("body_template"),
    responseFields: jsonb("response_fields")
      .$type<string[]>()
      .notNull()
      .default([]),
    responseInstructions: text("response_instructions"),
    requiresConfirmation: boolean("requires_confirmation")
      .notNull()
      .default(true),
    sendIdempotencyKey: boolean("send_idempotency_key")
      .notNull()
      .default(true),
    timeoutMs: integer("timeout_ms").notNull().default(10000),
    isActive: boolean("is_active").notNull().default(true),
    /** Last live/test call — safe diagnostics only, written by the worker. */
    lastCalledAt: timestamp("last_called_at", { withTimezone: true }),
    lastStatus: integer("last_status"),
    lastOutcome: text("last_outcome"),
    metadata: jsonb("metadata").notNull().default({}),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("external_api_operations_connection_name_key").on(
      t.connectionId,
      sql`lower(${t.name})`,
    ),
    index("external_api_operations_team_active_idx").on(t.teamId, t.isActive),
    check(
      "external_api_operations_method_valid",
      sql`${t.method} in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')`,
    ),
    check(
      "external_api_operations_interaction_valid",
      sql`${t.interactionType} in ('read', 'action')`,
    ),
    check(
      "external_api_operations_body_type_valid",
      sql`${t.bodyType} in ('none', 'json', 'form')`,
    ),
  ],
);

/**
 * Global catalog of integration providers shown on Settings → Integrations.
 * One row per card (WhatsApp, Telegram, Twilio voice, …), grouped by
 * `category` and ordered by `sortOrder`. Chat channels carry `channelKey`
 * (the channel_connections.channel value / webhook route segment) and a
 * `connectSpec` jsonb describing the connect dialog's credential fields.
 * Seeded + kept in sync by drizzle/integration_providers_catalog.sql; the app
 * falls back to the static catalog in lib/integrations/catalog.ts when this
 * table is missing or empty.
 *
 * `teamId` partitions the catalog: NULL = a GLOBAL, shared entry (the locked
 * built-in list every team sees). A non-NULL `teamId` = a TEAM-PRIVATE entry
 * created when a tenant's out-of-catalog integration request is approved —
 * visible only to that team (`team_id IS NULL OR team_id = :activeTeam`). The
 * key namespaces stay disjoint by construction (see the CHECKs / key policy in
 * lib/integrations/team-integration-key.ts), so a private entry can never
 * shadow a global one.
 */
export const integrationProviders = pgTable(
  "integration_providers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * Owning team for a team-private entry, or NULL for a global catalog entry.
     * Team-private rows are minted on approval of a team_integration_requests
     * row; deleting the team cascades them away.
     */
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    /**
     * Stable identifier. Global rows use bare slugs ("whatsapp", "twilio_voice")
     * and may NOT start with "t_". Team-private rows are always
     * "t_<32hex-of-team-id>_<slug>" (deriveTeamIntegrationKey). Immutable once
     * created — renames change `name`, never `key`.
     */
    key: text("key").notNull().unique(),
    /** Card group: chat | voice | payment (plain text — new groups allowed). */
    category: text("category").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    /**
     * plan_permissions.permission_code gating the card (see lib/plans).
     * Legacy PlanFeatures matrix keys are also accepted — resolvers check
     * the matrix first, then permission codes.
     */
    planPermissionKey: text("plan_permission_key"),
    /** channel_connections.channel value when the card is a connectable chat channel. */
    channelKey: text("channel_key"),
    /**
     * Connect-dialog spec for chat channels:
     * { externalIdLabel, externalIdPlaceholder, externalIdHint,
     *   fields: [{ key, label, placeholder, required, secret? }] }
     */
    connectSpec: jsonb("connect_spec"),
    /**
     * available | unavailable | coming_soon. `unavailable` = no official API
     * yet; `coming_soon` = intended but not wired up yet. Both
     * render inactive — a card is active only when `available`. Values are
     * constrained by integration_providers_availability_check.sql.
     */
    availability: text("availability").notNull().default("available"),
    /**
     * True when the channel has public comments the AI can answer. Drives the
     * "AI replies to comments" toggle in AI Agent → Deployment.
     */
    supportsComments: boolean("supports_comments").notNull().default(false),
    /**
     * How a connection is established: manual | nango | dualhook |
     * meta_embedded (DB CHECK integration_providers_auth_mode_check). This is
     * the catalog default offered by the connect dialog; what a given ROW
     * actually used is recorded on channel_connections.auth_provider.
     */
    authMode: text("auth_mode").notNull().default("manual"),
    /**
     * Mechanism-specific settings:
     *   providerConfigKey — Nango integration key. SERVER-ONLY, never sent to
     *     the client.
     *   buttonLabel, targetNoun — client-safe OAuth dialog copy.
     */
    authConfig: jsonb("auth_config").notNull().default({}),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Hidden from the page entirely when false. */
    isEnabled: boolean("is_enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_integration_providers_category").on(t.category),
    index("idx_integration_providers_team").on(t.teamId),
    // Key shape: lowercase, starts with a letter, [a-z0-9_], 2–96 chars.
    check(
      "integration_providers_key_shape",
      sql`${t.key} ~ '^[a-z][a-z0-9_]{1,95}$'`,
    ),
    // Global rows own the "bare" namespace and may not look team-scoped.
    check(
      "integration_providers_global_key_not_team_scoped",
      sql`${t.teamId} IS NOT NULL OR ${t.key} NOT LIKE 't\_%'`,
    ),
    // Team-private rows must carry the reserved "t_" prefix — this is what
    // makes a private key incapable of colliding with a global one.
    check(
      "integration_providers_team_key_prefixed",
      sql`${t.teamId} IS NULL OR ${t.key} LIKE 't\_%'`,
    ),
  ],
);

/**
 * A tenant's request for an integration that is NOT in the global catalog. The
 * global list is locked and needs no request; this table is the review inbox
 * for everything outside it. A request starts as free text (`name` /
 * `websiteUrl` / `useCase`) with no provider yet; on approval a reviewer mints
 * a team-private `integration_providers` row and writes its id back to
 * `providerId`. `orgId` is the billing anchor, `teamId` the scoping key —
 * mirroring api_keys / webhooks / external_api_connections.
 */
export const teamIntegrationRequests = pgTable(
  "team_integration_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /** Free-text integration the tenant is asking for, e.g. "Acme CRM". */
    name: text("name").notNull(),
    /** Vendor site / API docs URL, to help the reviewer scope the build. */
    websiteUrl: text("website_url"),
    /** Why the tenant wants it / how they intend to use it. */
    useCase: text("use_case"),
    /** pending | approved | rejected (DB CHECK team_integration_requests_status). */
    status: text("status").notNull().default("pending"),
    requestedBy: uuid("requested_by"),
    reviewedBy: uuid("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /**
     * The team-private integration_providers row created on approval. NULL
     * while pending/rejected; set once the reviewer builds the entry.
     */
    providerId: uuid("provider_id").references(() => integrationProviders.id, {
      onDelete: "set null",
    }),
    /** Reviewer's reason when status = 'rejected'. */
    rejectReason: text("reject_reason"),
    /** Request audit info (ip/user-agent/geo) per mutation — see lib/audit. */
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_team_integration_requests_team").on(t.teamId),
    index("idx_team_integration_requests_org").on(t.orgId),
    index("idx_team_integration_requests_status").on(t.status),
    check(
      "team_integration_requests_status",
      sql`${t.status} IN ('pending', 'approved', 'rejected')`,
    ),
    // At most one OPEN request per team for the same integration name — stops
    // duplicate submissions while a request is still pending.
    uniqueIndex("uq_team_integration_requests_open")
      .on(t.teamId, sql`lower(${t.name})`)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/**
 * A team's link to a GetGabs account. GetGabs is the WhatsApp Business API Meta
 * partner a business onboards its WABA through (Settings → Integrations →
 * WhatsApp): we create or merge the account server-to-server, then embed
 * GetGabs' own pages in an iframe. One row per team — a business links exactly
 * one GetGabs account.
 *
 * The 64-char `platformToken` this link is built on is admin-equivalent for
 * that GetGabs account and lives ONLY in Supabase Vault, under
 * `getgabs_<team_id>` (lib/integrations/vault.ts → getgabsSecretName). This row
 * holds `tokenLast4` for display and nothing else that could act as the user.
 *
 * NOT a channel_connections row: GetGabs holds the WABA and the chat worker
 * neither reads a token for it nor receives its webhooks. See
 * lib/channels/GETGABS-ONBOARDING.md.
 */
export const getgabsAccounts = pgTable(
  "getgabs_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" })
      .unique(),
    /** Partner slug the account was linked under (GETGABS_PARTNER_SLUG). */
    partnerSlug: text("partner_slug").notNull(),
    /**
     * created — we registered the account under our partner.
     * merged  — the customer pasted the platformToken of an account they
     *           already had, and GetGabs attached it to us.
     * (DB CHECK getgabs_accounts_link_type_check.)
     */
    linkType: text("link_type").notNull().default("created"),
    /**
     * pending_verification — GetGabs emailed the account owner a link and
     *   /partners/login issues no session until they click it. This is the
     *   normal state immediately after linking, not an error.
     * active — a session has been minted successfully at least once.
     * (DB CHECK getgabs_accounts_status_check.)
     */
    status: text("status").notNull().default("pending_verification"),
    /** GetGabs' own numeric user id, when /partners/login reports one. */
    getgabsUserId: text("getgabs_user_id"),
    /** Account identity as sent to GetGabs — what the verification email went to. */
    email: text("email").notNull(),
    username: text("username"),
    phone: text("phone"),
    countryCode: text("country_code"),
    /** Last four chars of the platformToken — display only; Vault holds it. */
    tokenLast4: text("token_last4"),
    /** Last successful /partners/login, i.e. the last time the iframe loaded. */
    lastSessionAt: timestamp("last_session_at", { withTimezone: true }),
    /** Request audit info (ip/user-agent/geo) per mutation — see lib/audit. */
    metadata: jsonb("metadata").notNull().default({}),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_getgabs_accounts_org").on(t.orgId),
    check(
      "getgabs_accounts_link_type_check",
      sql`${t.linkType} IN ('created', 'merged')`,
    ),
    check(
      "getgabs_accounts_status_check",
      sql`${t.status} IN ('pending_verification', 'active')`,
    ),
  ],
);

export type ApiKey = typeof apiKeys.$inferSelect;
export type Webhook = typeof webhooks.$inferSelect;
export type ExternalApiConnection = typeof externalApiConnections.$inferSelect;
export type IntegrationProviderRow = typeof integrationProviders.$inferSelect;
export type TeamIntegrationRequestRow =
  typeof teamIntegrationRequests.$inferSelect;
export type GetgabsAccountRow = typeof getgabsAccounts.$inferSelect;

/** Events customers can subscribe a webhook to. */
export const WEBHOOK_EVENTS = [
  "conversation.created",
  "message.received",
  "lead.created",
  "ticket.created",
  "ticket.updated",
  "review.received",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
