/**
 * Platform tables — WRITTEN by the separate admin app, READ by this one.
 *
 * They live in the same database as the customer app, which is what makes the
 * split work: the admin app publishes an announcement, issues a coupon or flips
 * an app-level switch, and this app picks it up on its next read. Nothing here
 * is written by the customer dashboard except `coupon_redemptions`, which
 * checkout appends to as it redeems, and `org_plan_offers.redeemed_*`, which
 * checkout stamps when an offered plan is bought.
 *
 * The admin console itself is NOT in this repo — it is a separate application.
 * `admin_users` is deliberately not modelled here: this app never queries it,
 * and a Drizzle definition for a table only another app touches is a claim of
 * ownership that isn't true. (It still exists in the database, and
 * `app_config.updated_by` still points at it — see that column.)
 *
 * String "enum" columns are plain text (typed via `$type`) to avoid Postgres
 * CREATE TYPE churn; allowed values are documented inline and enforced in app
 * code.
 */
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** PERCENT = % off, AMOUNT = fixed currency off. */
export type CouponDiscountType = "PERCENT" | "AMOUNT";
/** What a coupon applies to. PLAN uses `planId`. */
export type CouponScope = "ALL" | "PLAN" | "BOOSTERS" | "ADDONS" | "ONBOARDING";

/**
 * Discount coupons created by admins, validated and redeemed at checkout by
 * lib/billing/coupons.ts.
 *
 * Also carries affiliate codes: when `affiliateId` is set, a redemption earns
 * that affiliate commission on `couponRedemptions.revenueGenerated`. This is why
 * the affiliate program does not need its own code tables — see
 * drizzle/coupons_affiliate_attribution.sql.
 */
export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    name: text("name"),
    /** PERCENT | AMOUNT */
    discountType: text("discount_type")
      .$type<CouponDiscountType>()
      .notNull()
      .default("PERCENT"),
    /** Percent (0-100) when PERCENT, else currency amount. */
    discountValue: numeric("discount_value", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    currency: text("currency").notNull().default("USD"),
    /** ALL | PLAN | BOOSTERS | ADDONS | ONBOARDING */
    scope: text("scope").$type<CouponScope>().notNull().default("ALL"),
    /** Pricing plan id when scope = PLAN (e.g. "scale" for the $299 tier). */
    planId: text("plan_id"),
    /** Null = unlimited. Total redemptions allowed across all customers. */
    maxRedemptions: integer("max_redemptions"),
    /** How many times one customer may use it (default 1). */
    perCustomerLimit: integer("per_customer_limit").notNull().default(1),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    redemptionCount: integer("redemption_count").notNull().default(0),
    /**
     * Affiliate who earns on this code. Null = ordinary admin coupon.
     * Unconstrained on purpose — the affiliate identity store lives in a
     * separate application, so there is no foreign key to point at.
     */
    affiliateId: text("affiliate_id"),
    /** Percent of revenue paid to the affiliate. Null = inherit their default. */
    commissionRate: numeric("commission_rate", { precision: 5, scale: 2 }),
    /** Months commission accrues before stopping. Null = inherit the default. */
    commissionDurationMonths: integer("commission_duration_months"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [index("idx_coupons_code").on(t.code)],
);
export type Coupon = typeof coupons.$inferSelect;
export type NewCoupon = typeof coupons.$inferInsert;

/**
 * One row per successful coupon use, written at checkout completion.
 *
 * `orgId` + `revenueGenerated` are what affiliate commission is calculated from
 * when the coupon carries an `affiliateId`.
 */
export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "cascade" }),
    orgId: uuid("org_id"),
    customerEmail: text("customer_email"),
    /** Discount given on this redemption (currency amount). */
    amountDiscounted: numeric("amount_discounted", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    /** Net revenue from the order the coupon was used on. */
    revenueGenerated: numeric("revenue_generated", { precision: 20, scale: 4 })
      .notNull()
      .default("0"),
    currency: text("currency").notNull().default("USD"),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_coupon_redemptions_coupon").on(t.couponId),
    index("idx_coupon_redemptions_redeemed_at").on(t.redeemedAt),
  ],
);
export type CouponRedemption = typeof couponRedemptions.$inferSelect;
export type NewCouponRedemption = typeof couponRedemptions.$inferInsert;

