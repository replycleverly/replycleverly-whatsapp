import {
  uuid,
  text,
  boolean,
  bigint,
  timestamp,
  pgTable,
  uniqueIndex,
  pgEnum,
  numeric,
  date,
  smallint,
  jsonb,
  integer,
  customType,
  index,
  primaryKey,
  pgView,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createUuidV7 } from "../uuid";
import { sql } from "drizzle-orm";

const citext = customType<{ data: string }>({
  dataType() {
    return "citext";
  },
});

/** Enums matching DB: public.payment_status_enum, subscription_status_enum, discount_type_enum */
export const paymentStatusEnum = pgEnum("payment_status_enum", [
  "PENDING",
  "PAID",
  "FAILED",
  "REFUNDED",
]);
export const subscriptionStatusEnum = pgEnum("subscription_status_enum", [
  "PENDING",
  "ACTIVE",
  "CANCELLED",
  "EXPIRED",
]);

/** Add-on subscription types (public.enum_other_subscription_type). */
export const otherSubscriptionTypeEnum = pgEnum(
  "enum_other_subscription_type",
  ["BRANDING"],
);
export const discountTypeEnum = pgEnum("discount_type_enum", [
  "FLAT",
  "PERCENTAGE",
]);

/** Matches `public.ai_family_enum` (Supabase). Extend if the DB enum gains more values. */
export const aiFamilyEnum = pgEnum("ai_family_enum", [
  "GEMINI",
  "OPENAI",
  "CLAUDE",
]);

/** Permission scope: org-level, team-level, or both (matches DB `permission_scope`). */
export const permissionScopeEnum = pgEnum("permission_scope", [
  "ORG",
  "TEAM",
  "BOTH",
]);

/** Role scope: a role is strictly for org use or team use (matches DB `role_scope`). */
export const roleScopeEnum = pgEnum("role_scope", ["ORG", "TEAM"]);

/** User profile lifecycle / suspension lock (public.status_values_enum). */
export const statusValuesEnum = pgEnum("status_values_enum", [
  "ACTIVE",
  "SUSPENDED",
  "SUSPENDED_BY_ORG",
  "SUSPENDED_BY_ADMIN",
]);

/** Organization queue / job status (public.status_enum). */
export const statusEnum = pgEnum("status_enum", [
  "PENDING",
  "PROCESSING",
  "SUCCESS",
  "FAILED",
]);

/* Widget-worker enums (ported from the legacy chat database; see
   drizzle/widget_worker_support_migration.sql). Used by the
   rc-widget-websocket worker's assignment/escalation pipeline. */

/** Human-agent assignment state on a conversation (public.assignment_status_enum). */
export const assignmentStatusEnum = pgEnum("assignment_status_enum", [
  "none",
  "queued",
  "assigned",
  "timeout",
]);

/** Widget agent role on user_profile (public.agent_role_enum). */
export const agentRoleEnum = pgEnum("agent_role_enum", ["AGENT", "SUPERVISOR"]);

/**
 * Widget agent availability on user_profile (public.agent_availability_status_enum).
 * Only AVAILABLE is routable. BUSY predates the dashboard and is never written
 * by it; AWAY (short break) and OFFLINE (left the workspace) are the two the
 * agent picks from the header control.
 */
export const agentAvailabilityStatusEnum = pgEnum(
  "agent_availability_status_enum",
  ["AVAILABLE", "BUSY", "AWAY", "OFFLINE"],
);


/** Knowledge document classification tag (public.knowledge_doc_tag). */
export const knowledgeDocTagEnum = pgEnum("knowledge_doc_tag", [
  "FILE",
  "REFLINK",
  "CTA_LINK",
  "TEXT",
  "FAQ",
  // FAQ document upload (a spreadsheet/PDF whose Q&A pairs are extracted
  // server-side). Distinct from FAQ, which is a manually-typed Q&A pair.
  "FAQ_FILE",
  "IMAGE",
  "PROMO",
  "UPSELL",
]);

/** Knowledge chunk review lifecycle (public.approval_status). */
export const approvalStatusEnum = pgEnum("approval_status", [
  "PROCESSING",
  "WAITING",
  "APPROVED",
  "REJECTED",
  "ERROR",
  /** RETIRED — do not write or branch on this. Platform-side takedown moved to
   *  `knowledgeDocuments.isAdminApproved`, and `approval_status` is now purely
   *  the ingestion lifecycle. The label stays listed only because Postgres
   *  cannot drop an enum value and the DB type still carries it (added by
   *  supabase/migrations/20260909000100_approval_status_suspended_by_admin.sql,
   *  superseded by …20260910000000_knowledge_chunks_is_admin_approved.sql).
   *  Nothing writes it; no row has ever held it. */
  "SUSPENDED_BY_ADMIN",
]);

/**
 * Pricing plans (catalog). Referenced by organization_subscriptions.plan_id,
 * organizations.org_plan_id, and plan_permissions_assignment.plan_id.
 *
 * NOT to be confused with `planPricing` (`plan_pricing` table) below — this
 * table is the plan catalog (name/slogan/features); `planPricing` holds the
 * per-(plan, billing interval) price rows and Stripe ids. The two table
 * names are easily swapped at a glance, hence this note.
 */
export const pricingPlans = pgTable("pricing_plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  slogan: text("slogan"),
  price: numeric("price", { precision: 20, scale: 4 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  isActive: boolean("is_active").notNull().default(true),
  isTrial: boolean("is_trial").notNull().default(false),
  hasOffer: boolean("has_offer").notNull().default(false),
  offerText: text("offer_text"),
  discountType: discountTypeEnum("discount_type"),
  discountValue: numeric("discount_value", { precision: 20, scale: 4 }),
  priceAfterDiscount: numeric("price_after_discount", {
    precision: 20,
    scale: 4,
  }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  billingDays: smallint("billing_days").notNull().default(30),
  isPopular: boolean("is_popular").notNull().default(false),
  isVisibleToPublic: boolean("is_visible_to_public").notNull().default(true),
  isCustomPricing: boolean("is_custom_pricing").notNull().default(false),
});

export type PricingPlan = typeof pricingPlans.$inferSelect;
export type NewPricingPlan = typeof pricingPlans.$inferInsert;

/**
 * Plan permissions (e.g. max teams, inboxes_per_org).
 */
export const planPermissions = pgTable("plan_permissions", {
  permissionCode: text("permission_code").primaryKey(),
  defaultValue: text("default_value").notNull(),
  description: text("description"),
  label: text("label"),
  dataType: text("data_type").notNull().default("number"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export type PlanPermission = typeof planPermissions.$inferSelect;
export type NewPlanPermission = typeof planPermissions.$inferInsert;

/**
 * Assignment of permission values to plans.
 */
export const planPermissionsAssignment = pgTable(
  "plan_permissions_assignment",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => pricingPlans.id, { onDelete: "cascade" }),
    permissionCode: text("permission_code")
      .notNull()
      .references(() => planPermissions.permissionCode, {
        onDelete: "cascade",
      }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    limitValue: text("limit_value"),
  },
);

export type PlanPermissionsAssignment =
  typeof planPermissionsAssignment.$inferSelect;
export type NewPlanPermissionsAssignment =
  typeof planPermissionsAssignment.$inferInsert;

/**
 * Per-interval pricing for plans (monthly/yearly). `price_after_discount` is
 * the amount SkipCash actually charges (see planPriceFor in
 * lib/billing/skipcash-billing.ts) as well as the public display price.
 *
 * NOT to be confused with `pricingPlans` (`pricing_plans` table) above — that
 * table is the plan catalog (name/slogan/features); this one is the
 * per-(plan, billing interval) price rows (the legacy stripe_* id columns are
 * unused).
 */
export const planPricing = pgTable(
  "plan_pricing",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => pricingPlans.id, { onDelete: "cascade" }),
    billingInterval: text("billing_interval").notNull(),
    price: numeric("price", { precision: 20, scale: 4 }).notNull(),
    priceAfterDiscount: numeric("price_after_discount", {
      precision: 20,
      scale: 4,
    }).notNull(),
    billingDays: smallint("billing_days").notNull(),
    trialDays: smallint("trial_days").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    /* Real Stripe catalog objects for this (plan, interval), created in the
       Stripe Dashboard and referenced directly by app/api/billing/checkout.
       Stored per-row (not on pricingPlans) since monthly/yearly can use
       different Prices (and historically have used different Products too —
       the current catalog shares one Product per plan across intervals, but
       that's a Stripe Dashboard choice, not an app-level assumption). Yearly
       uses a native interval=month, interval_count=14 recurring Price (14
       months of service per charge) — no Subscription Schedule needed. */
    stripeProductId: text("stripe_product_id"),
    stripePriceId: text("stripe_price_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("plan_pricing_plan_id_billing_interval_key").on(
      table.planId,
      table.billingInterval,
    ),
  ],
);

export type PlanPricing = typeof planPricing.$inferSelect;
export type NewPlanPricing = typeof planPricing.$inferInsert;

/**
 * Catalog of non-plan add-ons (credit boosters, extra business, onboarding,
 * whitelabel), each mapped to a real Stripe Product/Price created in the
 * Stripe Dashboard — mirrors planPricing's role for the 3 subscription plans.
 * `addonCode` is a stable app-side key (e.g. "credits_1k", "extra_business")
 * referenced by the checkout routes and the webhook.
 */
export const addonPricing = pgTable("addon_pricing", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  addonCode: text("addon_code").notNull().unique(),
  kind: text("kind").notNull(), // 'one_time' | 'recurring'
  amount: numeric("amount", { precision: 20, scale: 4 }).notNull(),
  /** Credits granted per period — only set for the credits_* addons. */
  credits: integer("credits"),
  /** Display label for the addon's purchase button, e.g. "1,000 credits". */
  label: text("label").notNull(),
  stripeProductId: text("stripe_product_id"),
  stripePriceId: text("stripe_price_id"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export type AddonPricing = typeof addonPricing.$inferSelect;
export type NewAddonPricing = typeof addonPricing.$inferInsert;

/**
 * User profile (auth user identity). Optional org_id / auth_id (FKs enforced in DB).
 */
export const userProfile = pgTable("user_profile", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  isActive: boolean("is_active").notNull().default(true),
  status: statusValuesEnum("status").notNull().default("ACTIVE"),
  /** Tenant admin rank (org owner > admin > member): admins hold every
   *  permission; only the org owner may manage admin accounts. */
  isAdmin: boolean("is_admin").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  emailId: text("email_id").notNull(),
  orgId: uuid("org_id"),
  /**
   * The Supabase `auth.users` id this profile signs in as.
   *
   * NULL MEANS DELETED, and the DATABASE is what writes that null:
   * `user_profile_auth_id_fkey` references auth.users(id) ON DELETE SET NULL
   * (supabase/migrations/20260901000100_user_profile_auth_id_fk.sql), so the
   * column either points at a live auth user or is null — never at an id that
   * no longer resolves. Deletion paths therefore do NOT null it by hand;
   * deleting the auth user is what marks the profile deleted.
   *
   * That is the marker every auth-path loader gates on with
   * `.not("auth_id", "is", null)` — lib/profile/queries.ts,
   * lib/access/route-guard.ts, lib/team/validation.ts, lib/business/queries.ts,
   * lib/profile/actions.ts, team-detail/queries.ts.
   *
   * SET NULL, not CASCADE: the profile outlives its auth user on purpose. It
   * holds org membership, team assignments, conversation custody and audit
   * attribution that rows across the schema FK to.
   *
   * (The constraint lives only in SQL — Drizzle has no handle on the `auth`
   * schema. `admin_users.auth_id` is the same shape for the same reason.)
   */
  authId: uuid("auth_id"),
  authProvider: text("auth_provider").default("email"),
  ssoProviderId: text("sso_provider_id"),
  invitedBy: uuid("invited_by"),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  displayName: text("display_name"),
  /** User's mobile number (Profile settings). */
  mobile: text("mobile"),
  /* Widget-worker agent-routing fields: the rc-widget-websocket worker
     selects on these (plus user_team_assignments.is_agent) to find
     assignable agents. */
  agentMaxCapacity: smallint("agent_max_capacity"),
  agentRole: agentRoleEnum("agent_role"),
  agentAvailabilityStatus: agentAvailabilityStatusEnum(
    "agent_availability_status",
  ).default("AVAILABLE"),
  /** ORG-scoped role for this user (NULL = none); team roles live in user_team_assignments. */
  globalRoleId: uuid("global_role_id").references((): AnyPgColumn => roles.id, {
    onDelete: "set null",
  }),
  /**
   * Account kind: ORG-level users operate across the org, TEAM-level users
   * are locked to their team. Declared explicitly (reuses the role_scope
   * enum); a DB CHECK allows global_role_id only when this is 'ORG'.
   */
  userLevel: roleScopeEnum("user_level").notNull().default("TEAM"),
});

/**
 * Maps an external messaging-channel account to a business (team) so inbound
 * webhooks can be routed to the right business + AI. One row per connected
 * channel account, managed from Settings → Integrations via
 * lib/channels/actions.ts. `externalId` is the provider account identifier
 * used to match an inbound payload (a WhatsApp phone-number id, a Telegram bot
 * id, a Twilio number, an inbound email address, a Facebook page id, etc.).
 * channel ∈ whatsapp | instagram | facebook | telegram | line | twitter | sms
 * | voice | email.
 *
 * Provider tokens live in Supabase Vault under
 * `channel_<team_id>_<connection_id>`; `credentials` only holds a masked
 * display map, and `metadata` records audit info (ipAddress, userAgent,
 * location city/country) for every create/update.
 */
export const channelConnections = pgTable(
  "channel_connections",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    /** Provider account id used to route an inbound message to this team. */
    externalId: text("external_id").notNull(),
    displayName: text("display_name"),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * How the provider token was acquired / who manages it:
     *   'manual'        — hand-entered (the default).
     *   'nango'         — IG/FB OAuth via Nango.
     *   'dualhook'      — WhatsApp onboarded + token-managed by Dualhook.
     *   'meta_embedded' — WhatsApp via our own Meta Embedded Signup app.
     *   'telegram_business' — a Telegram account linked to our shared bot via
     *                     Telegram Business; external_id = business_connection_id
     *                     and the token is the platform bot's (Vault
     *                     channel_app_telegram), so the row has no secret of its own.
     * (DB CHECK channel_connections_auth_provider_check enforces this set.)
     * Either way the real token lives in Vault and the chat worker reads only
     * Vault — no provisioning backend ever enters the message path.
     */
    authProvider: text("auth_provider").notNull().default("manual"),
    /**
     * WhatsApp only: the transport carrying this row's traffic — 'meta_cloud'
     * (tenant's own Meta app), 'getgabs' (staff-onboarded from the admin app) or
     * 'rc_whatsapp' (our own service, future). NULL for every other channel.
     * Separate from auth_provider (how the credentials were obtained). Written
     * by the admin app; the dashboard only reads it. (DB CHECK
     * channel_connections_provider_check.)
     */
    provider: text("provider"),
    /** Set when the row is switched between providers; NULL if never migrated. */
    migratedFromProvider: text("migrated_from_provider"),
    migratedAt: timestamp("migrated_at", { withTimezone: true }),
    /** Nango connection id — join key for the /api/nango/webhook re-mirror. */
    nangoConnectionId: text("nango_connection_id"),
    /** Nango integration key (e.g. 'instagram', 'facebook') for this connection. */
    nangoProviderConfigKey: text("nango_provider_config_key"),
    /**
     * WhatsApp Business Account id. Migration-invariant anchor: a dualhook ->
     * meta_embedded swap keeps the same waba_id and external_id (phone_number_id).
     * NULL for non-WhatsApp / legacy rows.
     */
    wabaId: text("waba_id"),
    /**
     * Connection id inside the provisioning system (e.g. Dualhook connectionId) —
     * join key for lifecycle webhooks and reveal-secrets. NULL for manual/meta_embedded.
     */
    provisioningRef: text("provisioning_ref"),
    /** When the Vault access token expires (drives the dualhook refresh sweep); NULL if long-lived. */
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /** Masked display map only — real tokens are in Supabase Vault. */
    credentials: jsonb("credentials").notNull().default({}),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    // A given provider account maps to exactly one team — used for routing.
    uniqueIndex("uq_channel_connections_channel_external").on(
      table.channel,
      table.externalId,
    ),
    // Refresh-webhook lookup. NOT unique: one Nango connection (one Meta login)
    // can back several pages/IG accounts, i.e. several rows.
    index("idx_channel_connections_nango_connection")
      .on(table.nangoConnectionId)
      .where(sql`${table.nangoConnectionId} IS NOT NULL`),
    // WABA lookup (migration + "all numbers under this WABA"). NOT unique: one
    // WABA backs several phone-number rows.
    index("idx_channel_connections_waba")
      .on(table.wabaId)
      .where(sql`${table.wabaId} IS NOT NULL`),
    // Lifecycle-webhook / reveal-secrets lookup by the provisioning system's id.
    index("idx_channel_connections_provisioning_ref")
      .on(table.provisioningRef)
      .where(sql`${table.provisioningRef} IS NOT NULL`),
    index("idx_channel_connections_team").on(table.teamId),
  ],
);

export type ChannelConnectionRow = typeof channelConnections.$inferSelect;

/**
 * A business asking our team to set up WhatsApp for it. Written here, closed by
 * the admin app when the connection is saved. At most one 'pending' row per
 * team (partial unique index in the DB), so a repeat click is a no-op.
 */
export const whatsappOnboardingRequests = pgTable(
  "whatsapp_onboarding_requests",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by"),
    status: text("status").notNull().default("pending"),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_whatsapp_onboarding_requests_pending")
      .on(table.teamId)
      .where(sql`${table.status} = 'pending'`),
  ],
);

export type WhatsappOnboardingRequestRow =
  typeof whatsappOnboardingRequests.$inferSelect;
export type NewChannelConnectionRow = typeof channelConnections.$inferInsert;

/**
 * One-time codes behind the "Connect Telegram" deep link
 * (t.me/<bot>?start=<code>). Only the SHA-256 is stored; the chat worker
 * redeems a code with one conditional UPDATE, so it works once and for 10
 * minutes. See supabase/migrations/20261005000000_telegram_business.sql.
 */
export const telegramLinkCodes = pgTable(
  "telegram_link_codes",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by"),
    codeHash: text("code_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_telegram_link_codes_team").on(table.teamId)],
);

/**
 * Telegram account ↔ business (set by the bot's /start <code>) plus the latest
 * business_connection Telegram sent for that account. One Telegram account
 * belongs to one business. The chat worker owns every write except the
 * dashboard's disconnect, which clears team_id.
 */
export const telegramBusinessLinks = pgTable(
  "telegram_business_links",
  {
    telegramUserId: bigint("telegram_user_id", { mode: "number" }).primaryKey(),
    /** NULL until /start redeems a code, and again after a dashboard disconnect. */
    teamId: uuid("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    linkedBy: uuid("linked_by"),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    businessConnectionId: text("business_connection_id").unique(),
    userChatId: bigint("user_chat_id", { mode: "number" }),
    isEnabled: boolean("is_enabled").notNull().default(false),
    canReply: boolean("can_reply").notNull().default(false),
    telegramUsername: text("telegram_username"),
    displayName: text("display_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [index("idx_telegram_business_links_team").on(table.teamId)],
);

export type UserProfile = typeof userProfile.$inferSelect;
export type NewUserProfile = typeof userProfile.$inferInsert;

/* NOTE: org_plan_id defaults to 'free' on insert and is kept in sync by the
   SkipCash billing engine (lib/billing/skipcash-billing.ts: recordPaidPayment
   activation, changePlan, and the runDueBilling cron) whenever the plan
   subscription activates, changes, cancels, or expires. The same code paths
   also upsert a row in organization_subscriptions (subscriptionStatus/
   paymentStatus/period) — the two are updated together, not derived from one
   another. Do not update org_plan_id from arbitrary API routes. */
/**
 * Organizations — billing anchor and organization identity (name, description).
 * Team-specific business identity still lives on individual teams rows.
 */
export const organizations = pgTable("organizations", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  isActive: boolean("is_active").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  queueResponse: jsonb("queue_response"),
  queueJobStatus: statusEnum("queue_job_status").notNull().default("PENDING"),
  /* NOTE: Single source of truth for "which pricing plan applies to this organization" for
       product limits. Kept in sync by the Stripe webhook (see the NOTE above this table).
       Defaults to free tier when the row is created before any paid subscription exists. */
  orgPlanId: text("org_plan_id")
    .notNull()
    .default("free")
    .references(() => pricingPlans.id, { onDelete: "restrict" }),
  ownerId: uuid("owner_id"),
  /* NOTE: Org-wide soft-delete. Set when the org OWNER deletes their account
     (lib/org/deletion.ts) — the org is the tenant, so deleting the owner
     retires everything under it rather than orphaning it. `is_deleted = true`
     is a hard stop everywhere: the dashboard auth path refuses the session,
     public API keys stop authenticating, and no checkout or renewal may run.
     `commentOnDeleted` records WHY in prose (self-service, automated cleanup,
     support action) — it outlives the deleted auth user and is the only
     record of the cause left behind. Rows are never hard-deleted: invoices,
     conversations and audit rows all FK to org_id. */
  isDeleted: boolean("is_deleted").notNull().default(false),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  commentOnDeleted: text("comment_on_deleted"),
  /* NOTE: Last human actor who changed this row; NULL for system/webhook updates. */
  updatedBy: uuid("updated_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  name: text("name"),
  description: text("description"),
  /* Stripe billing linkage. Set by the billing checkout route + webhook; null
     until the org first goes through Stripe Checkout. */
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  /* Add-on grants (set by the Stripe webhook). `purchasedCredits` is added on
     top of the plan's pooled credit allowance; `extraBusinesses` raises the
     allowed business (vendor client) count; `onboardingPurchased` records the
     one-time onboarding fee. */
  purchasedCredits: integer("purchased_credits").notNull().default(0),
  extraBusinesses: integer("extra_businesses").notNull().default(0),
  onboardingPurchased: boolean("onboarding_purchased").notNull().default(false),
  /* Recurring AI credit booster (addon_pricing.addon_code, e.g. "credits_3k").
     Null = "No Booster". One active booster subscription per org — its price
     re-grants purchasedCredits on every renewal (see the Stripe webhook). */
  boosterTier: text("booster_tier"),
  stripeBoosterSubscriptionId: text("stripe_booster_subscription_id"),
  /* Org-level whitelabel add-on subscription (not per-business — see
     lib/plans/whitelabel.ts). Null when not purchased; irrelevant on plans
     where whitelabel_enabled is already included via plan_permissions
     (Scale/Enterprise) — isWhitelabelActiveForOrg() checks both. */
  stripeWhitelabelSubscriptionId: text("stripe_whitelabel_subscription_id"),
  /* SkipCash saved-card-on-file. `skipcashTokenId` is the MIT token captured on
     the first hosted payment (mit: true) and used by the recurring billing cron
     for every renewal charge; brand/last4 are display-only. One card per org —
     a newer successful payment's token replaces the old one. */
  skipcashTokenId: text("skipcash_token_id"),
  /* Failed renewal attempts (one per day) before the subscription drops to
     Free. Null = the platform default (app_config billing.grace_attempts).
     Written only by the admin app; see lib/billing/grace-attempts.ts. */
  billingGraceAttempts: integer("billing_grace_attempts"),
  cardBrand: text("card_brand"),
  cardLast4: text("card_last4"),
  /* Billing contact sent on every SkipCash payment (CIT and MIT both require
     FirstName/LastName/Phone/Email). Snapshotted at first checkout from the
     acting user's profile; editable later from Settings → Billing. */
  billingFirstName: text("billing_first_name"),
  billingLastName: text("billing_last_name"),
  billingPhone: text("billing_phone"),
  billingEmail: text("billing_email"),
  /* Company name shown on invoices (bill_to.organization). Editable from
     Settings → Billing; invoices fall back to `name` when null. */
  billingCompany: text("billing_company"),
  /* Billing address, entered by the customer (Settings → Billing). Snapshotted
     into invoices.bill_to on every invoice so past invoices never change, and
     forwarded to SkipCash on create-payment — Street/City/State/Country/
     PostalCode are REQUIRED there for US/UK/CA cards. Country is ISO 3166-1
     alpha-2. */
  billingAddress1: text("billing_address1"),
  billingAddress2: text("billing_address2"),
  billingCity: text("billing_city"),
  billingState: text("billing_state"),
  billingCountry: text("billing_country"),
  billingPostalCode: text("billing_postal_code"),
  /* Data-driven resource quotas for this org (plan-driven; raised on request).
     Keys are resource slugs, values are the max a single TEAM may hold —
     external_api, webhooks and api_keys are all team-scoped (api_keys counts
     active keys). Missing key ⇒ the code default for that resource. See
     lib/integrations/limits.ts. */
  connectionConfig: jsonb("connection_config")
    .notNull()
    .default({ external_api: 1, webhooks: 1, api_keys: 1 })
    .$type<Record<string, number>>(),
});

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;

/**
 * Tracks which Stripe subscriptions have granted an "additional business"
 * add-on, so the webhook can increment `organizations.extra_businesses` exactly
 * once per subscription (on first activation) and decrement it on cancellation,
 * regardless of how many times Stripe re-delivers the event.
 */
export const extraBusinessSubscriptions = pgTable(
  "extra_business_subscriptions",
  {
    subscriptionId: text("subscription_id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export type ExtraBusinessSubscription =
  typeof extraBusinessSubscriptions.$inferSelect;

/**
 * Permission catalog: one row per assignable permission slug.
 * `allowedScope` restricts where the permission can be assigned.
 * `updated_at` is maintained by DB trigger.
 */
export const permissionSlugs = pgTable("permission_slugs", {
  slug: citext("slug").primaryKey(),
  category: text("category").notNull(),
  label: text("label").notNull(),
  description: text("description"),
  allowedScope: permissionScopeEnum("allowed_scope").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /** Display order of the module (category) in the permission matrix. */
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at"),
});

export type PermissionSlug = typeof permissionSlugs.$inferSelect;
export type NewPermissionSlug = typeof permissionSlugs.$inferInsert;

/**
 * Permission implications: granting the parent slug also grants the child
 * slug (transitively). Read at access-check time by expandPermissionSlugs()
 * so "edit implies read"-style rules are data, not code.
 * `updated_at` is maintained by DB trigger.
 */
export const permissionSlugHierarchy = pgTable(
  "permission_slug_hierarchy",
  {
    parentPermissionSlug: citext("parent_permission_slug")
      .notNull()
      .references(() => permissionSlugs.slug, { onDelete: "cascade" }),
    childPermissionSlug: citext("child_permission_slug")
      .notNull()
      .references(() => permissionSlugs.slug, { onDelete: "cascade" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at"),
  },
  (table) => [
    primaryKey({
      columns: [table.parentPermissionSlug, table.childPermissionSlug],
    }),
  ],
);

export type PermissionSlugHierarchy =
  typeof permissionSlugHierarchy.$inferSelect;
export type NewPermissionSlugHierarchy =
  typeof permissionSlugHierarchy.$inferInsert;

/** Matches `teams.ai_agent_type` (e.g. TEXT, VOICE, HYBRID). */
export type AiAgentType = "TEXT" | "VOICE" | "TEXTANDVOICE";

/** System domain catalog (public.system_domains). */
export const systemDomains = pgTable("system_domains", {
  key: citext("key").primaryKey(),
  displayName: text("display_name").notNull(),
  description: text("description"),
  configJson: jsonb("config_json").notNull().default({}),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  defaultSystemInstruction: text("default_system_instruction"),
  defaultAnswerPrompt: text("default_answer_prompt"),
  defaultIntentFilterPrompt: text("default_intent_filter_prompt"),
  domainRoutingConfig: jsonb("domain_routing_config").notNull().default({}),
  defaultExtractionPrompt: text("default_extraction_prompt"),
});

export type SystemDomain = typeof systemDomains.$inferSelect;
export type NewSystemDomain = typeof systemDomains.$inferInsert;

/** System AI tone catalog (public.system_ai_tones). */
export const systemAiTones = pgTable("system_ai_tones", {
  key: citext("key").primaryKey(),
  displayName: text("display_name").notNull(),
  aiPrompt: text("ai_prompt"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export type SystemAiTone = typeof systemAiTones.$inferSelect;
export type NewSystemAiTone = typeof systemAiTones.$inferInsert;

export const teams = pgTable("teams", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  isActive: boolean("is_active").notNull().default(true),
  /** Master switch for every customer-facing communication channel (web widget,
   *  WhatsApp, Instagram, Messenger, …). When false the widget worker refuses to
   *  resolve the widget token and no channel_connections row for the team
   *  resolves, so end users see and reach nothing. Distinct from `isActive`/
   *  `status` (account lifecycle) and from channel_connections.is_active
   *  (per-channel connect state). See drizzle/teams_channels_enabled.sql. */
  channelsEnabled: boolean("channels_enabled").notNull().default(true),
  /** Gate on ADDING knowledge base material. When false every ingestion path
   *  (file, image, reference link, manual text/FAQ) is refused for this
   *  business; retrieval and already-indexed rows are unaffected. Distinct from
   *  `isActive`/`status` (account lifecycle) and `channelsEnabled` (customer-
   *  facing channels), and from suspending existing knowledge
   *  (knowledgeDocumentChunks.isAdminApproved = false). Must be
   *  re-checked server-side in every ingestion action, not only in the UI.
   *  See supabase/migrations/20260909000000_teams_kb_upload_gate.sql. */
  isKbUploadEnabled: boolean("is_kb_upload_enabled").notNull().default(true),
  /** Per-business gate on appointment booking. When false the AI never offers
   *  slots and every booking mutation is refused for this business; existing
   *  appointments stay visible and manageable. Defaults to FALSE — booking is
   *  opt-in, switched on once the business has a resource with a calendar,
   *  which is the opposite direction from `isKbUploadEnabled` (that one
   *  protects an existing capability; this one opens a new one). Platform-wide
   *  equivalent: the `booking.enabled` app_config key. Both must be true —
   *  see lib/booking/eligibility.ts.
   *  See supabase/migrations/20260920000000_booking_foundation.sql. */
  isBookingEnabled: boolean("is_booking_enabled").notNull().default(false),
  /** Per-business gate on creating NEW tickets (agent-created and AI/queue-
   *  created). When false nothing opens a ticket for this business; existing
   *  tickets stay manageable. Defaults to TRUE — ticketing is an existing
   *  capability, so this protects it like `isKbUploadEnabled`. Platform-wide
   *  equivalent: the `tickets.enabled` app_config key. Both must be true —
   *  see lib/tickets/eligibility.ts.
   *  See supabase/migrations/20261021000000_tickets_creation_gate.sql. */
  isTicketsEnabled: boolean("is_tickets_enabled").notNull().default(true),
  /* Per-business gate on AI label creation (the chat worker may create a new
     conversation label when none fits). Off by default. Applying existing
     labels is unaffected; platform kill switch: app_config labels.ai_enabled. */
  isAiLabelCreationEnabled: boolean("is_ai_label_creation_enabled")
    .notNull()
    .default(false),
  /** Per-business gate on questionnaires. When false the business cannot
   *  create or publish a questionnaire and its public links refuse new
   *  answers; existing questionnaires and responses stay readable and
   *  exportable. Opt-in (default FALSE). Platform-wide equivalent: the
   *  `questionnaires.enabled` app_config key. Both must be true — see
   *  lib/questionnaires/gate.ts.
   *  See supabase/migrations/20261013000000_questionnaires.sql. */
  isQuestionnairesEnabled: boolean("is_questionnaires_enabled")
    .notNull()
    .default(false),
  website: text("website"),
  address1: text("address1"),
  address2: text("address2"),
  country: text("country"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  locale: text("locale").notNull().default("en"),
  /* NOTE: Soft-delete — row stays for audit; API excludes is_deleted from listings and blocks PATCH. */
  isDeleted: boolean("is_deleted").notNull().default(false),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: uuid("deleted_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  /* NOTE: True for the single canonical business identity row per organization (signup / POST organization). */
  isMaster: boolean("is_master").notNull().default(false),
  customInstructions: text("custom_instructions"),
  fallbackResponse: text("fallback_response"),
  /** Team-wide fallback for per-agent chat capacity (widget worker routing). */
  agentMaxCapacity: smallint("agent_max_capacity").notNull().default(1),
  /** Admin-team prompt override for the extraction pipeline (no wizard UI). */
  extractionPromptOverride: text("extraction_prompt_override"),
  questionEnrichPrompt: text("question_enrich_prompt"),
  ssoEnabled: boolean("sso_enabled").notNull().default(false),
  ssoConfig: jsonb("sso_config"),
  ssoAutoProvision: boolean("sso_auto_provision").notNull().default(false),
  ssoProviderId: text("sso_provider_id"),
  status: statusValuesEnum("status").notNull().default("ACTIVE"),
  contactEmail: text("contact_email"),
  description: text("description"),
  contactPhone: text("contact_phone"),
  aiAgentType: text("ai_agent_type").$type<AiAgentType>(),
  businessIndustry: jsonb("business_industry").$type<{
    key: string;
    displayName: string;
    // Free-text description for the "Others" industry option (key === "other").
    customLabel?: string;
  }>(),
  /* ── Per-business AI Setup configuration (jsonb, see lib/ai-setup/types.ts) ── */
  /* AI Agent runtime: persona name, channels, voice, languages, cache, aiAssist. */
  agentRuntimeConfig: jsonb("agent_runtime_config"),
  /* Enterprise data tokenization (NULL = off). Vault URL and settings; the
     credential lives in Supabase Vault, referenced by secretId. Written by the
     admin panel only. See lib/tokenization/config.ts. */
  tokenizationConfig: jsonb("tokenization_config"),
  /* AI Agent behaviour: ai_temp, tone_of_voice, behaviour_on_no_information
     (wizard Creativity + Tone of Voice + When No Information cards). */
  agentBehaviourConfig: jsonb("agent_behaviour_config"),
  /* Customer Service: triggers & alerts, ticketing, SLA, AI-close. */
  customerServiceConfig: jsonb("customer_service_config"),
  /* What every ticket collects ({ standard[], additional[] }, each field
     { key, label, type, required }). Split out of customer_service_config by
     drizzle/teams_ticket_fields_column.sql; reads fall back to the legacy blob
     key until that migration's final strip step has run. */
  ticketFields: jsonb("ticket_fields"),
  /* Ticket-level config ({ csat: { enabled, emailSubject, emailBody } }).
     Ticket CSAT is delivered by email on ticket resolve/close, separate from the
     conversation CSAT in customer_service_config (drizzle/tickets_csat.sql). */
  ticketConfig: jsonb("ticket_config"),
  /* Customer Service email templates ({ ticketCreated, ticketResolved,
     couldNotReach, customTemplates[] }). Split out of customer_service_config
     by drizzle/teams_email_templates_column.sql; reads fall back to the legacy
     blob key until that migration's final strip step has run. */
  emailTemplates: jsonb("email_templates"),
  /* Email delivery config: non-secret SMTP settings ({ smtp: {...} }). The SMTP
     password lives in Supabase Vault (smtp_<teamId>), never here. */
  emailConfig: jsonb("email_config"),
  /* Customer Reviews: reply mode, escalation, approval workflow, behaviour, per-star templates. */
  reviewsConfig: jsonb("reviews_config"),
  /* Pre-chat / in-chat data collection: toggle, timing, standard + custom fields. */
  dataCollectionConfig: jsonb("data_collection_config"),
});

export type Team = typeof teams.$inferSelect;
export type NewTeam = typeof teams.$inferInsert;

/**
 * Roles: org-defined (org_id set) or system roles (org_id null, is_system).
 * `scope` forces the role to be strictly for org use or team use.
 */
export const roles = pgTable("roles", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  name: text("name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  createdBy: uuid("created_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at"),
  updatedBy: uuid("updated_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  scope: roleScopeEnum("scope").notNull(),
  description: text("description"),
  /** System roles cannot be deleted. */
  isSystem: boolean("is_system").notNull().default(false),
  /** NULL for system roles. */
  orgId: uuid("org_id").references(() => organizations.id, {
    onDelete: "cascade",
  }),
  isDeleted: boolean("is_deleted").notNull().default(false),
  deletedAt: timestamp("deleted_at"),
  deletedBy: uuid("deleted_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
});

export type Role = typeof roles.$inferSelect;
export type NewRole = typeof roles.$inferInsert;

/** Permissions granted by a role. */
export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionSlug: citext("permission_slug")
      .notNull()
      .references(() => permissionSlugs.slug, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permissionSlug] }),
  ],
);

export type RolePermission = typeof rolePermissions.$inferSelect;
export type NewRolePermission = typeof rolePermissions.$inferInsert;

/**
 * User ↔ team junction: membership plus the localized role for that
 * specific team ONLY. Org membership derives from user_profile.org_id.
 */
export const userTeamAssignments = pgTable(
  "user_team_assignments",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => userProfile.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    roleId: uuid("role_id").references(() => roles.id, {
      onDelete: "cascade",
    }),
    /** Takes live chats for THIS team (per-team agent enrolment). ORG-level
     *  agents serve every team and don't use this flag. */
    isAgent: boolean("is_agent").notNull().default(false),
    assignedAt: timestamp("assigned_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.teamId] })],
);

export type UserTeamAssignment = typeof userTeamAssignments.$inferSelect;
export type NewUserTeamAssignment = typeof userTeamAssignments.$inferInsert;

/**
 * DB view `user_role_status`: every role a user holds regardless of level —
 * their global ORG role (source 'GLOBAL', team_id NULL) and each
 * team-assignment role (source 'TEAM'). `isValid` is computed in SQL: the
 * role has the correct scope for its source, is active, not deleted, and
 * belongs to the user's org or is a system role. Permission loading only
 * trusts rows where isValid.
 */
export const userRoleStatus = pgView("user_role_status", {
  userId: uuid("user_id").notNull(),
  orgId: uuid("org_id"),
  userLevel: roleScopeEnum("user_level").notNull(),
  source: text("source").notNull(),
  teamId: uuid("team_id"),
  roleId: uuid("role_id").notNull(),
  roleName: text("role_name").notNull(),
  roleScope: roleScopeEnum("role_scope").notNull(),
  roleIsSystem: boolean("role_is_system").notNull(),
  roleIsActive: boolean("role_is_active").notNull(),
  roleIsDeleted: boolean("role_is_deleted").notNull(),
  isValid: boolean("is_valid").notNull(),
}).existing();

export type UserRoleStatus = typeof userRoleStatus.$inferSelect;

/** Every subscription kind tracked in organizationSubscriptions. */
export const subscriptionKindEnumValues = [
  "plan",
  "credit_booster",
  "extra_business",
  "whitelabel",
  /* One-time purchases (no renewal; next_charge_at stays null). Added for
     SkipCash, where the onboarding fee needs a ledger row to correlate the
     hosted payment back to its purchase intent via the webhook. */
  "onboarding",
  /* One-time nominal charge whose sole purpose is re-tokenizing a new card on
     the SkipCash hosted page ("update card" without an outstanding renewal).
     Grants no entitlements. */
  "card_update",
] as const;
export type SubscriptionKind = (typeof subscriptionKindEnumValues)[number];

/**
 * Per-org subscription status ledger for ALL subscription kinds (plan,
 * credit booster, extra business, whitelabel), kept in sync by the SkipCash
 * billing engine (lib/billing/skipcash-billing.ts). One row per subscription
 * id (`scs_<uuid>`, uniquely indexed; legacy Stripe-era rows keep their
 * `sub_...` ids), not a full history of past subscriptions — it always
 * reflects the CURRENT status/period of whichever subscription id it's keyed
 * on.
 *
 * `kind` discriminates the row; only the columns relevant to that kind are
 * populated: `planId` for "plan", `tier` for "credit_booster". "whitelabel"
 * and "extra_business" need neither — both are org-scoped (whitelabel used
 * to be per-business; it isn't anymore, see lib/plans/whitelabel.ts) — just
 * orgId + kind is enough for those.
 *
 * This table is ADDITIVE for extra_business specifically: `organizations
 * .extraBusinesses` is still incremented/decremented via the separate
 * `extraBusinessSubscriptions` idempotency ledger (unchanged, see the
 * webhook's handleExtraBusinessChange) — this table adds status/period
 * history alongside that, it doesn't replace the counter.
 */
export const organizationSubscriptions = pgTable(
  "organization_subscriptions",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().$type<SubscriptionKind>(),
    /* Only set when kind = "plan". */
    planId: text("plan_id").references(() => pricingPlans.id, {
      onDelete: "restrict",
    }),
    /* Only set when kind = "credit_booster" ("1k" | "3k" | "8k"). */
    tier: text("tier"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    subscriptionId: text("subscription_id"),
    paymentStatus: paymentStatusEnum("payment_status").default("PENDING"),
    subscriptionStatus: subscriptionStatusEnum("subscription_status").default(
      "PENDING",
    ),
    requestPayload: jsonb("request_payload"),
    pgResponse: jsonb("pg_response"),
    webhookPayload: jsonb("webhook_payload"),
    amount: numeric("amount", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    conversionRate: numeric("conversion_rate", { precision: 20, scale: 4 })
      .notNull()
      .default("1"),
    currency: text("currency").notNull().default("USD"),
    /* Settlement audit trail (mirrors invoices): `amount`/`currency` are the
       tenant-facing USD record; these hold what the gateway actually charged
       on the last successful charge (QAR for SkipCash). Never shown to users. */
    chargedAmount: numeric("charged_amount", { precision: 20, scale: 4 }),
    chargedCurrency: text("charged_currency"),
    startsAt: date("starts_at").notNull(),
    endsAt: date("ends_at").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledResponseObj: jsonb("cancelled_response_obj"),
    /* ── SkipCash recurring-billing schedule ──────────────────────────────
       SkipCash has no native subscriptions: the daily billing cron selects
       ACTIVE rows with next_charge_at <= today and charges them via MIT
       (lib/billing/skipcash-billing.ts). */
    /** "monthly" | "yearly". Yearly charges 12 months' price for 14 months of service. */
    billingInterval: text("billing_interval").notNull().default("monthly"),
    /** Next date the cron should charge; null for one-time kinds (onboarding). */
    nextChargeAt: date("next_charge_at"),
    /** Consecutive failed MIT attempts; reset to 0 on success. ≥ 5 → downgrade. */
    failedAttempts: smallint("failed_attempts").notNull().default(0),
    /** Downgrade target (kind = "plan"): applied at the next renewal, not immediately. */
    pendingPlanId: text("pending_plan_id").references(() => pricingPlans.id, {
      onDelete: "set null",
    }),
    /** True → don't renew at next_charge_at; expire the row instead. */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /* ── Coupon audit trail ───────────────────────────────────────────────
       Coupon applied at this subscription's FIRST checkout, if any. The
       discount applies to the first charge only — renewals always bill the
       full catalog price. coupon_id is a plain uuid (no FK) so deleting the
       coupon later keeps the audit trail intact. */
    couponId: uuid("coupon_id"),
    couponCode: text("coupon_code"),
    /** USD amount taken off the first charge. */
    couponDiscount: numeric("coupon_discount", { precision: 20, scale: 4 }),
  },
  (table) => [
    index("idx_org_subscriptions_next_charge_at")
      .on(table.nextChargeAt)
      .where(sql`${table.subscriptionStatus} = 'ACTIVE' and ${table.nextChargeAt} is not null`),
    // Plain (non-partial) unique index — Postgres already permits unlimited
    // NULL rows under a standard UNIQUE constraint, so no WHERE predicate is
    // needed, and this way Drizzle's onConflictDoUpdate({ target }) can match
    // it directly (a partial index requires the ON CONFLICT clause to repeat
    // the same WHERE, which Drizzle doesn't emit — confirmed by testing this
    // upsert against a partial version of this index, which failed with
    // "no unique or exclusion constraint matching the ON CONFLICT
    // specification").
    uniqueIndex("organization_subscriptions_subscription_id_key").on(
      table.subscriptionId,
    ),
  ],
);

export type OrganizationSubscription =
  typeof organizationSubscriptions.$inferSelect;
export type NewOrganizationSubscription =
  typeof organizationSubscriptions.$inferInsert;

/**
 * Add-on subscriptions (e.g. branding) scoped to org and optionally a team.
 * Mirrors `public.other_subscriptions`.
 */
export const otherSubscriptions = pgTable(
  "other_subscriptions",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    subscriptionId: text("subscription_id"),
    paymentStatus: paymentStatusEnum("payment_status").default("PENDING"),
    subscriptionStatus: subscriptionStatusEnum("subscription_status").default(
      "PENDING",
    ),
    requestPayload: jsonb("request_payload"),
    pgResponse: jsonb("pg_response"),
    webhookPayload: jsonb("webhook_payload"),
    amount: numeric("amount", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    conversionRate: numeric("conversion_rate", { precision: 20, scale: 4 })
      .notNull()
      .default("1"),
    currency: text("currency").notNull().default("USD"),
    /* Settlement audit trail — see organization_subscriptions. */
    chargedAmount: numeric("charged_amount", { precision: 20, scale: 4 }),
    chargedCurrency: text("charged_currency"),
    startsAt: date("starts_at").notNull(),
    endsAt: date("ends_at").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledResponseObj: jsonb("cancelled_response_obj"),
    subscriptionType: otherSubscriptionTypeEnum("subscription_type").notNull(),
  },
  (table) => [
    index("idx_other_subscriptions_ends_at")
      .on(table.endsAt)
      .where(sql`${table.subscriptionStatus} = 'ACTIVE'`),
    index("idx_other_subscriptions_org_status")
      .on(table.orgId, table.subscriptionStatus)
      .where(sql`${table.subscriptionStatus} = 'ACTIVE'`),
    index("idx_other_subscriptions_team_id").on(table.teamId),
    index("idx_other_subscriptions_subscription_id")
      .on(table.subscriptionId)
      .where(sql`${table.subscriptionId} is not null`),
    index("idx_other_subscriptions_subscription_type").on(
      table.subscriptionType,
    ),
  ],
);

export type OtherSubscription = typeof otherSubscriptions.$inferSelect;
export type NewOtherSubscription = typeof otherSubscriptions.$inferInsert;

/** One line on an invoice (snapshot — never recomputed after issue). */
export type InvoiceLineItem = {
  description: string;
  quantity: number;
  /** Per-unit amount as a decimal string, e.g. "49.00". */
  unitAmount: string;
  /** quantity * unitAmount as a decimal string. */
  amount: string;
};

/** Immutable billing-party snapshot captured when the invoice is issued. */
export type InvoiceBillTo = {
  name?: string | null;
  email?: string | null;
  organization?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  /** ISO 3166-1 alpha-2. */
  country?: string | null;
  postalCode?: string | null;
};

/**
 * Customer-facing invoices, issued on every SUCCESSFUL payment (SkipCash has no
 * invoice API, so these are our own records). One row per successful charge —
 * the first subscription payment (confirmed via the SkipCash webhook) and each
 * recurring MIT charge (from the billing cron worker). Amounts, line items and
 * bill-to are snapshotted so a re-priced plan never alters a past invoice.
 *
 * Idempotency: the unique index on `skipcash_payment_id` guarantees a single
 * invoice per SkipCash payment even if a webhook is redelivered.
 *
 * TWO numbers, deliberately: `invoice_number` is assigned atomically from
 * `invoice_number_seq` and is the internal number of record (monotonic, so it
 * leaks our invoice volume — keep it off customer documents), while
 * `public_invoice_number` is the random reference customers actually see.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /**
     * INTERNAL number of record, e.g. "INV-000042" (assigned from a DB
     * sequence). Monotonic, so it discloses our cumulative invoice count —
     * never show it to a customer; use `publicInvoiceNumber` for that. Kept
     * for legal/management use, where gapless sequential numbering matters.
     */
    invoiceNumber: text("invoice_number").notNull(),
    /**
     * Customer-facing reference, e.g. "RC-WYKD-M4X6-MGT2". Random and
     * unguessable, so two invoices reveal nothing about business volume.
     * Assigned by the DB default (`generate_public_invoice_number()`), so
     * every insert path gets one whether or not it asks.
     */
    publicInvoiceNumber: text("public_invoice_number")
      .notNull()
      .default(sql`public.generate_public_invoice_number()`),
    kind: text("kind").notNull().$type<SubscriptionKind>().default("plan"),
    /** Plan billed (when kind = "plan"). */
    planId: text("plan_id").references(() => pricingPlans.id, {
      onDelete: "set null",
    }),
    /** The organization_subscriptions row this invoice belongs to, if any. */
    subscriptionId: text("subscription_id"),
    /** SkipCash payment id (idempotency key) + our transaction reference. */
    skipcashPaymentId: text("skipcash_payment_id"),
    transactionId: text("transaction_id"),
    status: paymentStatusEnum("status").notNull().default("PAID"),
    currency: text("currency").notNull().default("USD"),
    /* ── Settlement audit trail ──────────────────────────────────────────
       Invoices always display in USD; SkipCash settles in QAR. These record
       what the gateway actually charged, for reconciliation against SkipCash
       settlement reports only — never shown to the end user. */
    /** USD→settlement-currency rate used for this charge. */
    conversionRate: numeric("conversion_rate", { precision: 20, scale: 4 })
      .notNull()
      .default("1"),
    /** Amount the gateway actually charged, in charged_currency. */
    chargedAmount: numeric("charged_amount", { precision: 20, scale: 4 }),
    /** Currency the gateway settled in (QAR for SkipCash). */
    chargedCurrency: text("charged_currency"),
    subtotal: numeric("subtotal", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    discount: numeric("discount", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    total: numeric("total", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    /** Coupon code that produced `discount`, shown on the receipt. */
    couponCode: text("coupon_code"),
    /** Human-readable coupon terms, e.g. "20% off" or "$10.00 off". */
    couponDiscount: text("coupon_discount"),
    lineItems: jsonb("line_items")
      .notNull()
      .$type<InvoiceLineItem[]>()
      .default(sql`'[]'::jsonb`),
    billTo: jsonb("bill_to").$type<InvoiceBillTo>(),
    /** Service period this invoice covers. */
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    /** Masked card the charge used, for the receipt (e.g. "Visa", "2151"). */
    cardBrand: text("card_brand"),
    cardLast4: text("card_last4"),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("invoices_invoice_number_key").on(table.invoiceNumber),
    uniqueIndex("invoices_public_invoice_number_key").on(
      table.publicInvoiceNumber,
    ),
    // Idempotency: one invoice per SkipCash payment. Postgres allows multiple
    // NULLs under a UNIQUE index, so manual/adjustment invoices (no payment id)
    // are unaffected.
    uniqueIndex("invoices_skipcash_payment_id_key").on(table.skipcashPaymentId),
    index("idx_invoices_org_issued_at").on(table.orgId, table.issuedAt),
  ],
);

export type Invoice = typeof invoices.$inferSelect;
export type NewInvoice = typeof invoices.$inferInsert;

export const userInboxAccess = pgTable(
  "user_inbox_access",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => userProfile.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    chatwootInboxId: integer("chatwoot_inbox_id").notNull(),
    grantedBy: uuid("granted_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("user_inbox_access_unique").on(
      table.userId,
      table.teamId,
      table.chatwootInboxId,
    ),
  ],
);

export type UserInboxAccess = typeof userInboxAccess.$inferSelect;
export type NewUserInboxAccess = typeof userInboxAccess.$inferInsert;

/**
 * pgvector `vector(768)` — matches Gemini `gemini-embedding-001` dimension count.
 * `toDriver` emits the bracketed textual form the server parser accepts.
 */
const vector768 = customType<{ data: number[] }>({
  dataType() {
    return "vector(768)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
});

/**
 * pgvector `vector(1024)` — matches Cloudflare Workers AI `@cf/baai/bge-m3`
 * (multilingual, dense) dimension count. Knowledge chunks are embedded with
 * bge-m3 on the ingest side (rc-knowledge-embedder worker) and queries with the
 * same model (rc-widget-websocket AI binding) — the model MUST stay in lock-step
 * on both sides or cosine similarity is meaningless. `toDriver` emits the
 * bracketed textual form the server parser accepts.
 */
const vector1024 = customType<{ data: number[] }>({
  dataType() {
    return "vector(1024)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
});

/**
 * knowledge_labels: team-scoped labels used as the source_label value on knowledge_document_chunks.
 * Active labels are subject to the plan limit `knowledge_chunk_label_limit`.
 * Soft-deleted via is_deleted + deleted_at/deleted_by (label rows are never hard-deleted).
 */
export const knowledgeLabels = pgTable("knowledge_labels", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey().notNull(),
  teamId: uuid("team_id")
    .references(() => teams.id)
    .notNull(),
  label: text("label").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  isDeleted: boolean("is_deleted").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  createdBy: uuid("created_by")
    .references(() => userProfile.id)
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: uuid("deleted_by").references(() => userProfile.id),
});

export type KnowledgeLabel = typeof knowledgeLabels.$inferSelect;
export type NewKnowledgeLabel = typeof knowledgeLabels.$inferInsert;

/**
 * knowledge_document_chunks: unified document store for all knowledge content types
 * (files, links, text, FAQ, images, promos). Each row represents one document
 * or chunk with its own embedding, approval lifecycle, and job status.
 */
export const knowledgeDocuments = pgTable("knowledge_document_chunks", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey().notNull(),

  // ownership / relations
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id),
  sourceLabel: uuid("source_label").references(() => knowledgeLabels.id),

  // Per-kind structured metadata envelope — { title, desc, error? }; meaning
  // varies by doc_tag (FAQ: title=question, desc=answer; REFLINK: title=crawl
  // URL; FILE: title=file name; IMAGE/PROMO/UPSELL: title=name, desc=
  // description; TEXT: title=label). `error` = indexer failure reason. The
  // retrievable text the AI reads always lives in `content`, not here.
  uploadedContent: jsonb("uploaded_content"),

  // file upload related
  filePath: text("file_path"),
  fileMeta: jsonb("file_meta"),
  /** R2 object size in bytes; 0 for non-file rows (TEXT/QA/REFLINK).
      Top-level (not in file_meta) so storage metering is a plain SQL SUM. */
  fileSizeBytes: bigint("file_size_bytes", { mode: "number" })
    .notNull()
    .default(0),

  // chunk / display related
  displayData: jsonb("display_data"),
  // bge-m3 (Cloudflare Workers AI) dense embedding — 1024-dim. See vector1024.
  embedding: vector1024("embedding"),

  // classification
  docTag: knowledgeDocTagEnum("doc_tag").notNull(),

  // statuses
  approvalStatus: approvalStatusEnum("approval_status")
    .notNull()
    .default("PROCESSING"),
  jobStatus: statusEnum("job_status").notNull().default("PENDING"),
  /** Platform-side switch over ONE knowledge item, written by the separate
      admin app and only ever READ here (like app_config). `false` takes the
      item off the air: every retrieval path ANDs it with
      `approval_status = 'APPROVED'`, so the row leaves keyword search, vector
      search and the prompt builder. Unlike approval_status it is NOT part of
      the ingestion lifecycle, so a re-crawl or re-run cannot flip it back.
      CHILD chunk rows inherit and follow their parent (DB triggers).
      See supabase/migrations/20260910000000_knowledge_chunks_is_admin_approved.sql. */
  isAdminApproved: boolean("is_admin_approved").notNull().default(true),

  // lifecycle
  isActive: boolean("is_active").notNull().default(true),
  isDeleted: boolean("is_deleted").notNull().default(false),

  // timestamps
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  jobCompletedAt: timestamp("job_completed_at", { withTimezone: true }),
  /** When indexing last SUCCEEDED for this row. Unlike `job_completed_at` (the
      first completion) this advances on every re-crawl — it is what the
      Knowledge Base shows as "Last indexed". Written by the DB trigger
      trg_knowledge_chunks_last_indexed_at, never by application code, because
      the Cloud Run handler is what flips a row to SUCCESS. See
      drizzle/knowledge_last_indexed_at.sql. */
  lastIndexedAt: timestamp("last_indexed_at", { withTimezone: true }),

  // audit users
  createdBy: uuid("created_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  updatedBy: uuid("updated_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  deletedBy: uuid("deleted_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),

  // chunk / file reference
  /** NULL on the SOURCE row created at upload time; pipeline-generated chunk
      rows point back at their source row's id (self-reference, no FK). */
  fileRefId: uuid("file_ref_id"),
  chunkIndex: integer("chunk_index"),
  content: text("content"),
  imageUrl: text("image_url"),
  offer: jsonb("offer"),
  ctaUrl: text("cta_url"),

  // Offer/upsell scheduling window (PROMO rows). Top-level columns — not inside
  // the `offer` JSONB — so the answer engine / widget can filter the active
  // window in SQL (end_date >= today AND start_date <= today). NULL elsewhere.
  startDate: date("start_date"),
  endDate: date("end_date"),

  // content type classification (set by extraction engine for links/files; set to 'faq' for FAQ/TEXT).
  // Defaults to 'faq' — the bucket the classifier is told covers everyday
  // customer questions — for rows inserted before extraction classifies them.
  // See drizzle/knowledge_chunks_default_content_type_faq.sql.
  extractedContentType: text("extracted_content_type").default("faq"),

  // metadata / errors
  errorDetails: jsonb("error_details"),
  // AI-call token/cost audit trail written by the Cloud Run pipeline — kept
  // deliberately even though no feature reads it.
  summaryAiMetadata: jsonb("summary_ai_metadata"),
}, (table) => [
  // Backs the Cloud Run handler's upsert ON CONFLICT (file_ref_id, chunk_index),
  // so re-processing a document updates its chunks in place instead of erroring
  // with 42P10. NULL file_ref_id (SOURCE rows) never collide under the default
  // NULLS DISTINCT, so only pipeline-generated chunk rows are constrained.
  uniqueIndex("knowledge_document_chunks_file_ref_id_chunk_index_key").on(
    table.fileRefId,
    table.chunkIndex,
  ),
]);

export type KnowledgeDocument = typeof knowledgeDocuments.$inferSelect;
export type NewKnowledgeDocument = typeof knowledgeDocuments.$inferInsert;

/**
 * team_notices: team-scoped announcement/notice items.
 * A notice is "active" when is_active = true AND valid_until >= now().
 */
export const teamNotices = pgTable("team_notices", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey().notNull(),
  teamId: uuid("team_id")
    .references(() => teams.id, { onDelete: "cascade" })
    .notNull(),
  /** Notice body — maximum 250 characters enforced at the API layer. */
  notice: text("notice").notNull(),
  createdBy: uuid("created_by").references(() => userProfile.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  /** Inclusive expiry: notice is no longer active once now() passes this timestamp. */
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export type TeamNotice = typeof teamNotices.$inferSelect;
export type NewTeamNotice = typeof teamNotices.$inferInsert;

export const userNotifications = pgTable("user_notifications", {
  id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  content: jsonb("content"),
  lastVisitAt: timestamp("last_visit_at", { withTimezone: true }),
  userId: uuid("user_id").references(() => userProfile.id, {
    onDelete: "cascade",
  }),
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  orgId: uuid("org_id").references(() => organizations.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  routeTo: text("route_to"),
});

export type UserNotification = typeof userNotifications.$inferSelect;
export type NewUserNotification = typeof userNotifications.$inferInsert;

// --- Relations ---

export const pricingPlansRelations = relations(pricingPlans, ({ many }) => ({
  organizationSubscriptions: many(organizationSubscriptions),
  planPermissionAssignments: many(planPermissionsAssignment),
  organizations: many(organizations),
  planPricing: many(planPricing),
}));

export const planPricingRelations = relations(planPricing, ({ one }) => ({
  pricingPlan: one(pricingPlans, {
    fields: [planPricing.planId],
    references: [pricingPlans.id],
  }),
}));

export const planPermissionsRelations = relations(
  planPermissions,
  ({ many }) => ({
    planAssignments: many(planPermissionsAssignment),
  }),
);

export const planPermissionsAssignmentRelations = relations(
  planPermissionsAssignment,
  ({ one }) => ({
    pricingPlan: one(pricingPlans, {
      fields: [planPermissionsAssignment.planId],
      references: [pricingPlans.id],
    }),
    planPermission: one(planPermissions, {
      fields: [planPermissionsAssignment.permissionCode],
      references: [planPermissions.permissionCode],
    }),
  }),
);

export const userProfileRelations = relations(userProfile, ({ many, one }) => ({
  teamAssignments: many(userTeamAssignments),
  globalRole: one(roles, {
    fields: [userProfile.globalRoleId],
    references: [roles.id],
  }),
  organization: one(organizations, {
    fields: [userProfile.orgId],
    references: [organizations.id],
  }),
  knowledgeDocuments: many(knowledgeDocuments),
}));

export const organizationsRelations = relations(
  organizations,
  ({ one, many }) => ({
    teams: many(teams),
    roles: many(roles),
    organizationSubscriptions: many(organizationSubscriptions),
    otherSubscriptions: many(otherSubscriptions),
    orgPlan: one(pricingPlans, {
      fields: [organizations.orgPlanId],
      references: [pricingPlans.id],
    }),
    owner: one(userProfile, {
      fields: [organizations.ownerId],
      references: [userProfile.id],
    }),
  }),
);

export const permissionSlugHierarchyRelations = relations(
  permissionSlugHierarchy,
  ({ one }) => ({
    parentPermission: one(permissionSlugs, {
      fields: [permissionSlugHierarchy.parentPermissionSlug],
      references: [permissionSlugs.slug],
      relationName: "hierarchyAsParent",
    }),
    childPermission: one(permissionSlugs, {
      fields: [permissionSlugHierarchy.childPermissionSlug],
      references: [permissionSlugs.slug],
      relationName: "hierarchyAsChild",
    }),
  }),
);

export const permissionSlugsRelations = relations(
  permissionSlugs,
  ({ many }) => ({
    roleGrants: many(rolePermissions),
  }),
);

export const systemDomainsRelations = relations(systemDomains, () => ({}));

export const systemAiTonesRelations = relations(systemAiTones, () => ({}));

export const teamsRelations = relations(teams, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [teams.orgId],
    references: [organizations.id],
  }),
  userInboxAccessRows: many(userInboxAccess),
  knowledgeLabels: many(knowledgeLabels),
  knowledgeDocuments: many(knowledgeDocuments),
  teamNotices: many(teamNotices),
  otherSubscriptions: many(otherSubscriptions),
}));

export const knowledgeLabelsRelations = relations(
  knowledgeLabels,
  ({ one, many }) => ({
    team: one(teams, {
      fields: [knowledgeLabels.teamId],
      references: [teams.id],
    }),
    createdByProfile: one(userProfile, {
      fields: [knowledgeLabels.createdBy],
      references: [userProfile.id],
    }),
    documents: many(knowledgeDocuments),
  }),
);

export const knowledgeDocumentsRelations = relations(
  knowledgeDocuments,
  ({ one }) => ({
    team: one(teams, {
      fields: [knowledgeDocuments.teamId],
      references: [teams.id],
    }),
    sourceLabelRow: one(knowledgeLabels, {
      fields: [knowledgeDocuments.sourceLabel],
      references: [knowledgeLabels.id],
    }),
    createdByProfile: one(userProfile, {
      fields: [knowledgeDocuments.createdBy],
      references: [userProfile.id],
      relationName: "knowledgeDocuments_createdBy",
    }),
    updatedByProfile: one(userProfile, {
      fields: [knowledgeDocuments.updatedBy],
      references: [userProfile.id],
      relationName: "knowledgeDocuments_updatedBy",
    }),
    deletedByProfile: one(userProfile, {
      fields: [knowledgeDocuments.deletedBy],
      references: [userProfile.id],
      relationName: "knowledgeDocuments_deletedBy",
    }),
  }),
);

export const rolesRelations = relations(roles, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [roles.orgId],
    references: [organizations.id],
  }),
  rolePermissions: many(rolePermissions),
  userTeamAssignments: many(userTeamAssignments),
}));

export const rolePermissionsRelations = relations(
  rolePermissions,
  ({ one }) => ({
    role: one(roles, {
      fields: [rolePermissions.roleId],
      references: [roles.id],
    }),
    permission: one(permissionSlugs, {
      fields: [rolePermissions.permissionSlug],
      references: [permissionSlugs.slug],
    }),
  }),
);

export const userTeamAssignmentsRelations = relations(
  userTeamAssignments,
  ({ one }) => ({
    userProfile: one(userProfile, {
      fields: [userTeamAssignments.userId],
      references: [userProfile.id],
    }),
    team: one(teams, {
      fields: [userTeamAssignments.teamId],
      references: [teams.id],
    }),
    role: one(roles, {
      fields: [userTeamAssignments.roleId],
      references: [roles.id],
    }),
  }),
);

export const organizationSubscriptionsRelations = relations(
  organizationSubscriptions,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationSubscriptions.orgId],
      references: [organizations.id],
    }),
    pricingPlan: one(pricingPlans, {
      fields: [organizationSubscriptions.planId],
      references: [pricingPlans.id],
    }),
  }),
);

export const otherSubscriptionsRelations = relations(
  otherSubscriptions,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [otherSubscriptions.orgId],
      references: [organizations.id],
    }),
    team: one(teams, {
      fields: [otherSubscriptions.teamId],
      references: [teams.id],
    }),
  }),
);