/**
 * A plan made checkout-able for ONE organization by staff (enterprise / custom
 * plans). The admin app writes the offer and `cancelledAt`; this app reads it
 * and writes `redeemedAt` / `redeemedSubscriptionId` when the plan is bought.
 * Open = not cancelled, not redeemed, not expired — see lib/billing/plan-eligibility.ts.
 */
/** Who/where for one stage of an offer. Any field may be null. */
export type OfferContext = {
  at: string;
  ip: string | null;
  /** The site the request was made on, e.g. https://app.replycleverly.com. */
  website: string | null;
  device: "mobile" | "tablet" | "desktop" | "bot" | "unknown";
  userAgent: string | null;
  country: string | null;
  city: string | null;
};
export type OrgPlanOfferMetadata = {
  created?: OfferContext;
  checkout?: OfferContext;
  redeemed?: OfferContext;
};

export const orgPlanOffers = pgTable(
  "org_plan_offers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id").notNull(),
    planId: text("plan_id").notNull(),
    /** monthly | yearly */
    billingInterval: text("billing_interval").notNull(),
    note: text("note"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Admin-owned. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Dashboard-owned. */
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    redeemedSubscriptionId: text("redeemed_subscription_id"),
    /** Audit context per stage: `created` (admin app), `checkout` and
     *  `redeemed` (this app). See OfferContext. */
    metadata: jsonb("metadata")
      .$type<OrgPlanOfferMetadata>()
      .notNull()
      .default({}),
  },
  (t) => [index("org_plan_offers_org_idx").on(t.orgId, t.createdAt)],
);
export type OrgPlanOffer = typeof orgPlanOffers.$inferSelect;

/** BANNER = thin bar under the site header; FLASH = full-screen modal/popup. */
export type AnnouncementType = "BANNER" | "FLASH";

/**
 * Site-wide announcements published from the admin Marketing tab and consumed
 * by the marketing site + app via a public read endpoint. A BANNER shows under
 * the header; a FLASH shows once as a closable modal. Active when isActive and
 * now() is within [startsAt, endsAt] (null bounds = open-ended).
 */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** BANNER | FLASH */
    type: text("type").$type<AnnouncementType>().notNull().default("BANNER"),
    title: text("title"),
    body: text("body"),
    /** Optional image for FLASH screens. */
    imageUrl: text("image_url"),
    linkUrl: text("link_url"),
    linkLabel: text("link_label"),
    /** Banner background / accent (hex). */
    bgColor: text("bg_color"),
    dismissible: boolean("dismissible").notNull().default(true),
    isActive: boolean("is_active").notNull().default(false),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [index("idx_announcements_active").on(t.isActive, t.type)],
);
export type Announcement = typeof announcements.$inferSelect;
export type NewAnnouncement = typeof announcements.$inferInsert;

/**
 * Platform-wide (app level) configuration — one row per setting, addressed by
 * `key`, which IS the primary key (no surrogate uuid: a setting is its name,
 * and two rows claiming the same key would leave the winner to whichever query
 * ran last).
 *
 * For values that are identical for every tenant and must be changeable without
 * a deploy. Per-business settings belong on `teams` (e.g. isKbUploadEnabled),
 * per-tenant ones on `organizations` — do not grow a `teamId` column here.
 *
 * A MISSING ROW means "use the code default"; every reader must handle that,
 * which is what makes adding and removing keys safe.
 *
 * Never store secrets here: this table is meant to be rendered in the admin UI
 * and is readable by anything holding a database connection. Credentials go to
 * Supabase Vault or the workers' deploy-pushed secrets.
 *
 * See supabase/migrations/20260909000200_app_config.sql.
 */
export const appConfig = pgTable("app_config", {
  /** Dotted lowercase identifier, e.g. "knowledge.max_upload_mb". */
  key: text("key").primaryKey(),
  /** The setting as jsonb: boolean, number, string or object. */
  value: jsonb("value").notNull(),
  /** Operator-facing explanation, rendered beside the field in the console. */
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** Maintained by the app_config_set_updated_at trigger. */
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  /** The admin-app account that last wrote the row (never a tenant
   *  user_profile). The database still enforces the foreign key to
   *  `admin_users`; it is not expressed here because that table belongs to the
   *  admin app and this one only ever reads the resulting value. */
  updatedBy: uuid("updated_by"),
});
export type AppConfigRow = typeof appConfig.$inferSelect;
export type NewAppConfigRow = typeof appConfig.$inferInsert;