export const teamNoticesRelations = relations(teamNotices, ({ one }) => ({
  team: one(teams, { fields: [teamNotices.teamId], references: [teams.id] }),
  createdByProfile: one(userProfile, {
    fields: [teamNotices.createdBy],
    references: [userProfile.id],
  }),
}));

export const userNotificationsRelations = relations(
  userNotifications,
  ({ one }) => ({
    user: one(userProfile, {
      fields: [userNotifications.userId],
      references: [userProfile.id],
    }),
    team: one(teams, {
      fields: [userNotifications.teamId],
      references: [teams.id],
    }),
    org: one(organizations, {
      fields: [userNotifications.orgId],
      references: [organizations.id],
    }),
  }),
);

export const userInboxAccessRelations = relations(
  userInboxAccess,
  ({ one }) => ({
    userProfile: one(userProfile, {
      fields: [userInboxAccess.userId],
      references: [userProfile.id],
    }),
    team: one(teams, {
      fields: [userInboxAccess.teamId],
      references: [teams.id],
    }),
    grantor: one(userProfile, {
      fields: [userInboxAccess.grantedBy],
      references: [userProfile.id],
    }),
  }),
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id"),
    chatbotScriptId: uuid("chatbot_script_id"),
    assignedAgentId: uuid("assigned_agent_id").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    visitorId: text("visitor_id"),
    status: text("status").notNull(),
    assignmentStatus: assignmentStatusEnum("assignment_status")
      .notNull()
      .default("none"),
    visibility: text("visibility").notNull().default("public"),
    /* Per-conversation AI custody. Default true = the AI answers; a human
       takeover flips it false. Promoted out of metadata.aiEnabled so the inbox
       views can filter on it and label writes cannot clobber it. */
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    channel: text("channel").notNull(),
    /* 'message' (a chat) | 'comment' (public comment thread) | 'story' (IG story
       reply/mention). Comments and stories are manual-reply only and get their
       own inbox view; see supabase/migrations/20261006000100_conversations_kind.sql. */
    kind: text("kind").$type<"message" | "comment" | "story">().notNull().default("message"),
    /* The provider thread this conversation belongs to (DM sender id, Telegram chat
       id, comment:<comment id>, story:<sender id>); NULL for the web widget. At most
       one OPEN conversation per (team, channel, thread_ref) — see
       supabase/migrations/20261006000300_conversations_unique_open_thread.sql. */
    threadRef: text("thread_ref"),
    scriptVersion: text("script_version"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    metadata: jsonb("metadata").notNull().default({}),
    guestEmail: text("guest_email"),
    escalationSummary: text("escalation_summary"),
    escalationReason: text("escalation_reason"),
    escalationConfidence: numeric("escalation_confidence"),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    /* Team-inbox read cursor: unread = customer message newer than this.
       NULL = never opened by an agent. */
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    /* In-chat CSAT (drizzle/conversations_csat_columns.sql). Promoted out of
       metadata so ratings can be aggregated and indexed in SQL instead of
       unpacked from jsonb per row. Pending = requested and not yet rated;
       handled (never ask twice) = either column is set. */
    csatRequestedAt: timestamp("csat_requested_at", { withTimezone: true }),
    csatRating: smallint("csat_rating"),
    csatRatedAt: timestamp("csat_rated_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_conversations_team_status").on(table.teamId, table.status),
    index("idx_conversations_assigned_agent").on(table.assignedAgentId),
    index("idx_conversations_team_csat_rating")
      .on(table.teamId, table.csatRating)
      .where(sql`${table.csatRating} is not null`),
    index("idx_conversations_csat_pending")
      .on(table.teamId, table.csatRequestedAt)
      .where(
        sql`${table.csatRequestedAt} is not null and ${table.csatRating} is null`,
      ),
  ],
);

export type ConversationRow = typeof conversations.$inferSelect;
export type NewConversationRow = typeof conversations.$inferInsert;

/**
 * One row per conversation close/reopen, in order — the log behind the
 * in-thread "Resolved on …" marker. conversations.status remains the
 * current-state column; this is its history, written by every path that
 * actually changes the status (the dashboard's Resolve button and the chat
 * worker's idle/CSAT/cron closes). See
 * supabase/migrations/20260906000000_conversation_status_events.sql.
 */
export const conversationStatusEvents = pgTable(
  "conversation_status_events",
  {
    id: uuid("id").primaryKey().default(sql`public.uuid_generate_v7()`),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** 'resolved' | 'reopened'. */
    status: text("status").notNull(),
    /** The agent who resolved it; NULL for every worker-driven close. */
    actorId: uuid("actor_id").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    /** 'dashboard' | 'idle_timeout' | 'csat_rating' | 'idle_cron' | 'backfill'. */
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_conversation_status_events_conversation").on(
      table.conversationId,
      table.createdAt,
    ),
  ],
);

export type ConversationStatusEventRow =
  typeof conversationStatusEvents.$inferSelect;
export type NewConversationStatusEventRow =
  typeof conversationStatusEvents.$inferInsert;

/**
 * Kinds of booking-related chat message. text + CHECK in the DB rather than a
 * pg enum: this list will grow ("reminder_sent", "rescheduled") and an enum
 * value can never be dropped.
 */
export const MESSAGE_BOOKING_KINDS = [
  "slot_offer",
  "hold_taken",
  "booking_confirmed",
  "booking_cancelled",
  "booking_failed",
] as const;
export type MessageBookingKind = (typeof MESSAGE_BOOKING_KINDS)[number];

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id"),
    replyToId: uuid("reply_to_id"),
    senderType: text("sender_type").notNull(),
    content: text("content").notNull(),
    isInternal: boolean("is_internal").notNull().default(false),
    /** True when the business typed this in the provider's own app on its own
     *  device (e.g. Telegram on the owner's phone), not in ReplyCleverly. Saved
     *  as an agent message and never re-sent to the provider. See
     *  supabase/migrations/20261005000000_telegram_business.sql. */
    isFromNativeApp: boolean("is_from_native_app").notNull().default(false),
    inputToken: integer("input_token").notNull().default(0),
    outputToken: integer("output_token").notNull().default(0),
    thinkingToken: integer("thinking_token").notNull().default(0),
    aiFamily: text("ai_family"),
    aiModel: text("ai_model"),
    /** Visitor feedback on a bot reply (widget like/dislike): 1, -1, or NULL
     *  when not rated. Written by the widget worker, read by the inbox. */
    rating: smallint("rating"),
    /** Discriminator for booking-related messages — NULL for almost all of
     *  them. Promoted out of `metadata` so finding these never means probing
     *  jsonb across the whole table; the slot payload itself stays in metadata,
     *  where its variable shape belongs. Indexed partially, like `rating`.
     *  See supabase/migrations/20260921000100_messages_booking_columns.sql. */
    bookingKind: text("booking_kind").$type<MessageBookingKind>(),
    /** The appointment this message concerns, once one exists. NULL on a
     *  slot_offer, because the offer precedes any appointment. ON DELETE SET
     *  NULL — a customer's messages outlive the booking record. */
    appointmentId: uuid("appointment_id"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_messages_conversation_id").on(table.conversationId),
    /* Message Feedback report: only the small minority of replies the customer
       actually rated. See supabase/migrations/20260902000200_messages_rated_idx.sql */
    index("idx_messages_rated")
      .on(table.conversationId, table.rating, table.createdAt)
      .where(sql`${table.rating} is not null`),
    /* Booking messages are a small minority, so index only them. */
    index("idx_messages_booking_kind")
      .on(table.conversationId, table.createdAt)
      .where(sql`${table.bookingKind} is not null`),
    index("idx_messages_appointment")
      .on(table.appointmentId, table.createdAt)
      .where(sql`${table.appointmentId} is not null`),
  ],
);

export type MessageRow = typeof messages.$inferSelect;
export type NewMessageRow = typeof messages.$inferInsert;

export const messageAttachments = pgTable(
  "message_attachments",
  {
    id: uuid("id").primaryKey(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    filePath: text("file_path").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSize: integer("file_size").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("idx_message_attachments_message_id").on(table.messageId),
  ],
);

export type MessageAttachmentRow = typeof messageAttachments.$inferSelect;
export type NewMessageAttachmentRow = typeof messageAttachments.$inferInsert;

/* ════════════════════════════════════════════════════════════════════════
   Widget worker tables (ported from the legacy chat database)
   Read/written by workers/rc-widget-websocket. Created by
   drizzle/widget_worker_support_migration.sql; mirrored here so Drizzle
   remains the source of truth for the schema.
   ════════════════════════════════════════════════════════════════════════ */

const inet = customType<{ data: string }>({
  dataType() {
    return "inet";
  },
});

/** Widget embed configs: one row per embeddable chat widget; the worker
 *  validates `widget_token` against this table (joined to an active team). */
/** Shape of chatbot_scripts.white_label. */
export type WhiteLabelConfig = {
  /** False hides the "Powered by" badge entirely (whitelabel only). */
  enabled: boolean;
  /** Footer reads "Powered by [brandName]". */
  brandName: string;
  logoUrl: string | null;
  /** Small print under the widget footer; empty string hides it. */
  disclaimer: string;
};

export const chatbotScripts = pgTable(
  "chatbot_scripts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    widgetToken: text("widget_token").notNull(),
    allowedDomains: text("allowed_domains").array(),
    /** Tenant-controlled enable switch for this widget (owner/agent facing). */
    isActive: boolean("is_active").notNull().default(true),
    /** Platform-admin block. When true, the widget is blocked at the platform
     *  level regardless of `is_active`: the widget worker stops serving it and
     *  the tenant cannot use it. Separate from `is_active` (the tenant switch)
     *  so an admin block always wins and is not clearable by the tenant. */
    adminBlocked: boolean("admin_blocked").notNull().default(false),
    /** When the admin block was last applied (audit). */
    adminBlockedAt: timestamp("admin_blocked_at", { withTimezone: true }),
    /** Optional admin-supplied reason for the block (shown to support). */
    adminBlockReason: text("admin_block_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    /** Wizard Appearance config (AiAgentWidgetConfig shape) — the single home
     *  of widget rendering config for the dashboard AND the widget worker. */
    appearance: jsonb("appearance"),
    /** "Powered By (White Label)" footer config — split out of `appearance`.
     *  Editing enabled/brandName/logoUrl requires the org-level whitelabel
     *  entitlement (lib/plans/whitelabel.ts: `whitelabel_enabled` plan
     *  permission on Scale/Enterprise, or the paid add-on); the widget worker
     *  re-checks the entitlement at serve time so downgraded orgs fall back
     *  to the default ReplyCleverly badge. `disclaimer` is not gated. */
    whiteLabel: jsonb("white_label").$type<WhiteLabelConfig>(),
  },
  (table) => [
    uniqueIndex("chatbot_scripts_team_id_name_key").on(table.teamId, table.name),
    uniqueIndex("chatbot_scripts_widget_token_key").on(table.widgetToken),
    index("idx_chatbot_scripts_team_id").on(table.teamId),
    index("idx_chatbot_scripts_widget_token").on(table.widgetToken),
  ],
);
export type ChatbotScriptRow = typeof chatbotScripts.$inferSelect;

/** Per-conversation visitor context (IP, UA, geo, UTM), 1:1 with conversations. */
export const conversationMetadata = pgTable(
  "conversation_metadata",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    ipAddress: inet("ip_address"),
    userAgent: text("user_agent"),
    browser: text("browser"),
    os: text("os"),
    /** 'desktop' | 'mobile' | 'tablet' | 'unknown' (CHECK-constrained in SQL). */
    deviceType: text("device_type"),
    country: text("country"),
    city: text("city"),
    timezone: text("timezone"),
    referrerUrl: text("referrer_url"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    custom: jsonb("custom").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("conversation_metadata_conversation_id_key").on(
      table.conversationId,
    ),
    index("idx_conv_metadata_conversation").on(table.conversationId),
    index("idx_conv_metadata_ip").on(table.ipAddress),
  ],
);
export type ConversationMetadataRow = typeof conversationMetadata.$inferSelect;

/** Human-agent assignment audit trail; at most one live row (unassigned_at
 *  IS NULL) per conversation via a partial unique index. */
export const conversationAgents = pgTable(
  "conversation_agents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => userProfile.id, { onDelete: "cascade" }),
    assignedBy: uuid("assigned_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    unassignedAt: timestamp("unassigned_at", { withTimezone: true }),
    escalationSummary: text("escalation_summary"),
    escalationReason: text("escalation_reason"),
    escalationConfidence: smallint("escalation_confidence"),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_conv_agents_agent").on(table.agentId),
    index("idx_conv_agents_conversation").on(table.conversationId),
    uniqueIndex("idx_conversation_agents_active")
      .on(table.conversationId)
      .where(sql`unassigned_at IS NULL`),
  ],
);
export type ConversationAgentRow = typeof conversationAgents.$inferSelect;

/** AI conversation summary memory (legacy "conversation_summaries").
 *  Deliberately no FK to conversations: the worker may write memory before
 *  the conversation row is flushed from Durable Object storage. */
export const conversationMemory = pgTable(
  "conversation_memory",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    conversationId: uuid("conversation_id").notNull(),
    summary: text("summary"),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    messageCount: integer("message_count").notNull().default(0),
  },
  (table) => [
    uniqueIndex("conversation_summaries_conversation_id_key").on(
      table.conversationId,
    ),
  ],
);
export type ConversationMemoryRow = typeof conversationMemory.$inferSelect;

/** Agent routing pools for widget assignment. */
export const agentGroups = pgTable(
  "agent_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /** The group's one name (citext — unique per team, case-insensitive).
     *  Routing references groups by id, never by name. */
    displayName: citext("display_name").notNull(),
    /** Routing criteria: conversation.channel values ('{}' = any). */
    channels: text("channels").array().notNull().default([]),
    /** Routing criteria: conversation label ids — matches when the
     *  conversation carries at least one ('{}' = any). A group with NO
     *  criteria at all is manual-only (never auto-picks up escalations). */
    labelIds: uuid("label_ids").array().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("agent_groups_team_display_name_unique").on(
      table.teamId,
      table.displayName,
    ),
    index("idx_agent_groups_team_id").on(table.teamId),
  ],
);
export type AgentGroupRow = typeof agentGroups.$inferSelect;

export const agentGroupMembers = pgTable(
  "agent_group_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    agentGroupId: uuid("agent_group_id")
      .notNull()
      .references(() => agentGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => userProfile.id, { onDelete: "cascade" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("agent_group_members_unique").on(
      table.teamId,
      table.agentGroupId,
      table.userId,
    ),
    index("idx_agent_group_members_agent_group_id").on(table.agentGroupId),
    index("idx_agent_group_members_team_id").on(table.teamId),
    index("idx_agent_group_members_user_id").on(table.userId),
  ],
);
export type AgentGroupMemberRow = typeof agentGroupMembers.$inferSelect;


/* ════════════════════════════════════════════════════════════════════════
   ReplyCleverly dashboard sections — added tables
   (Contacts, Tickets, Reviews, Alerts, Marketing campaigns)
   Conventions mirror the existing schema: uuid-v7 ids, team scoping,
   timestamptz, soft-delete (is_deleted), and per-team indexes.
   Run `drizzle-kit generate` + migrate (or push) to apply to Supabase.
   ════════════════════════════════════════════════════════════════════════ */

export const ticketStatusEnum = pgEnum("ticket_status_enum", [
  "OPEN",
  "PENDING",
  "RESOLVED",
  "CLOSED",
]);
export const ticketPriorityEnum = pgEnum("ticket_priority_enum", [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
]);
export const reviewSourceEnum = pgEnum("review_source_enum", [
  "GOOGLE",
  "YELP",
  "TRIPADVISOR",
  "TRUSTPILOT",
  "FACEBOOK",
  "BOOKING",
  "AIRBNB",
  "CUSTOM",
  "OTHER",
]);

/* Lifecycle of a review reply: drafts awaiting approval vs posted. */
export const reviewReplyStatusEnum = pgEnum("review_reply_status_enum", [
  "NONE", // no reply yet
  "DRAFT", // AI/saved reply generated, not yet sent for approval
  "PENDING_APPROVAL", // waiting for human approval in Review Inbox
  "APPROVED", // approved, queued to post
  "POSTED", // live on the platform
  "REJECTED", // human rejected the draft
]);
export const alertTypeEnum = pgEnum("alert_type_enum", [
  "TICKET_RAISED",
  "HUMAN_REQUESTED",
  "ANGRY_CUSTOMER",
  "SLA_BREACH",
  "NEW_REVIEW",
  "OTHER",
  // A customer booked, moved or cancelled in chat (lib/booking/notify.ts).
  "BOOKING_CONFIRMED",
  "BOOKING_RESCHEDULED",
  "BOOKING_CANCELLED",
]);
export const alertSeverityEnum = pgEnum("alert_severity_enum", [
  "INFO",
  "WARNING",
  "CRITICAL",
]);
export const campaignChannelEnum = pgEnum("campaign_channel_enum", [
  "SMS",
  "WHATSAPP",
  "EMAIL",
]);
export const campaignStatusEnum = pgEnum("campaign_status_enum", [
  "DRAFT",
  "SCHEDULED",
  "SENDING",
  "SENT",
  "PAUSED",
  "FAILED",
]);

/* ── Contacts ─────────────────────────────────────────────────────────── */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name"),
    email: citext("email"),
    phone: text("phone"),
    countryCode: text("country_code"),
    country: text("country"),
    channel: text("channel"),
    /** Provider-side sender id (WhatsApp/IG psid, Telegram chat id, ...). */
    externalUserId: text("external_user_id"),
    /** Vault token for a tokenized contact; the plaintext columns stay null. */
    identityToken: text("identity_token"),
    /** Tenant user id proven via the widget setUser HMAC flow. */
    verifiedUserId: text("verified_user_id"),
    /** True once a tenant-vouched identity has been linked to this contact. */
    identityVerified: boolean("identity_verified").notNull().default(false),
    chatwootContactId: bigint("chatwoot_contact_id", { mode: "number" }),
    notes: text("notes"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    metadata: jsonb("metadata").notNull().default({}),
    /**
     * WhatsApp marketing opt-in. 'unknown' (the default) is NOT eligible for a
     * marketing broadcast - only an explicit 'opted_in' is. See
     * lib/whatsapp-campaigns/audience.ts, the one place that decides eligibility.
     */
    waOptInStatus: text("wa_opt_in_status")
      .$type<"opted_in" | "opted_out" | "unknown">()
      .notNull()
      .default("unknown"),
    waOptInAt: timestamp("wa_opt_in_at", { withTimezone: true }),
    waOptInSource: text("wa_opt_in_source"),
    waOptedOutAt: timestamp("wa_opted_out_at", { withTimezone: true }),
    lastContactedAt: timestamp("last_contacted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_contacts_team_id").on(table.teamId),
    uniqueIndex("uq_contacts_team_email")
      .on(table.teamId, table.email)
      .where(sql`${table.email} is not null and ${table.isDeleted} = false`),
    index("idx_contacts_team_channel_external_user")
      .on(table.teamId, table.channel, table.externalUserId)
      .where(
        sql`${table.externalUserId} is not null and ${table.isDeleted} = false`,
      ),
    uniqueIndex("uq_contacts_team_identity_token")
      .on(table.teamId, table.identityToken)
      .where(
        sql`${table.identityToken} is not null and ${table.isDeleted} = false`,
      ),
    index("idx_contacts_team_verified_user")
      .on(table.teamId, table.verifiedUserId)
      .where(
        sql`${table.verifiedUserId} is not null and ${table.isDeleted} = false`,
      ),
  ],
);
export type ContactRow = typeof contacts.$inferSelect;
export type NewContactRow = typeof contacts.$inferInsert;

/**
 * Per-team customizable list of reasons an agent can pick when closing a
 * ticket (replaces the old hardcoded list). Soft-deleted like canned
 * responses so historical tickets keep a valid `closingReasonId` reference.
 */
export const ticketClosingReasons = pgTable(
  "ticket_closing_reasons",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_ticket_closing_reasons_team").on(table.teamId),
    uniqueIndex("uq_ticket_closing_reasons_team_label")
      .on(table.teamId, table.label)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type TicketClosingReasonRow = typeof ticketClosingReasons.$inferSelect;
export type NewTicketClosingReasonRow =
  typeof ticketClosingReasons.$inferInsert;

/* ── Tickets ──────────────────────────────────────────────────────────── */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    reference: text("reference"), // human-friendly e.g. TKT-01008, trigger-generated
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    assignedAgentId: uuid("assigned_agent_id").references(
      () => userProfile.id,
      { onDelete: "set null" },
    ),
    subject: text("subject").notNull(),
    description: text("description"),
    status: ticketStatusEnum("status").notNull().default("OPEN"),
    priority: ticketPriorityEnum("priority").notNull().default("MEDIUM"),
    source: text("source"), // 'escalation_timeout' | 'manual' | 'chat' | ...
    channel: text("channel"),
    closingReasonId: uuid("closing_reason_id").references(
      () => ticketClosingReasons.id,
      { onDelete: "set null" },
    ),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    // SLA tracking (see drizzle/tickets_sla_tracking.sql). first_response_at is
    // stamped once, by DB trigger, on the first PUBLIC human-agent reply — a
    // ticket comment (author_type='agent', is_internal=false) or an agent chat
    // message (sender_type='agent') on the linked conversation. The two *_due_at
    // deadlines are snapshotted at insert time from the team's SLA config for
    // the ticket's priority, so editing the config never rewrites history.
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    firstResponseDueAt: timestamp("first_response_due_at", {
      withTimezone: true,
    }),
    resolutionDueAt: timestamp("resolution_due_at", { withTimezone: true }),
    // Ticket CSAT (drizzle/tickets_csat.sql). Emailed once when the ticket first
    // becomes RESOLVED/CLOSED, with a tokenized 1–5 rating link. csatStatus:
    // null (never asked) | 'pending' (email sent) | 'rated' | 'skipped'.
    csatStatus: text("csat_status"),
    csatRating: smallint("csat_rating"),
    csatToken: uuid("csat_token"),
    csatRequestedAt: timestamp("csat_requested_at", { withTimezone: true }),
    csatRatedAt: timestamp("csat_rated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_tickets_team_status").on(table.teamId, table.status),
    index("idx_tickets_contact_id").on(table.contactId),
    index("idx_tickets_closing_reason_id").on(table.closingReasonId),
    uniqueIndex("uq_tickets_team_reference")
      .on(table.teamId, table.reference)
      .where(sql`${table.reference} is not null`),
  ],
);
export type TicketRow = typeof tickets.$inferSelect;
export type NewTicketRow = typeof tickets.$inferInsert;

/**
 * Per-team atomic ticket numbering. `nextNumber` is the number the NEXT
 * ticket will receive. The row is created on the first claim (seeded from the
 * configured start value in Customer Service → General); once it exists,
 * numbering has started and the configured start can no longer be changed.
 * All reference generation happens in the DB via create_team_ticket_number()
 * + the trg_tickets_set_reference trigger (see
 * drizzle/ticket_db_offload_migration.sql) — never read/write this table
 * directly.
 */
export const teamTicketCounters = pgTable("team_ticket_counters", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  nextNumber: bigint("next_number", { mode: "number" }).notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});
export type TeamTicketCounterRow = typeof teamTicketCounters.$inferSelect;

export const ticketComments = pgTable(
  "ticket_comments",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    authorType: text("author_type").notNull().default("agent"), // agent | system | customer
    body: text("body").notNull(),
    isInternal: boolean("is_internal").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_ticket_comments_ticket_id").on(table.ticketId)],
);
export type TicketCommentRow = typeof ticketComments.$inferSelect;
export type NewTicketCommentRow = typeof ticketComments.$inferInsert;

/**
 * Append-only audit trail of everything that happens to a ticket (created,
 * status/priority changes, assignment, comments, closed). Captures the
 * request's IP/user-agent when available so support activity can be traced
 * back to who/where it came from.
 */
export const ticketTimelineEvents = pgTable(
  "ticket_timeline_events",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    // e.g. 'created' | 'status_changed' | 'priority_changed' | 'assigned' |
    // 'comment_added' | 'closed' | 'reopened' | 'deleted'
    eventType: text("event_type").notNull(),
    actorId: uuid("actor_id").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    actorType: text("actor_type").notNull().default("agent"), // agent | system | customer | ai
    description: text("description").notNull(), // human-readable label, e.g. "Assigned to Jane Doe"
    metadata: jsonb("metadata").notNull().default({}),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_ticket_timeline_events_ticket_id").on(
      table.ticketId,
      table.createdAt,
    ),
    index("idx_ticket_timeline_events_team_id").on(table.teamId),
  ],
);
export type TicketTimelineEventRow = typeof ticketTimelineEvents.$inferSelect;
export type NewTicketTimelineEventRow =
  typeof ticketTimelineEvents.$inferInsert;

/* ── Reviews ──────────────────────────────────────────────────────────── */
export const reviewSources = pgTable(
  "review_sources",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    source: reviewSourceEnum("source").notNull(),
    isConnected: boolean("is_connected").notNull().default(false),
    externalAccountRef: text("external_account_ref"), // place id / business id
    /** Non-secret settings only (autoReply, …) — tokens never go here. */
    config: jsonb("config").notNull().default({}),
    /**
     * Masked display map only ({ apiKey: "…abcd" }). Real tokens live in
     * Supabase Vault under `review_<team_id>_<source_id>`.
     */
    credentials: jsonb("credentials").notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_review_sources_team_source").on(table.teamId, table.source),
  ],
);
export type ReviewSourceRow = typeof reviewSources.$inferSelect;
export type NewReviewSourceRow = typeof reviewSources.$inferInsert;

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    source: reviewSourceEnum("source").notNull(),
    externalId: text("external_id"),
    authorName: text("author_name"),
    rating: smallint("rating"),
    title: text("title"),
    body: text("body"),
    reviewUrl: text("review_url"),
    sentiment: text("sentiment"), // positive | neutral | negative
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    isReplied: boolean("is_replied").notNull().default(false),
    replyText: text("reply_text"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    /* ── Reply lifecycle / approval ── */
    replyStatus: reviewReplyStatusEnum("reply_status").notNull().default("NONE"),
    replyDraft: text("reply_draft"), // AI- or saved-generated draft awaiting approval
    replySource: text("reply_source"), // 'ai' | 'saved' | 'human'
    replyApprovedBy: uuid("reply_approved_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    replyApprovedAt: timestamp("reply_approved_at", { withTimezone: true }),
    aiConfidence: numeric("ai_confidence"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (table) => [
    index("idx_reviews_team_source").on(table.teamId, table.source),
    uniqueIndex("uq_reviews_team_source_external")
      .on(table.teamId, table.source, table.externalId)
      .where(sql`${table.externalId} is not null`),
  ],
);
export type ReviewRow = typeof reviews.$inferSelect;
export type NewReviewRow = typeof reviews.$inferInsert;

/* ── Alerts ───────────────────────────────────────────────────────────── */
export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    type: alertTypeEnum("type").notNull(),
    severity: alertSeverityEnum("severity").notNull().default("INFO"),
    title: text("title").notNull(),
    body: text("body"),
    conversationId: uuid("conversation_id").references(
      () => conversations.id,
      { onDelete: "set null" },
    ),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_alerts_team_read").on(table.teamId, table.isRead)],
);

/**
 * One row per email the product sends or was asked to send, with the outcome.
 * Written by sendTeamEmail (lib/email/send.ts, the business's own SMTP), by
 * sendAccountEmail / sendSupportNotification (lib/support/notify.ts, Resend /
 * Web3Forms) and by rc-widget-websocket; read by the Bookings page
 * (per-booking email status) and the separate admin app. See
 * supabase/migrations/20260923000100_email_deliveries.sql and
 * 20260923000200_email_deliveries_platform_mail.sql.
 */
export const emailDeliveries = pgTable(
  "email_deliveries",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    /** NULL for account mail (organizationId) and mail to the support inbox. */
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    /** See EMAIL_KINDS in lib/email/deliveries.ts. */
    kind: text("kind").notNull(),
    status: text("status").$type<"sent" | "failed" | "not_sent">().notNull(),
    provider: text("provider")
      .$type<"team_smtp" | "resend" | "web3forms" | "cloudflare_email">()
      .notNull()
      .default("team_smtp"),
    /** Which application sent it (DB CHECK email_deliveries_platform_check). */
    platform: text("platform")
      .$type<"dashboard" | "admin">()
      .notNull()
      .default("dashboard"),
    recipient: text("recipient"),
    subject: text("subject"),
    error: text("error"),
    ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    appointmentId: uuid("appointment_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_email_deliveries_team_created").on(table.teamId, table.createdAt),
    index("idx_email_deliveries_created").on(table.createdAt),
    index("idx_email_deliveries_org_created")
      .on(table.organizationId, table.createdAt)
      .where(sql`${table.organizationId} is not null`),
    index("idx_email_deliveries_appointment")
      .on(table.appointmentId)
      .where(sql`${table.appointmentId} is not null`),
  ],
);

export type EmailDeliveryRow = typeof emailDeliveries.$inferSelect;
export type AlertRow = typeof alerts.$inferSelect;
export type NewAlertRow = typeof alerts.$inferInsert;

/* ── Marketing campaigns ──────────────────────────────────────────────── */
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    channel: campaignChannelEnum("channel").notNull(),
    status: campaignStatusEnum("status").notNull().default("DRAFT"),
    subject: text("subject"), // email only
    body: text("body").notNull(),
    audienceFilter: jsonb("audience_filter").notNull().default({}),
    stats: jsonb("stats").notNull().default({
      total: 0,
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      failed: 0,
    }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** WhatsApp campaigns: the connection + approved template it sends with. */
    waConnectionId: uuid("wa_connection_id").references(
      () => channelConnections.id,
      { onDelete: "set null" },
    ),
    waTemplateId: uuid("wa_template_id").references(
      (): AnyPgColumn => waTemplates.id,
      { onDelete: "set null" },
    ),
    /** { "1": { type: "field" | "text", value: string } } */
    variableMapping: jsonb("variable_mapping").notNull().default({}),
    /** Real destination of each tracked "Visit website" button, by button index. */
    linkTargets: jsonb("link_targets").notNull().default({}),
    timezone: text("timezone"),
    /** Set when an automation (reminder / drip) created this campaign. */
    automationId: uuid("automation_id").references(
      (): AnyPgColumn => waAutomations.id,
      { onDelete: "set null" },
    ),
    /** Reminder: the date ("2026-12-31"). Drip: "step-<n>". Unique per automation. */
    automationKey: text("automation_key"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("idx_campaigns_team_status").on(table.teamId, table.status)],
);
export type CampaignRow = typeof campaigns.$inferSelect;
export type NewCampaignRow = typeof campaigns.$inferInsert;

export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    toAddress: text("to_address").notNull(), // phone or email
    // queued|sending|sent|delivered|read|failed|skipped|unknown (legacy: opened|clicked)
    status: text("status").notNull().default("queued"),
    error: text("error"),
    errorCode: text("error_code"),
    /** Unguessable token in this recipient's tracked link (/public/r/<token>). */
    linkToken: text("link_token"),
    clickCount: integer("click_count").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    waMessageId: text("wa_message_id"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
    /** Parameters resolved for this recipient, frozen at queue time. */
    templateVariables: jsonb("template_variables").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_campaign_recipients_campaign_id").on(table.campaignId),
    uniqueIndex("uq_campaign_recipients_campaign_address").on(
      table.campaignId,
      table.toAddress,
    ),
  ],
);
export type CampaignRecipientRow = typeof campaignRecipients.$inferSelect;
export type NewCampaignRecipientRow = typeof campaignRecipients.$inferInsert;

/* ── WhatsApp message templates ───────────────────────────────────────── */
export const waTemplates = pgTable(
  "wa_templates",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => channelConnections.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").$type<"MARKETING" | "UTILITY" | "AUTHENTICATION">().notNull(),
    /** Starred by the user (Favorites tab). */
    isFavorite: boolean("is_favorite").notNull().default(false),
    /** DRAFT, or Meta's status upper-cased (PENDING, APPROVED, REJECTED, PAUSED, ...). */
    status: text("status").notNull().default("DRAFT"),
    rejectionReason: text("rejection_reason"),
    metaTemplateId: text("meta_template_id"),
    /** Meta `components` exactly as submitted / last synced. */
    components: jsonb("components").notNull().default([]),
    /** The wizard's own form state (duplicate / edit rebuild from this). */
    form: jsonb("form").notNull().default({}),
    qualityScore: text("quality_score"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_wa_templates_connection_name_lang")
      .on(table.connectionId, table.name, table.language)
      .where(sql`${table.isDeleted} = false`),
    index("idx_wa_templates_team_status")
      .on(table.teamId, table.status)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type WaTemplateRow = typeof waTemplates.$inferSelect;
export type NewWaTemplateRow = typeof waTemplates.$inferInsert;

/** Forms (WhatsApp Flows) built in ReplyCleverly and published to Meta. */
export const waFlows = pgTable(
  "wa_flows",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => channelConnections.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull().default("OTHER"),
    /** DRAFT | PUBLISHED | DEPRECATED. */
    status: text("status").notNull().default("DRAFT"),
    metaFlowId: text("meta_flow_id"),
    /** The builder's own definition (questions etc.). */
    form: jsonb("form").notNull().default({}),
    /** Flow JSON exactly as sent to Meta. */
    flowJson: jsonb("flow_json").notNull().default({}),
    validationErrors: jsonb("validation_errors").notNull().default([]),
    previewUrl: text("preview_url"),
    previewExpiresAt: timestamp("preview_expires_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_wa_flows_team_status")
      .on(table.teamId, table.status)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type WaFlowRow = typeof waFlows.$inferSelect;

/** What a customer submitted in a Flow opened from a campaign message. */
export const waFlowResponses = pgTable(
  "wa_flow_responses",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    recipientId: uuid("recipient_id").references(() => campaignRecipients.id, { onDelete: "set null" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    flowId: uuid("flow_id").references(() => waFlows.id, { onDelete: "set null" }),
    fromAddress: text("from_address").notNull(),
    waMessageId: text("wa_message_id"),
    answers: jsonb("answers").notNull().default({}),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_wa_flow_responses_message")
      .on(table.teamId, table.waMessageId)
      .where(sql`${table.waMessageId} is not null`),
    index("idx_wa_flow_responses_campaign").on(table.campaignId, table.receivedAt),
  ],
);
export type WaFlowResponseRow = typeof waFlowResponses.$inferSelect;

/** What a customer did with a campaign message: a reply, a button tap, a link, an unsubscribe, a form. */
export const waRecipientEvents = pgTable(
  "wa_recipient_events",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => campaignRecipients.id, { onDelete: "cascade" }),
    /** reply | button | link | opted_out | form */
    kind: text("kind").notNull(),
    detail: text("detail"),
    sourceId: text("source_id"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_wa_recipient_events_recipient").on(table.recipientId, table.at),
    uniqueIndex("uq_wa_recipient_events_source")
      .on(table.recipientId, table.kind, table.sourceId)
      .where(sql`${table.sourceId} is not null`),
  ],
);

/* ════════════════════════════════════════════════════════════════════════
   AI Setup additions — Live Agents, conversation labels, credit metering,
   and the answer cache (cache-first). All team-scoped (per-business).
   ════════════════════════════════════════════════════════════════════════ */

/* ── Conversation labels (per-business, custom, AI auto-tagged) ──────────── */
export const conversationLabels = pgTable(
  "conversation_labels",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#1A35D8"),
    /* Optional guidance so the AI knows when to auto-apply this label. */
    aiHint: text("ai_hint"),
    /* true = created by the AI runtime. Explicit, never inferred from a null
       createdBy (that is ON DELETE SET NULL). */
    createdByAi: boolean("created_by_ai").notNull().default(false),
    /* Optional human review of an AI-created label. Gates nothing. */
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    isActive: boolean("is_active").notNull().default(true),
    isDeleted: boolean("is_deleted").notNull().default(false),
    /* Per-operation audit info ({ created/updated/deleted: { ipAddress, userAgent } }),
       to be fed into the R2 audit table later. */
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: uuid("deleted_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("uq_conversation_labels_team_name")
      .on(table.teamId, table.name)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type ConversationLabelRow = typeof conversationLabels.$inferSelect;
export type NewConversationLabelRow = typeof conversationLabels.$inferInsert;

/* ── Conversation ↔ label junction (source of truth for applied labels) ───── */
/* One row per (conversation, label). `conversations.metadata.labels` is a
   trigger-maintained mirror of this table for readers that have not moved yet
   (see supabase/migrations/20260930000100_conversation_label_assignments.sql):
   write here, never to the array. */
export const conversationLabelAssignments = pgTable(
  "conversation_label_assignments",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => conversationLabels.id, { onDelete: "cascade" }),
    /* Denormalised from the conversation so per-team reports need no join. */
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /* true = the AI runtime applied it; false = a person (or backfilled). */
    appliedByAi: boolean("applied_by_ai").notNull().default(false),
    appliedBy: uuid("applied_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /* null = applied. Set = a person removed it; the row stays as a tombstone
       so the AI does not re-apply it. Re-applying by a person clears it. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("conversation_label_assignments_unique").on(
      table.conversationId,
      table.labelId,
    ),
    index("idx_conversation_label_assignments_team_label")
      .on(table.teamId, table.labelId)
      .where(sql`${table.removedAt} is null`),
    index("idx_conversation_label_assignments_label").on(table.labelId),
  ],
);
export type ConversationLabelAssignmentRow =
  typeof conversationLabelAssignments.$inferSelect;

/* ── Live Agent presence (online/offline + concurrency, per team) ────────── */
/* ── Credit usage ledger (1 credit = 1 AI response; org-pooled) ──────────── */
export const creditUsage = pgTable(
  "credit_usage",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    /* Names the exact call purpose:
       'chat_reply' | 'voice_reply' | 'review_reply' (billed, credits>=1)
       'intent_preprocess' | 'knowledge_extraction'  (audit-only, credits=0) */
    action: text("action").notNull().default("chat_reply"),
    credits: integer("credits").notNull().default(1),
    conversationId: uuid("conversation_id"),
    reviewId: uuid("review_id"),
    /* Source row the tokens were consumed for — knowledge_extraction rows
       carry the knowledge_document_chunks id of the uploaded file / crawled
       link, so per-file token usage is a plain join. No FK on purpose:
       generic across audit actions and survives hard deletes. */
    refRowId: uuid("ref_row_id"),
    /* True when answered from cache (still logged; cost handling per pricing). */
    fromCache: boolean("from_cache").notNull().default(false),
    /* Token audit: what the producing model call consumed. Zero for
       non-AI rows (e.g. saved review replies). Basis for future
       token-based credit pricing. */
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    thinkingTokens: integer("thinking_tokens").notNull().default(0),
    /* Generated column: input + output + thinking. */
    totalTokens: integer("total_tokens").generatedAlwaysAs(
      sql`input_tokens + output_tokens + thinking_tokens`,
    ),
    /* Generated column — future token-based pricing: text = 1 credit per
       1000 total tokens (ceil), voice = minimum 15 credits. Switching
       billing to token-based = summing this instead of `credits`. */
    tokenCredits: integer("token_credits").generatedAlwaysAs(
      sql`CASE WHEN action = 'voice_reply' THEN GREATEST(CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0), 15)::integer ELSE CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0)::integer END`,
    ),
    aiModel: text("ai_model"),
    aiFamily: text("ai_family"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_credit_usage_org_created").on(table.orgId, table.createdAt),
    index("idx_credit_usage_team_created").on(table.teamId, table.createdAt),
  ],
);
export type CreditUsageRow = typeof creditUsage.$inferSelect;
export type NewCreditUsageRow = typeof creditUsage.$inferInsert;

/* ── Answer cache (cache-first: FAQ / semantic) ──────────────────────────── */
export const aiAnswerCache = pgTable(
  "ai_answer_cache",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /* Normalised question hash for exact-match fast path. */
    questionHash: text("question_hash").notNull(),
    questionText: text("question_text").notNull(),
    answerText: text("answer_text").notNull(),
    language: text("language").notNull().default("en"),
    /* Embedding for semantic (near-match) cache lookups. */
    embedding: vector768("embedding"),
    hitCount: integer("hit_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /* Invalidated when the KB is retrained. */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_ai_answer_cache_team_hash").on(
      table.teamId,
      table.questionHash,
    ),
    index("idx_ai_answer_cache_team_active").on(table.teamId, table.isActive),
  ],
);
export type AiAnswerCacheRow = typeof aiAnswerCache.$inferSelect;
export type NewAiAnswerCacheRow = typeof aiAnswerCache.$inferInsert;

/* ── Canned responses (per-business saved replies for Live Agents) ───────── */
export const cannedResponses = pgTable(
  "canned_responses",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /** Shortcut a human agent types to insert it, e.g. "/greeting". */
    shortcut: text("shortcut").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_canned_responses_team").on(table.teamId),
    uniqueIndex("uq_canned_responses_team_shortcut")
      .on(table.teamId, table.shortcut)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type CannedResponseRow = typeof cannedResponses.$inferSelect;
export type NewCannedResponseRow = typeof cannedResponses.$inferInsert;

/* ── Audit events (true action log) ──────────────────────────────────────
   A dedicated, append-only record of meaningful actions (settings changes,
   KB add/delete, training, member/agent changes, guardrail edits, etc.).
   The Audit Log page merges these with the derived business-record activity.
   ──────────────────────────────────────────────────────────────────────── */
/** One row per call to a tenant identity vault. Tokens only; timestamps are UTC. */
export const vaultAuditLog = pgTable(
  "vault_audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    teamId: uuid("team_id").notNull(),
    token: text("token"),
    channel: text("channel"),
    operation: text("operation")
      .$type<"lookup" | "create" | "resolve" | "update" | "delete">()
      .notNull(),
    outcome: text("outcome")
      .$type<
        | "success"
        | "not_found"
        | "rate_limited"
        | "error"
        | "timeout"
        | "circuit_open"
      >()
      .notNull(),
    httpStatus: smallint("http_status"),
    latencyMs: integer("latency_ms"),
  },
  (table) => [
    index("idx_vault_audit_log_team_created").on(table.teamId, table.createdAt),
  ],
);
export type VaultAuditLogRow = typeof vaultAuditLog.$inferSelect;
export type NewVaultAuditLogRow = typeof vaultAuditLog.$inferInsert;

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    /** Who performed the action (null = system / automated). */
    actorId: uuid("actor_id").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    /** Snapshot of the actor's name/email at the time. */
    actorName: text("actor_name"),
    /** Machine action key, e.g. "kb.link.added", "ai.guardrails.reset". */
    action: text("action").notNull(),
    /** Human label shown in the feed, e.g. "Knowledge link added". */
    label: text("label").notNull(),
    /** Grouping shown as the category column, e.g. "Knowledge", "AI Agent". */
    category: text("category").notNull().default("General"),
    /** Free-text detail (the affected item, value, etc.). */
    detail: text("detail"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_audit_events_team_created").on(table.teamId, table.createdAt),
  ],
);
export type AuditEventRow = typeof auditEvents.$inferSelect;
export type NewAuditEventRow = typeof auditEvents.$inferInsert;

/* Platform tables written by the separate admin app and read here (coupons,
   announcements, app_config). Re-exported so they are registered in the Drizzle
   `schema` namespace used by the db client. */
export * from "./platform-schema";

/* Integrations: API keys, webhooks, external API connections. */
export * from "./integrations-schema";

/* Booking: bookable resources, calendars, availability and appointments. */
export * from "./booking-schema";

/* Questionnaires: tenant-built forms and the responses they collect. */
export * from "./questionnaire-schema";


/* ── WhatsApp automations: reminders + drips ─────────────────────────── */
/** Who gets a WhatsApp message when a template is approved / rejected or a campaign finishes (one row per business). */
export const waAlertSettings = pgTable("wa_alert_settings", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  recipientPhone: text("recipient_phone"),
  notifyTemplates: boolean("notify_templates").notNull().default(false),
  notifyCampaigns: boolean("notify_campaigns").notNull().default(false),
  fallbackTemplate: text("fallback_template"),
  fallbackLanguage: text("fallback_language").notNull().default("en"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type WaAlertSettingsRow = typeof waAlertSettings.$inferSelect;

export const waAutomations = pgTable(
  "wa_automations",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => channelConnections.id, {
      onDelete: "set null",
    }),
    kind: text("kind").$type<"reminder" | "drip" | "journey">().notNull(),
    name: text("name").notNull(),
    status: text("status")
      .$type<"draft" | "active" | "paused">()
      .notNull()
      .default("draft"),
    /** The rules: see lib/whatsapp-campaigns/automation-config.ts. */
    config: jsonb("config").notNull().default({}),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_wa_automations_team_kind")
      .on(table.teamId, table.kind, table.status)
      .where(sql`${table.isDeleted} = false`),
  ],
);
export type WaAutomationRow = typeof waAutomations.$inferSelect;

export const waAutomationEnrollments = pgTable(
  "wa_automation_enrollments",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => waAutomations.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    occurrence: text("occurrence").notNull().default(""),
    stepIndex: integer("step_index").notNull().default(0),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    status: text("status")
      .$type<"active" | "completed" | "exited">()
      .notNull()
      .default("active"),
    exitReason: text("exit_reason"),
    /** Journeys: the step the customer is on, and what they are waiting for. */
    nodeId: text("node_id"),
    waitDeadline: timestamp("wait_deadline", { withTimezone: true }),
    waitStartedAt: timestamp("wait_started_at", { withTimezone: true }),
    waitEvent: text("wait_event"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_wa_enrollments_automation_contact_occurrence").on(
      table.automationId,
      table.contactId,
      table.occurrence,
    ),
  ],
);

/** Journeys: one row each time a customer passes a step (the report's funnel). */
export const waJourneySteps = pgTable(
  "wa_journey_steps",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => waAutomations.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => waAutomationEnrollments.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    outcome: text("outcome").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_wa_journey_steps_once").on(table.enrollmentId, table.nodeId, table.outcome),
  ],
);

/** Per-business WhatsApp Campaigns switches. */
export const waSettings = pgTable("wa_settings", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  unsubscribeReplyEnabled: boolean("unsubscribe_reply_enabled")
    .notNull()
    .default(false),
  unsubscribeReplyText: text("unsubscribe_reply_text"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});
