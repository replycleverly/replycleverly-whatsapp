import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";

import { getDb, type DbClient, type DbTransaction } from "@/lib/db";
import {
  extraBusinessSubscriptions,
  organizations,
  organizationSubscriptions,
  planPricing,
  pricingPlans,
  addonPricing,
  userProfile,
  type Invoice,
  type OrganizationSubscription,
  type SubscriptionKind,
} from "@/lib/db/schema";
import {
  createPayment,
  chargeMit,
  type CreatePaymentInput,
} from "@/lib/skipcash/client";
import { skipCashReturnUrl, skipCashWebhookUrl } from "@/lib/skipcash/config";
import type { SkipCashPayment } from "@/lib/skipcash/types";
import {
  isPaid,
  isTerminalFailure,
  SKIPCASH_STATUS,
  statusLabel,
} from "@/lib/skipcash/status";
import {
  addMonthsUtc,
  computeFirstChargeProration,
  computeUpgradeTopUp,
  fromIsoDate,
  isoDate,
  nextBillingDate,
  toMoney,
} from "@/lib/billing/proration";
import { createInvoiceForPayment } from "@/lib/billing/invoices";
import {
  computeCouponDiscount,
  couponDiscountLabel,
  recordCouponRedemption,
  validateCouponForPurchase,
} from "@/lib/billing/coupons";
import { creditsForPack, type AddonCode } from "@/lib/billing/addon-pricing";
import {
  isCreditPack,
  YEARLY_SERVICE_MONTHS,
  type CheckoutInterval,
  type CheckoutPlan,
  type CreditPack,
} from "@/lib/billing/config";
import { getGraceAttemptsForOrg } from "@/lib/billing/grace-attempts";
import { renderInvoicePdf } from "@/lib/billing/invoice-pdf";
import { sendAccountEmail } from "@/lib/support/notify";
import { isOrgDeleted } from "@/lib/org/status";
import {
  canCheckoutPlan,
  isPublicSelfServePlan,
  recordOfferCheckout,
  redeemPlanOffer,
} from "@/lib/billing/plan-eligibility";

/**
 * SkipCash billing engine — the app-side subscription machinery that Stripe
 * used to provide. SkipCash has no native subscriptions, so this module owns
 * the whole lifecycle:
 *
 *   - startPlanCheckout / startAddonCheckout: create a PENDING
 *     organization_subscriptions row and a SkipCash hosted payment
 *     (`mit: true`, so the page tokenizes the card) → { url } to redirect to.
 *     Plan signups mid-month are prorated to the month end; monthly plans then
 *     renew on the 1st. Yearly plans charge the 12-month price for 14 months
 *     of service (per plan_pricing). Add-ons renew on their purchase
 *     anniversary.
 *   - recordPaidPayment: called by the SkipCash webhook (and the sandbox
 *     verify path). Issues the invoice (whose unique skipcash_payment_id is
 *     the idempotency gate), saves the card token, activates the PENDING row
 *     and applies its entitlements, or completes a pending hosted upgrade.
 *   - changePlan upgrades: charged immediately via MIT against the saved card
 *     (prorated price difference for the rest of the month); downgrades are
 *     recorded in pending_plan_id and applied by the cron at the next renewal.
 *   - runDueBilling: the daily cron. Charges every ACTIVE row whose
 *     next_charge_at has arrived via POST /api/v1/payments/mit, extends the
 *     period on success, and duns on failure (daily retry, warning email on
 *     the first failure, downgrade after the org's grace attempts).
 *
 * Identity model: we mint our own subscription ids (`scs_<uuid>`). Every
 * SkipCash charge carries TransactionId = `<subscriptionId>.<nonce>` and
 * Custom1 = orgId, so any webhook/payment can be traced back to its ledger
 * row. The organizations.stripe_subscription_id / _booster_ / _whitelabel_
 * columns keep working as "the org's active subscription id" pointers and now
 * hold these `scs_` ids — downstream reads (whitelabel checks, addon guards)
 * are unchanged.
 *
 * Migration note: rows created by the old Stripe webhook keep their `sub_...`
 * ids and have next_charge_at = null, so the cron never touches them — Stripe
 * and SkipCash subscriptions coexist until the last Stripe subscriber is
 * migrated (which requires them to re-enter a card on the SkipCash page).
 */

/** Any Drizzle executor — the shared client or an open transaction. */
type DbExecutor = DbClient | DbTransaction;

/**
 * Catalog prices, subscription rows, invoices, and the UI are all USD.
 * SkipCash settles exclusively in Qatari Riyal, so amounts are converted with
 * the fixed USD→QAR peg at the wire boundary only ({@link usdToQar}) — the
 * QAR figure never enters our records except inside raw gateway payloads.
 */
export const BILLING_CURRENCY = "USD";

/** QAR has been pegged to the US dollar at this central-bank rate since 2001. */
export const USD_TO_QAR_RATE = 3.64;

/** USD amount (string/number) → the 2dp QAR string SkipCash charges. */
export function usdToQar(usd: string | number): string {
  const n = typeof usd === "number" ? usd : Number(usd);
  return toMoney(n * USD_TO_QAR_RATE);
}

/** QAR amount reported by SkipCash → the 2dp USD string for our records. */
export function qarToUsd(qar: string | number): string {
  const n = typeof qar === "number" ? qar : Number(qar);
  return toMoney(n / USD_TO_QAR_RATE);
}

export { YEARLY_SERVICE_MONTHS };

const KIND_LABELS: Record<string, string> = {
  plan: "Plan",
  credit_booster: "AI Credit Booster",
  extra_business: "Additional Business",
  whitelabel: "Whitelabel",
  onboarding: "AI Agent Setup",
  card_update: "Card Verification",
};

/** Nominal USD charge for a card update with no outstanding renewal to settle
    (SkipCash has no zero-amount authorization — tokenizing needs a payment). */
const CARD_VERIFICATION_AMOUNT = "1.00";

function newSubscriptionId(): string {
  return `scs_${randomUUID()}`;
}

/**
 * Per-charge TransactionId sent to SkipCash, which caps the field at 40
 * characters (sandbox-validated) — the subscription id's uuid without
 * prefix/dashes (32 hex) + "." + a 7-char nonce = exactly 40. The nonce makes
 * each charge attempt's id unique; the head maps back to the ledger row via
 * subscriptionIdFromTransactionId.
 */
function newTransactionId(subscriptionId: string): string {
  const compact = subscriptionId.replace(/^scs_/, "").replace(/-/g, "");
  const nonce = randomUUID().replace(/-/g, "").slice(0, 7);
  return `${compact}.${nonce}`;
}

/** Extract our subscription id (`scs_<uuid>`) from a SkipCash TransactionId, or null. */
export function subscriptionIdFromTransactionId(
  transactionId: string | null | undefined,
): string | null {
  if (!transactionId) return null;
  const head = transactionId.split(".")[0] ?? "";
  // Legacy long form ("scs_<uuid>.<nonce>", pre-40-char-limit).
  if (head.startsWith("scs_")) return head;
  // Compact form: 32 hex chars → re-insert the uuid dashes.
  if (/^[0-9a-f]{32}$/i.test(head)) {
    const dashed = `${head.slice(0, 8)}-${head.slice(8, 12)}-${head.slice(12, 16)}-${head.slice(16, 20)}-${head.slice(20)}`;
    return `scs_${dashed.toLowerCase()}`;
  }
  return null;
}

/** Last 4 digits of a masked card number like "520000XXXXXX2151". */
function last4(cardNumber: string | null | undefined): string | null {
  const digits = (cardNumber ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export type BillingContact = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
};

/** Split a display name into SkipCash's required First/Last pair. */
function splitName(name: string | null | undefined): {
  first: string;
  last: string;
} {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: "Customer", last: "Account" };
  if (parts.length === 1) return { first: parts[0], last: parts[0] };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

/**
 * Normalize a phone number for SkipCash, which VALIDATES the field — an
 * invalid/placeholder value fails the whole create-payment call with
 * `errorCode 2 "Invalid details!"` (confirmed against the sandbox). Returns
 * digits with an optional leading `+`, or null when there's no usable number
 * (never fabricate one).
 */
export function normalizeBillingPhone(
  value: string | null | undefined,
): string | null {
  const cleaned = (value ?? "").replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (/^0+$/.test(digits)) return null; // all-zero placeholder
  return cleaned;
}

/** Shared user-facing error when no valid billing phone can be resolved. */
export const MISSING_PHONE_ERROR =
  "A valid mobile number is required for billing. Please add one to your profile (Settings → Profile) and try again.";

/**
 * Resolve the billing contact SkipCash requires on every payment. Prefers the
 * org's stored billing_* fields; falls back to the org owner's profile and
 * persists that snapshot onto the org so MIT renewals (no user present) always
 * have a stable contact. Returns null when no VALID phone (or email) exists
 * anywhere — callers must surface MISSING_PHONE_ERROR rather than send a
 * placeholder, because SkipCash rejects the entire payment over a bad phone.
 */
export async function billingContactForOrg(
  orgId: string,
): Promise<BillingContact | null> {
  const db = getDb();
  const [org] = await db
    .select({
      ownerId: organizations.ownerId,
      firstName: organizations.billingFirstName,
      lastName: organizations.billingLastName,
      phone: organizations.billingPhone,
      email: organizations.billingEmail,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  // A stored invalid phone (e.g. an old "00000000" placeholder) counts as
  // absent, so orgs polluted before this guard existed self-heal here.
  const storedPhone = normalizeBillingPhone(org?.phone);
  if (org?.firstName && org.lastName && org.email) {
    return {
      firstName: org.firstName,
      lastName: org.lastName,
      phone: storedPhone ?? "",
      email: org.email,
    };
  }

  let profile: {
    displayName: string | null;
    mobile: string | null;
    emailId: string;
  } | null = null;
  if (org?.ownerId) {
    const [row] = await db
      .select({
        displayName: userProfile.displayName,
        mobile: userProfile.mobile,
        emailId: userProfile.emailId,
      })
      .from(userProfile)
      .where(eq(userProfile.id, org.ownerId))
      .limit(1);
    profile = row ?? null;
  }

  const phone = storedPhone ?? normalizeBillingPhone(profile?.mobile);
  const email = org?.email ?? profile?.emailId ?? null;
  // if (!phone || !email) {
  //   return null;
  // }

  const { first, last } = splitName(org?.firstName ?? profile?.displayName);
  const contact: BillingContact = {
    firstName: org?.firstName ?? first,
    lastName: org?.lastName ?? last,
    phone: phone ?? "",
    email: email ?? "",
  };

  await db
    .update(organizations)
    .set({
      billingFirstName: contact.firstName,
      billingLastName: contact.lastName,
      billingPhone: contact.phone,
      billingEmail: contact.email,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, orgId));

  return contact;
}

/**
 * The org's billing address in SkipCash create-payment shape, or null when
 * nothing is on file. SkipCash requires the full set for US/UK/CA cards;
 * address1+address2 collapse into the single Street field.
 */
export async function billingAddressForOrg(
  orgId: string,
): Promise<NonNullable<CreatePaymentInput["address"]> | null> {
  const db = getDb();
  const [org] = await db
    .select({
      address1: organizations.billingAddress1,
      address2: organizations.billingAddress2,
      city: organizations.billingCity,
      state: organizations.billingState,
      country: organizations.billingCountry,
      postalCode: organizations.billingPostalCode,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) return null;
  const street = [org.address1, org.address2].filter(Boolean).join(", ");
  const address = {
    ...(street ? { street } : {}),
    ...(org.city ? { city: org.city } : {}),
    ...(org.state ? { state: org.state } : {}),
    ...(org.country ? { country: org.country } : {}),
    ...(org.postalCode ? { postalCode: org.postalCode } : {}),
  };
  return Object.keys(address).length > 0 ? address : null;
}

/** Catalog price for a (plan, interval), from plan_pricing.price_after_discount. */
export async function planPriceFor(
  plan: CheckoutPlan,
  interval: CheckoutInterval,
): Promise<number | null> {
  const db = getDb();
  const [row] = await db
    .select({ price: planPricing.priceAfterDiscount })
    .from(planPricing)
    .where(
      and(
        eq(planPricing.planId, plan),
        eq(planPricing.billingInterval, interval),
        eq(planPricing.isActive, true),
      ),
    )
    .limit(1);
  const price = row ? Number(row.price) : NaN;
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** Catalog amount/label for an add-on, from addon_pricing (not Stripe). */
export async function addonAmountFor(
  addonCode: AddonCode,
): Promise<{ amount: number; label: string; credits: number | null } | null> {
  const db = getDb();
  const [row] = await db
    .select({
      amount: addonPricing.amount,
      label: addonPricing.label,
      credits: addonPricing.credits,
    })
    .from(addonPricing)
    .where(
      and(
        eq(addonPricing.addonCode, addonCode),
        eq(addonPricing.isActive, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  const amount = Number(row.amount);
  return Number.isFinite(amount) && amount > 0
    ? { amount, label: row.label, credits: row.credits }
    : null;
}

/** The org's current ACTIVE plan subscription row, if any. */
export async function activePlanSubscription(
  orgId: string,
): Promise<OrganizationSubscription | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(organizationSubscriptions)
    .where(
      and(
        eq(organizationSubscriptions.orgId, orgId),
        eq(organizationSubscriptions.kind, "plan"),
        eq(organizationSubscriptions.subscriptionStatus, "ACTIVE"),
      ),
    )
    .orderBy(sql`${organizationSubscriptions.createdAt} desc`)
    .limit(1);
  return row ?? null;
}

type Period = { startsAt: string; endsAt: string; nextChargeAt: string | null };

/**
 * Service period starting at `from` for a subscription kind/interval.
 * Monthly plans anchor to the 1st (see lib/billing/proration.ts); add-ons
 * renew on their purchase anniversary; yearly grants 14 months per charge.
 */
function periodFrom(
  kind: SubscriptionKind,
  interval: CheckoutInterval,
  from: Date,
): Period {
  if (kind === "onboarding" || kind === "card_update") {
    const day = isoDate(from);
    return { startsAt: day, endsAt: day, nextChargeAt: null };
  }
  const end =
    interval === "yearly"
      ? addMonthsUtc(from, YEARLY_SERVICE_MONTHS)
      : kind === "plan"
        ? nextBillingDate(from)
        : addMonthsUtc(from, 1);
  return {
    startsAt: isoDate(from),
    endsAt: isoDate(end),
    nextChargeAt: isoDate(end),
  };
}

type StartCheckoutResult =
  | { type: "redirect"; url: string }
  | { type: "upgraded"; plan: CheckoutPlan; charged: string }
  | { type: "downgrade_scheduled"; plan: CheckoutPlan; effectiveDate: string }
  | { type: "error"; message: string };

/** Coupon snapshot carried from checkout to activation (first payment only). */
type AppliedCoupon = {
  id: string;
  code: string;
  /** Human-readable terms for the receipt, e.g. "20% off". */
  label: string;
  /** USD amount taken off the first charge, 2dp. */
  discount: string;
};

/**
 * Validate `couponCode` against a first-payment purchase and discount
 * `amount`. Returns the (possibly reduced) charge plus the coupon snapshot to
 * store on the PENDING row — or an error to surface inline. A missing/empty
 * code is a no-op, not an error.
 */
async function applyCouponToFirstCharge(params: {
  orgId: string;
  kind: SubscriptionKind;
  planId?: string | null;
  couponCode?: string | null;
  /** USD charge before the coupon, 2dp string. */
  amount: string;
}): Promise<
  | { ok: true; amount: string; coupon: AppliedCoupon | null }
  | { ok: false; message: string }
> {
  const code = params.couponCode?.trim();
  if (!code) return { ok: true, amount: params.amount, coupon: null };

  const validation = await validateCouponForPurchase({
    code,
    orgId: params.orgId,
    target: { kind: params.kind, planId: params.planId ?? null },
  });
  if (!validation.ok) return { ok: false, message: validation.error };

  const discount = computeCouponDiscount(Number(params.amount), validation.coupon);
  if (discount <= 0) return { ok: true, amount: params.amount, coupon: null };

  return {
    ok: true,
    amount: toMoney(Number(params.amount) - discount),
    coupon: {
      id: validation.coupon.id,
      code: validation.coupon.code,
      label: couponDiscountLabel(validation.coupon),
      discount: toMoney(discount),
    },
  };
}

/** Shared: insert the PENDING ledger row + hosted SkipCash payment. */
async function beginHostedPurchase(params: {
  orgId: string;
  kind: SubscriptionKind;
  planId?: string | null;
  tier?: string | null;
  interval: CheckoutInterval;
  /** USD charge — already discounted when `coupon` is set. */
  amount: string;
  description: string;
  /** Coupon applied to this first charge (renewals bill full price). */
  coupon?: AppliedCoupon | null;
  requestExtras?: Record<string, unknown>;
}): Promise<StartCheckoutResult> {
  const db = getDb();
  console.log("[SkipCash] beginHostedPurchase called with params:", params);
  const contact = await billingContactForOrg(params.orgId);
  console.log("[SkipCash] Loaded billing contact for org:", contact);
  if (!contact) {
    // return { type: "error", message: MISSING_PHONE_ERROR };
  }
  const subscriptionId = newSubscriptionId();
  console.log("[SkipCash] Generated new subscriptionId:", subscriptionId);
  const transactionId = newTransactionId(subscriptionId);
  console.log("[SkipCash] Generated new transactionId:", transactionId);
  const now = new Date();
  const period = periodFrom(params.kind, params.interval, now);
  console.log("[SkipCash] Computed period:", period);

  const request: CreatePaymentInput = {
    // params.amount is USD; SkipCash charges QAR.
    amount: usdToQar(params.amount),
    firstName: contact?.firstName ?? "",
    lastName: contact?.lastName ?? "",
    phone: contact?.phone ?? "",
    email: contact?.email ?? "",
    transactionId,
    orgId: params.orgId,
    saveCard: true,
    webhookUrl: skipCashWebhookUrl() ?? undefined,
    returnUrl: skipCashReturnUrl() ?? undefined,
    // Required by SkipCash for US/UK/CA cards; harmless elsewhere.
    address: (await billingAddressForOrg(params.orgId)) ?? undefined,
  };

  console.log("[SkipCash] Inserting PENDING organizationSubscriptions row...");
  await db.insert(organizationSubscriptions).values({
    orgId: params.orgId,
    kind: params.kind,
    planId: params.planId ?? null,
    tier: params.tier ?? null,
    subscriptionId,
    paymentStatus: "PENDING",
    subscriptionStatus: "PENDING",
    amount: params.amount,
    currency: BILLING_CURRENCY,
    conversionRate: String(USD_TO_QAR_RATE),
    startsAt: period.startsAt,
    endsAt: period.endsAt,
    nextChargeAt: period.nextChargeAt,
    billingInterval: params.interval,
    couponId: params.coupon?.id ?? null,
    couponCode: params.coupon?.code ?? null,
    couponDiscount: params.coupon?.discount ?? null,
    requestPayload: {
      description: params.description,
      transactionId,
      ...(params.coupon ? { coupon: params.coupon } : {}),
      ...params.requestExtras,
    },
  });

  console.log("[SkipCash] Creating hosted payment via createPayment:", request);
  const result = await createPayment(request);
  if (!result.ok || !result.data.payUrl) {
    console.error(
      "[SkipCash] createPayment failed or no payUrl returned:",
      result,
    );
    await db
      .update(organizationSubscriptions)
      .set({
        pgResponse: { error: result.ok ? "missing payUrl" : result.error },
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.subscriptionId, subscriptionId));
    return {
      type: "error",
      message: "Could not start checkout. Please try again.",
    };
  }

  console.log("[SkipCash] Hosted payment created. payUrl:", result.data.payUrl);
  await db
    .update(organizationSubscriptions)
    .set({
      pgResponse: result.data as unknown as Record<string, unknown>,
      updatedAt: new Date(),
    })
    .where(eq(organizationSubscriptions.subscriptionId, subscriptionId));

  console.log(
    "[SkipCash] Subscription row updated with payment gateway response; returning redirect.",
  );
  return { type: "redirect", url: result.data.payUrl };
}

/**
 * Start (or change) the org's plan subscription.
 *
 * - No active plan → hosted checkout for the prorated first charge (monthly,
 *   mid-month) or the full yearly price. Card is tokenized on the hosted page.
 * - Upgrade on the same interval → immediate MIT charge of the prorated price
 *   difference against the saved card (falls back to a hosted payment when no
 *   card is on file yet).
 * - Downgrade → recorded in pending_plan_id; the cron applies it at renewal.
 * - Interval switches on an active subscription aren't self-serve (cancel at
 *   period end first) — the proration model doesn't mix anchors.
 */
export async function startPlanCheckout(params: {
  orgId: string;
  plan: CheckoutPlan;
  interval: CheckoutInterval;
  /** Coupon for the FIRST payment of a new subscription only. */
  couponCode?: string | null;
}): Promise<StartCheckoutResult> {
  console.log("[SkipCash] startPlanCheckout called with params:", params);
  const { orgId, plan, interval } = params;
  const db = getDb();

  // A deleted org has no dashboard to reach this from, but the route is
  // reachable by anything holding a stale session — refuse before any money
  // moves. Same guard on every checkout entry point below.
  if (await isOrgDeleted(orgId, db)) {
    return { type: "error", message: DELETED_ORG_BILLING_ERROR };
  }

  // Which plans an org may buy is data: a public plan, or one staff offered to
  // this org (org_plan_offers). Checked here, the shared entry point, so no
  // caller can reach the payment page for a plan the org isn't allowed.
  if (!(await canCheckoutPlan({ orgId, planId: plan, interval }))) {
    return {
      type: "error",
      message:
        "This plan isn't available for your organization. Please contact support.",
    };
  }

  // Audit: who is paying for an offered plan, and from where.
  await recordOfferCheckout({ orgId, planId: plan, interval });

  const newPrice = await planPriceFor(plan, interval);
  console.log(
    `[SkipCash] Calculated new price for plan "${plan}" and interval "${interval}":`,
    newPrice,
  );
  if (newPrice === null) {
    console.warn(
      `[SkipCash] Plan "${plan}" with interval "${interval}" is not available for checkout.`,
    );
    return {
      type: "error",
      message:
        "This plan isn't available for checkout yet. Please contact support.",
    };
  }

  const active = await activePlanSubscription(orgId);
  console.log(`[SkipCash] Active subscription for orgId "${orgId}":`, active);

  // No SkipCash-managed active plan → fresh subscription checkout.
  if (!active || !active.subscriptionId?.startsWith("scs_")) {
    const proration =
      interval === "monthly" ? computeFirstChargeProration(newPrice) : null;
    console.log(
      `[SkipCash] No active SkipCash subscription. Proration result:`,
      proration,
    );
    // The coupon discounts the actual first charge — i.e. the prorated
    // amount for mid-month monthly signups, the full price otherwise.
    const withCoupon = await applyCouponToFirstCharge({
      orgId,
      kind: "plan",
      planId: plan,
      couponCode: params.couponCode,
      amount: proration ? proration.amount : toMoney(newPrice),
    });
    if (!withCoupon.ok) return { type: "error", message: withCoupon.message };
    console.log(
      `[SkipCash] Starting beginHostedPurchase with amount:`,
      withCoupon.amount,
    );
    return await beginHostedPurchase({
      orgId,
      kind: "plan",
      planId: plan,
      interval,
      amount: withCoupon.amount,
      description: `${KIND_LABELS.plan}: ${plan} (${interval})`,
      coupon: withCoupon.coupon,
      requestExtras: proration ? { proration } : {},
    });
  }

  // Coupons only discount a NEW subscription's first payment — plan changes
  // on an active subscription (upgrade top-ups, scheduled downgrades) are
  // not eligible. Reject rather than silently ignore the code.
  if (params.couponCode?.trim()) {
    return {
      type: "error",
      message:
        "Coupons apply to new subscriptions only, not to plan changes on an active subscription.",
    };
  }

  const currentPlan = active.planId;
  const currentInterval =
    (active.billingInterval as CheckoutInterval) ?? "monthly";
  console.log(
    `[SkipCash] Current plan:`,
    currentPlan,
    `Current interval:`,
    currentInterval,
  );

  if (currentPlan === plan && currentInterval === interval) {
    console.info(
      `[SkipCash] User already subscribed to plan "${plan}" with interval "${interval}".`,
    );
    return {
      type: "error",
      message: "You are already subscribed to this plan.",
    };
  }
  if (currentInterval !== interval) {
    console.warn(
      `[SkipCash] Interval switching attempted: from "${currentInterval}" to "${interval}".`,
    );
    return {
      type: "error",
      message:
        "Switching between monthly and yearly billing isn't automatic yet. Cancel your current subscription at period end, then subscribe on the new interval.",
    };
  }
  // Self-serve plan changes only start from a plan on public sale. An org on a
  // custom (enterprise) plan changes it with support, not here.
  if (!currentPlan || !(await isPublicSelfServePlan(currentPlan))) {
    console.error(
      `[SkipCash] Current plan "${currentPlan}" is not a valid checkout plan or missing.`,
    );
    return {
      type: "error",
      message:
        "Your current subscription can't be changed automatically. Please contact support.",
    };
  }

  const oldPrice = await planPriceFor(currentPlan, currentInterval);
  console.log(
    `[SkipCash] Old price for current plan "${currentPlan}" and interval "${currentInterval}":`,
    oldPrice,
  );
  if (oldPrice === null) {
    console.error(
      `[SkipCash] No pricing found for current plan "${currentPlan}".`,
    );
    return {
      type: "error",
      message:
        "Your current plan's pricing is unavailable. Please contact support.",
    };
  }

  // Downgrade → applies at the next renewal; nothing is charged now.
  if (newPrice <= oldPrice) {
    console.log(
      `[SkipCash] Downgrade detected: scheduling downgrade to "${plan}" at next renewal.`,
    );
    await db
      .update(organizationSubscriptions)
      .set({ pendingPlanId: plan, updatedAt: new Date() })
      .where(eq(organizationSubscriptions.id, active.id));
    return {
      type: "downgrade_scheduled",
      plan,
      effectiveDate: active.nextChargeAt ?? active.endsAt,
    };
  }

  // Upgrade → prorated top-up for the remaining days of the current month.
  const topUp = computeUpgradeTopUp(oldPrice, newPrice);
  console.log(`[SkipCash] Upgrade detected. Calculated top-up:`, topUp);

  const [org] = await db
    .select({ tokenId: organizations.skipcashTokenId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  const tokenId = org?.tokenId?.trim() || null;
  console.log("[SkipCash] Loaded org SkipCash tokenId:", tokenId);

  // Zero top-up (e.g. upgrade on the last day) → just switch the plan.
  if (topUp.isZero) {
    console.log(
      `[SkipCash] Zero top-up for upgrade; applying plan switch immediately.`,
    );
    await applyPlanSwitch(active, plan, newPrice);
    return { type: "upgraded", plan, charged: "0.00" };
  }

  if (!tokenId) {
    // No saved card (e.g. org migrated from Stripe) → hosted payment for the
    // top-up; recordPaidPayment completes the switch via pendingUpgrade.
    const transactionId = newTransactionId(active.subscriptionId);
    console.log(
      "[SkipCash] No tokenId found. Hosted payment required for upgrade. TransactionId:",
      transactionId,
    );
    const contact = await billingContactForOrg(orgId);
    console.log("[SkipCash] Loaded billing contact for org:", contact);
    if (!contact) {
      return { type: "error", message: MISSING_PHONE_ERROR };
    }
    const result = await createPayment({
      amount: usdToQar(topUp.amount),
      firstName: contact.firstName,
      lastName: contact.lastName,
      phone: contact.phone,
      email: contact.email,
      transactionId,
      orgId,
      saveCard: true,
      webhookUrl: skipCashWebhookUrl() ?? undefined,
      returnUrl: skipCashReturnUrl() ?? undefined,
      address: (await billingAddressForOrg(orgId)) ?? undefined,
    });
    console.log("[SkipCash] Upgrade payment hosted result:", result);
    if (!result.ok || !result.data.payUrl) {
      console.error(
        "[SkipCash] Failed to create upgrade payment through hosted checkout:",
        result,
      );
      return {
        type: "error",
        message: "Could not start the upgrade payment. Please try again.",
      };
    }
    await db
      .update(organizationSubscriptions)
      .set({
        requestPayload: {
          ...(active.requestPayload as Record<string, unknown> | null),
          pendingUpgrade: { plan, amount: topUp.amount, transactionId },
        },
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.id, active.id));
    console.log(
      `[SkipCash] Upgrade payment initiated via hosted checkout. Redirecting to: ${result.data.payUrl}`,
    );
    return { type: "redirect", url: result.data.payUrl };
  }

  const contact = await billingContactForOrg(orgId);
  console.log(
    "[SkipCash] Loaded billing contact; proceeding with MIT charge.",
    contact,
  );
  if (!contact) {
    return { type: "error", message: MISSING_PHONE_ERROR };
  }
  const charge = await chargeMit({
    amount: usdToQar(topUp.amount),
    firstName: contact.firstName,
    lastName: contact.lastName,
    phone: contact.phone,
    email: contact.email,
    transactionId: newTransactionId(active.subscriptionId),
    orgId,
    tokenId,
  });
  console.log("[SkipCash] MIT charge result:", charge);

  if (!charge.ok || !isPaid(charge.data.statusId)) {
    console.error(
      "[SkipCash] Failed to MIT charge saved card for upgrade. Charge result:",
      charge,
    );
    return {
      type: "error",
      message:
        "We couldn't charge your saved card for the upgrade. Please try again or update your payment method.",
    };
  }

  console.log(
    "[SkipCash] MIT charge successful, applying plan switch and recording new invoice.",
  );
  // The charge already happened and can't roll back; the plan switch and its
  // invoice commit together so the ledger can never show one without the other.
  // Receipt captured inside the tx, emailed AFTER commit (never inside it).
  let receiptInvoice: Invoice | null = null;
  await db.transaction(async (tx) => {
    await applyPlanSwitch(active, plan, newPrice, charge.data, tx);
    const { invoice, created } = await createInvoiceForPayment(
      {
        orgId,
        currency: BILLING_CURRENCY,
        conversionRate: USD_TO_QAR_RATE,
        chargedAmount: charge.data.amount,
        chargedCurrency: charge.data.currency ?? "QAR",
        kind: "plan",
        planId: plan,
        description: `Upgrade to ${plan} — prorated (${topUp.remainingDays} of ${topUp.daysInMonth} days)`,
        amount: topUp.amount,
        subscriptionId: active.subscriptionId,
        skipcashPaymentId: charge.data.id,
        transactionId: charge.data.transactionId,
        periodStart: isoDate(new Date()),
        periodEnd: active.endsAt,
        cardBrand: charge.data.cardType ?? null,
        cardLast4: last4(charge.data.cardNumber),
      },
      tx,
    );
    // `created` gates the receipt so a retried charge can't email twice.
    if (created) receiptInvoice = invoice;
  });
  if (receiptInvoice) await sendReceiptEmail(orgId, receiptInvoice);
  console.log(
    `[SkipCash] Upgrade complete for orgId "${orgId}" to plan "${plan}". Top-up charged: ${topUp.amount}`,
  );
  return { type: "upgraded", plan, charged: topUp.amount };
}

/**
 * Switch the active plan row + org to `plan` (upgrade path). The ledger row
 * and the org's entitlement pointer must move together, so this runs in its
 * own transaction unless the caller passes one in via `db`.
 */
async function applyPlanSwitch(
  active: OrganizationSubscription,
  plan: CheckoutPlan,
  newPrice: number,
  payment?: SkipCashPayment,
  db?: DbExecutor,
): Promise<void> {
  const run = async (tx: DbExecutor) => {
    await tx
      .update(organizationSubscriptions)
      .set({
        planId: plan,
        amount: toMoney(newPrice),
        pendingPlanId: null,
        paymentStatus: "PAID",
        ...(payment
          ? {
            pgResponse: payment as unknown as Record<string, unknown>,
            chargedAmount: payment.amount,
            chargedCurrency: payment.currency ?? "QAR",
          }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.id, active.id));
    await tx
      .update(organizations)
      .set({ orgPlanId: plan, updatedAt: new Date() })
      .where(eq(organizations.id, active.orgId));
    await redeemPlanOffer(tx, {
      orgId: active.orgId,
      planId: plan,
      subscriptionId: active.subscriptionId,
    });
  };
  if (db) {
    await run(db);
    return;
  }
  await getDb().transaction(run);
}

/**
 * Start an add-on purchase (credit booster, extra business, whitelabel,
 * onboarding) through the hosted page. All add-ons are monthly-anniversary
 * subscriptions except onboarding (one-time).
 */
export async function startAddonCheckout(params: {
  orgId: string;
  kind: Exclude<SubscriptionKind, "plan">;
  addonCode: AddonCode;
  tier?: CreditPack;
  /**
   * extra_business only: buy several in ONE subscription. Multiplies the
   * charge; stored in the row's request payload so activation grants — and
   * every renewal re-bills — unit price × quantity.
   */
  quantity?: number;
}): Promise<StartCheckoutResult> {
  if (await isOrgDeleted(params.orgId)) {
    return { type: "error", message: DELETED_ORG_BILLING_ERROR };
  }
  const addon = await addonAmountFor(params.addonCode);
  if (!addon) {
    return {
      type: "error",
      message:
        "This add-on isn't available for checkout yet. Please contact support.",
    };
  }
  const quantity =
    params.kind === "extra_business"
      ? Math.max(1, Math.floor(params.quantity ?? 1))
      : 1;
  // No coupon here by design: add-ons always bill the catalog price (coupons
  // are plan-checkout only, see COUPON_PLANS_ONLY_ERROR).
  return beginHostedPurchase({
    orgId: params.orgId,
    kind: params.kind,
    tier: params.tier ?? null,
    interval: "monthly",
    amount: toMoney(addon.amount * quantity),
    description: quantity > 1 ? `${addon.label} × ${quantity}` : addon.label,
    ...(quantity > 1 ? { requestExtras: { quantity } } : {}),
  });
}

/**
 * Quantity purchased under one subscription row (extra_business batches).
 * Stored in request_payload at checkout; absent/invalid values mean 1 so
 * pre-quantity rows keep behaving exactly as before.
 */
function subscriptionQuantity(row: OrganizationSubscription): number {
  const payload = row.requestPayload as { quantity?: unknown } | null;
  const raw = payload?.quantity;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 1
    ? Math.min(raw, 100)
    : 1;
}

/**
 * Start an "update card" flow: a hosted SkipCash payment whose real purpose is
 * re-tokenizing a new card (`saveCard: true` — recordPaidPayment saves the
 * token from any paid payment).
 *
 * - Mid-dunning plan subscription (ACTIVE with failed renewal attempts) → the
 *   charge IS the outstanding renewal: current catalog price (pending
 *   downgrade applied), completed by recordPaidPayment via the pendingArrears
 *   marker — new card saved, arrears cleared, period advanced, dunning reset,
 *   all in one payment.
 * - Everyone else (healthy subscription, or none) → a nominal one-time
 *   "Card verification" charge through the normal PENDING-row flow.
 */
export async function startCardUpdate(
  orgId: string,
): Promise<StartCheckoutResult> {
  const db = getDb();
  if (await isOrgDeleted(orgId, db)) {
    return { type: "error", message: DELETED_ORG_BILLING_ERROR };
  }
  const active = await activePlanSubscription(orgId);
  const inDunning =
    !!active?.subscriptionId?.startsWith("scs_") &&
    (active.failedAttempts ?? 0) > 0;

  if (active && inDunning) {
    const interval = (active.billingInterval as CheckoutInterval) ?? "monthly";
    // Mirror renewSubscription: a scheduled downgrade takes effect on this
    // (arrears) renewal, and the price is the current catalog price.
    const effectivePlan = active.pendingPlanId || active.planId || null;
    const price = effectivePlan
      ? await planPriceFor(effectivePlan, interval)
      : null;
    if (effectivePlan && price !== null) {
      const contact = await billingContactForOrg(orgId);
      if (!contact) {
        return { type: "error", message: MISSING_PHONE_ERROR };
      }
      const transactionId = newTransactionId(active.subscriptionId!);
      const amount = toMoney(price);
      const result = await createPayment({
        amount: usdToQar(amount),
        firstName: contact.firstName,
        lastName: contact.lastName,
        phone: contact.phone,
        email: contact.email,
        transactionId,
        orgId,
        saveCard: true,
        webhookUrl: skipCashWebhookUrl() ?? undefined,
        returnUrl: skipCashReturnUrl() ?? undefined,
        address: (await billingAddressForOrg(orgId)) ?? undefined,
      });
      if (!result.ok || !result.data.payUrl) {
        return {
          type: "error",
          message: "Could not start the card update. Please try again.",
        };
      }
      await db
        .update(organizationSubscriptions)
        .set({
          requestPayload: {
            ...(active.requestPayload as Record<string, unknown> | null),
            pendingArrears: { transactionId, amount, planId: effectivePlan },
          },
          updatedAt: new Date(),
        })
        .where(eq(organizationSubscriptions.id, active.id));
      return { type: "redirect", url: result.data.payUrl };
    }
    // Renewal price unavailable → fall through to the plain verification
    // charge; the cron keeps owning the arrears.
  }

  return beginHostedPurchase({
    orgId,
    kind: "card_update",
    interval: "monthly",
    amount: CARD_VERIFICATION_AMOUNT,
    description: KIND_LABELS.card_update,
  });
}

/** How many gateway events one attempt's row keeps (oldest dropped first). */
const MAX_GATEWAY_EVENTS = 20;

/**
 * Keep what the gateway reports about a checkout payment that did NOT succeed.
 *
 * Only a PAID payment creates an invoice, so a card declined on SkipCash's
 * hosted page used to leave nothing behind but a row stuck at PENDING that
 * looked the same as an abandoned checkout.
 *
 * SkipCash sends a webhook for every status change, and for a failure it does
 * NOT finish the original payment (to keep its link usable): it stores a copy of
 * the transaction with a NEW payment id and the status Fail, and calls us with
 * that id. The merchant order id (`transactionId`) is the same, so that is what
 * finds the row; the payment id is new each time and unknown to us. Every
 * terminal event (canceled, failed, rejected) is therefore appended to the row's
 * `request_payload.gatewayEvents`, so each failed attempt's payment id can be
 * looked up later:
 *   - failed / rejected -> payment_status FAILED (a decline);
 *   - canceled -> logged only: SkipCash auto-cancels transactions the customer
 *     opened and abandoned (within an hour), which is not a decline.
 *
 * Deliberately narrow, so it can never disturb billing state:
 *   - in-flight statuses (new, pending, "started") say nothing and are ignored;
 *   - only a row that was never activated (subscription_status PENDING) is
 *     touched, so a late failure can't undo a payment that already succeeded
 *     and a renewal's webhook can't mark an ACTIVE subscription failed
 *     (renewal failures are the cron's job, see recordChargeFailure);
 *   - it never moves a row to PAID, and a later PAID webhook for the original
 *     payment (the customer retrying their card) still goes through
 *     recordPaidPayment, which does not look at payment_status.
 * Idempotent: a redelivered event is stored once.
 */
export async function recordUnpaidPayment(
  payment: SkipCashPayment,
): Promise<{ handled: boolean; reason: string; orgId?: string }> {
  if (!isTerminalFailure(payment.statusId)) {
    return {
      handled: false,
      reason: `status ${statusLabel(payment.statusId)} is not a terminal failure`,
    };
  }
  const subscriptionId = subscriptionIdFromTransactionId(payment.transactionId);
  if (!subscriptionId) {
    return { handled: false, reason: "transactionId is not ours" };
  }

  const db = getDb();
  const attempt = and(
    eq(organizationSubscriptions.subscriptionId, subscriptionId),
    eq(organizationSubscriptions.subscriptionStatus, "PENDING"),
    inArray(organizationSubscriptions.paymentStatus, ["PENDING", "FAILED"]),
  );
  const [row] = await db
    .select({
      id: organizationSubscriptions.id,
      orgId: organizationSubscriptions.orgId,
      paymentStatus: organizationSubscriptions.paymentStatus,
      requestPayload: organizationSubscriptions.requestPayload,
    })
    .from(organizationSubscriptions)
    .where(attempt)
    .limit(1);
  if (!row) {
    return { handled: false, reason: "no pending attempt for transactionId" };
  }

  const event = {
    id: payment.id,
    statusId: payment.statusId,
    status: payment.status ?? statusLabel(payment.statusId).toLowerCase(),
    amount: payment.amount,
    currency: payment.currency,
    transactionId: payment.transactionId,
    visaId: payment.visaId,
    cardType: payment.cardType,
    cardNumber: payment.cardNumber,
    created: payment.created,
    finishedDate: payment.finishedDate,
    receivedAt: new Date().toISOString(),
  };
  const payload = (row.requestPayload ?? {}) as Record<string, unknown>;
  const prior = Array.isArray(payload.gatewayEvents)
    ? (payload.gatewayEvents as Array<{ id?: string; statusId?: number }>)
    : [];
  // SkipCash redelivers on any non-200, so the same event can arrive twice.
  const events = [
    ...prior.filter(
      (e) => !(e.id === event.id && e.statusId === event.statusId),
    ),
    event,
  ].slice(-MAX_GATEWAY_EVENTS);

  const isDecline =
    payment.statusId === SKIPCASH_STATUS.FAILED ||
    payment.statusId === SKIPCASH_STATUS.REJECTED;
  await db
    .update(organizationSubscriptions)
    .set({
      // A cancellation never overrides a decline already recorded.
      paymentStatus: isDecline ? "FAILED" : row.paymentStatus,
      // charged_amount stays empty on purpose: nothing was charged.
      webhookPayload: payment as unknown as Record<string, unknown>,
      requestPayload: { ...payload, gatewayEvents: events },
      updatedAt: new Date(),
    })
    .where(and(eq(organizationSubscriptions.id, row.id), attempt));
  return {
    handled: true,
    reason: `recorded ${statusLabel(payment.statusId).toLowerCase()} payment`,
    orgId: row.orgId,
  };
}

/**
 * Apply a confirmed PAID SkipCash payment to our state. Called by the webhook
 * (and by any reconciliation path that polls getPayment). Idempotent: the
 * invoice's unique skipcash_payment_id gates every side effect, so redelivery
 * or a webhook racing the cron is harmless.
 */
export async function recordPaidPayment(
  payment: SkipCashPayment,
): Promise<{ handled: boolean; reason: string; orgId?: string }> {
  if (!isPaid(payment.statusId)) {
    return { handled: false, reason: `status ${payment.statusId} is not Paid` };
  }
  const subscriptionId = subscriptionIdFromTransactionId(payment.transactionId);
  if (!subscriptionId) {
    return { handled: false, reason: "transactionId is not ours" };
  }

  const db = getDb();
  const [row] = await db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.subscriptionId, subscriptionId))
    .limit(1);
  if (!row) {
    return { handled: false, reason: "no subscription row for transactionId" };
  }

  // The org was deleted between starting this payment and the webhook landing.
  // Take no action at all: activating the row would resurrect entitlements and
  // saving the token would hand the cron a card to charge next month. The
  // payment itself is SkipCash's to refund — nothing here can undo it.
  if (await isOrgDeleted(row.orgId, db)) {
    return { handled: false, reason: "organization is deleted" };
  }

  // Save/refresh the card-on-file whenever a token rides along.
  if (payment.tokenId) {
    await db
      .update(organizations)
      .set({
        skipcashTokenId: payment.tokenId,
        cardBrand: payment.cardType ?? null,
        cardLast4: last4(payment.cardNumber),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, row.orgId));
  }

  const requestPayload = (row.requestPayload ?? {}) as {
    description?: string;
    coupon?: { id?: string; code?: string; label?: string; discount?: string };
    pendingUpgrade?: { plan?: string; amount?: string; transactionId?: string };
    pendingArrears?: { transactionId?: string; amount?: string; planId?: string };
  };

  // Hosted upgrade payment completing on an already-ACTIVE plan row.
  const pendingUpgrade = requestPayload.pendingUpgrade;
  if (
    row.subscriptionStatus === "ACTIVE" &&
    pendingUpgrade?.transactionId &&
    pendingUpgrade.transactionId === payment.transactionId &&
    pendingUpgrade.plan
  ) {
    const upgradePlan = pendingUpgrade.plan;
    // Catalog read outside the transaction — it keeps the write unit short.
    const newPrice = await planPriceFor(
      upgradePlan,
      (row.billingInterval as CheckoutInterval) ?? "monthly",
    );
    // Invoice (the idempotency gate), plan switch, and pendingUpgrade clear
    // commit as one unit — "duplicate" can never again be true while the
    // switch itself is missing.
    // Receipt captured inside the tx, emailed AFTER commit (never inside it).
    let receiptInvoice: Invoice | null = null;
    const outcome = await db.transaction(async (tx) => {
      const { invoice, created } = await createInvoiceForPayment(
        {
          orgId: row.orgId,
          currency: BILLING_CURRENCY,
          conversionRate: USD_TO_QAR_RATE,
          chargedAmount: payment.amount,
          chargedCurrency: payment.currency ?? "QAR",
          kind: "plan",
          planId: upgradePlan,
          description: `Upgrade to ${upgradePlan} — prorated`,
          // pendingUpgrade.amount is USD; payment.amount is the QAR charge.
          amount: pendingUpgrade.amount ?? qarToUsd(payment.amount),
          subscriptionId,
          skipcashPaymentId: payment.id,
          transactionId: payment.transactionId,
          cardBrand: payment.cardType ?? null,
          cardLast4: last4(payment.cardNumber),
        },
        tx,
      );
      if (!created)
        return {
          handled: true,
          reason: "duplicate (invoice exists)",
          orgId: row.orgId,
        };
      await applyPlanSwitch(
        row,
        upgradePlan,
        newPrice ?? Number(row.amount),
        payment,
        tx,
      );
      await tx
        .update(organizationSubscriptions)
        .set({
          requestPayload: { ...requestPayload, pendingUpgrade: null },
          updatedAt: new Date(),
        })
        .where(eq(organizationSubscriptions.id, row.id));
      // Assigned only past the `created` guard above, so a redelivered
      // webhook lands on "duplicate" and never re-sends the receipt.
      receiptInvoice = invoice;
      return {
        handled: true,
        reason: "upgrade applied",
        orgId: row.orgId,
      };
    });
    if (receiptInvoice) await sendReceiptEmail(row.orgId, receiptInvoice);
    return outcome;
  }

  // Card-update payment settling a mid-dunning renewal (see startCardUpdate):
  // this payment IS the outstanding renewal, so complete it exactly like the
  // cron would have — advance the period from the old anchor, apply any
  // scheduled downgrade, reset dunning — with the new card token already
  // saved above.
  const pendingArrears = requestPayload.pendingArrears;
  if (
    row.subscriptionStatus === "ACTIVE" &&
    pendingArrears?.transactionId &&
    pendingArrears.transactionId === payment.transactionId
  ) {
    const interval = (row.billingInterval as CheckoutInterval) ?? "monthly";
    const anchor = row.nextChargeAt ? fromIsoDate(row.nextChargeAt) : new Date();
    const newEnd =
      interval === "yearly"
        ? addMonthsUtc(anchor, YEARLY_SERVICE_MONTHS)
        : addMonthsUtc(anchor, 1);
    const period = {
      startsAt: isoDate(anchor),
      endsAt: isoDate(newEnd),
      nextChargeAt: isoDate(newEnd),
    };
    const effectivePlan =
      pendingArrears.planId || null;
    const amountUsd = pendingArrears.amount ?? qarToUsd(payment.amount);

    // Receipt captured inside the tx, emailed AFTER commit (never inside it).
    let receiptInvoice: Invoice | null = null;
    const outcome = await db.transaction(async (tx) => {
      const { invoice, created } = await createInvoiceForPayment(
        {
          orgId: row.orgId,
          currency: BILLING_CURRENCY,
          conversionRate: USD_TO_QAR_RATE,
          chargedAmount: payment.amount,
          chargedCurrency: payment.currency ?? "QAR",
          kind: "plan",
          planId: effectivePlan ?? row.planId,
          description: `${KIND_LABELS.plan}: ${effectivePlan ?? row.planId} (${interval} renewal — card update)`,
          amount: amountUsd,
          subscriptionId,
          skipcashPaymentId: payment.id,
          transactionId: payment.transactionId,
          periodStart: period.startsAt,
          periodEnd: period.endsAt,
          cardBrand: payment.cardType ?? null,
          cardLast4: last4(payment.cardNumber),
        },
        tx,
      );
      if (!created)
        return {
          handled: true,
          reason: "duplicate (invoice exists)",
          orgId: row.orgId,
        };

      await tx
        .update(organizationSubscriptions)
        .set({
          ...period,
          ...(effectivePlan ? { planId: effectivePlan, pendingPlanId: null } : {}),
          paymentStatus: "PAID",
          failedAttempts: 0,
          amount: amountUsd,
          conversionRate: String(USD_TO_QAR_RATE),
          chargedAmount: payment.amount,
          chargedCurrency: payment.currency ?? "QAR",
          webhookPayload: payment as unknown as Record<string, unknown>,
          requestPayload: { ...requestPayload, pendingArrears: null },
          updatedAt: new Date(),
        })
        .where(eq(organizationSubscriptions.id, row.id));

      if (effectivePlan) {
        await tx
          .update(organizations)
          .set({ orgPlanId: effectivePlan, updatedAt: new Date() })
          .where(eq(organizations.id, row.orgId));
      }
      // Plan-renewal side effect: purchased credits don't carry across cycles.
      await tx
        .update(organizations)
        .set({ purchasedCredits: 0, updatedAt: new Date() })
        .where(eq(organizations.id, row.orgId));

      // Past the `created` guard, so webhook redelivery can't email twice.
      receiptInvoice = invoice;
      return {
        handled: true,
        reason: "arrears renewal applied (card update)",
        orgId: row.orgId,
      };
    });
    if (receiptInvoice) await sendReceiptEmail(row.orgId, receiptInvoice);
    return outcome;
  }

  // First payment for a PENDING checkout → activate.
  if (row.subscriptionStatus === "PENDING") {
    const kindLabel =
      requestPayload.description ?? KIND_LABELS[row.kind] ?? row.kind;
    // Coupon applied at checkout: row.amount is the DISCOUNTED charge, so the
    // invoice re-derives the pre-discount subtotal for the receipt.
    const couponDiscount = Number(row.couponDiscount ?? 0);
    const hasCoupon = !!row.couponId && couponDiscount > 0;
    // Invoice (the idempotency gate), ACTIVE flip, and entitlements commit as
    // one unit. Split writes here were the worst integrity hole: a crash after
    // the invoice insert left a paid-but-never-provisioned org that webhook
    // redelivery could not repair (the duplicate check short-circuits before
    // the entitlement code).
    // Receipt captured inside the tx, emailed AFTER commit (never inside it).
    let receiptInvoice: Invoice | null = null;
    const outcome = await db.transaction(async (tx) => {
      const { invoice, created } = await createInvoiceForPayment(
        {
          orgId: row.orgId,
          currency: BILLING_CURRENCY,
          conversionRate: USD_TO_QAR_RATE,
          chargedAmount: payment.amount,
          chargedCurrency: payment.currency ?? "QAR",
          kind: row.kind,
          planId: row.planId,
          description: kindLabel,
          // The row's amount is the USD charge; payment.amount is its QAR charge.
          amount: hasCoupon
            ? toMoney(Number(row.amount) + couponDiscount)
            : row.amount,
          discount: hasCoupon ? toMoney(couponDiscount) : undefined,
          couponCode: hasCoupon ? row.couponCode : null,
          couponDiscountLabel: hasCoupon
            ? (requestPayload.coupon?.label ?? null)
            : null,
          subscriptionId,
          skipcashPaymentId: payment.id,
          transactionId: payment.transactionId,
          periodStart: row.startsAt,
          periodEnd: row.endsAt,
          cardBrand: payment.cardType ?? null,
          cardLast4: last4(payment.cardNumber),
        },
        tx,
      );
      if (!created)
        return {
          handled: true,
          reason: "duplicate (invoice exists)",
          orgId: row.orgId,
        };

      // Redemption ledger + coupons.redemption_count, gated by the invoice
      // insert above so webhook redelivery never double-counts.
      if (hasCoupon && row.couponId) {
        await recordCouponRedemption(tx, {
          couponId: row.couponId,
          orgId: row.orgId,
          customerEmail: invoice.billTo?.email ?? null,
          amountDiscounted: toMoney(couponDiscount),
          revenueGenerated: invoice.total,
        });
      }

      await tx
        .update(organizationSubscriptions)
        .set({
          subscriptionStatus: "ACTIVE",
          paymentStatus: "PAID",
          webhookPayload: payment as unknown as Record<string, unknown>,
          chargedAmount: payment.amount,
          chargedCurrency: payment.currency ?? "QAR",
          failedAttempts: 0,
          updatedAt: new Date(),
        })
        .where(eq(organizationSubscriptions.id, row.id));

      await applyActivationEntitlements(row, tx);
      receiptInvoice = invoice;
      return {
        handled: true,
        reason: "activated",
        orgId: row.orgId,
      };
    });
    if (receiptInvoice) await sendReceiptEmail(row.orgId, receiptInvoice);
    return outcome;
  }

  // Anything else (e.g. webhook for a cron MIT charge the cron already
  // processed): the invoice gate decides whether there's anything left to do.
  const { created } = await createInvoiceForPayment({
    orgId: row.orgId,
    currency: BILLING_CURRENCY,
    conversionRate: USD_TO_QAR_RATE,
    chargedAmount: payment.amount,
    chargedCurrency: payment.currency ?? "QAR",
    kind: row.kind,
    planId: row.planId,
    description: KIND_LABELS[row.kind] ?? row.kind,
    amount: row.amount,
    subscriptionId,
    skipcashPaymentId: payment.id,
    transactionId: payment.transactionId,
    cardBrand: payment.cardType ?? null,
    cardLast4: last4(payment.cardNumber),
  });
  return {
    handled: true,
    reason: created
      ? "invoice recorded (no state change)"
      : "duplicate (invoice exists)",
    orgId: row.orgId,
  };
}

/** First-activation entitlements per kind (mirrors the old Stripe webhook). */
async function applyActivationEntitlements(
  row: OrganizationSubscription,
  db: DbExecutor = getDb(),
): Promise<void> {
  const orgId = row.orgId;

  switch (row.kind) {
    case "plan": {
      if (row.planId) {
        await db
          .update(organizations)
          .set({
            orgPlanId: row.planId,
            stripeSubscriptionId: row.subscriptionId,
            updatedAt: new Date(),
          })
          .where(eq(organizations.id, orgId));
        // An offered (custom) plan is now bought — spend the offer with it.
        await redeemPlanOffer(db, {
          orgId,
          planId: row.planId,
          subscriptionId: row.subscriptionId,
        });
      }
      return;
    }
    case "credit_booster": {
      const tier = row.tier?.trim();
      const credits =
        tier && isCreditPack(tier) ? await creditsForPack(tier) : 0;
      await db
        .update(organizations)
        .set({
          boosterTier: tier ?? null,
          stripeBoosterSubscriptionId: row.subscriptionId,
          ...(credits > 0
            ? {
              purchasedCredits: sql`${organizations.purchasedCredits} + ${credits}`,
            }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
      return;
    }
    case "extra_business": {
      if (!row.subscriptionId) return;
      const inserted = await db
        .insert(extraBusinessSubscriptions)
        .values({ subscriptionId: row.subscriptionId, orgId })
        .onConflictDoNothing({
          target: extraBusinessSubscriptions.subscriptionId,
        })
        .returning({
          subscriptionId: extraBusinessSubscriptions.subscriptionId,
        });
      if (inserted.length === 0) return;
      const quantity = subscriptionQuantity(row);
      await db
        .update(organizations)
        .set({
          extraBusinesses: sql`${organizations.extraBusinesses} + ${quantity}`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
      return;
    }
    case "whitelabel": {
      await db
        .update(organizations)
        .set({
          stripeWhitelabelSubscriptionId: row.subscriptionId,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
      return;
    }
    case "onboarding": {
      await db
        .update(organizations)
        .set({ onboardingPurchased: true, updatedAt: new Date() })
        .where(eq(organizations.id, orgId));
      return;
    }
    case "card_update":
      // The card token itself is saved by recordPaidPayment for every paid
      // payment that carries one — nothing else to grant.
      return;
  }
}

/**
 * Remove a subscription's entitlements when it expires/cancels (mirrors the
 * old Stripe webhook's inactive handling, including the id-match guards so a
 * stale row never clobbers a newer subscription's state).
 */
async function removeEntitlements(
  row: OrganizationSubscription,
  db: DbExecutor = getDb(),
): Promise<void> {
  const orgId = row.orgId;

  switch (row.kind) {
    case "plan": {
      await db
        .update(organizations)
        .set({
          orgPlanId: "free",
          stripeSubscriptionId: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizations.id, orgId),
            eq(organizations.stripeSubscriptionId, row.subscriptionId ?? ""),
          ),
        );
      return;
    }
    case "credit_booster": {
      await db
        .update(organizations)
        .set({
          boosterTier: null,
          stripeBoosterSubscriptionId: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizations.id, orgId),
            eq(
              organizations.stripeBoosterSubscriptionId,
              row.subscriptionId ?? "",
            ),
          ),
        );
      return;
    }
    case "extra_business": {
      if (!row.subscriptionId) return;
      const removed = await db
        .delete(extraBusinessSubscriptions)
        .where(
          eq(extraBusinessSubscriptions.subscriptionId, row.subscriptionId),
        )
        .returning({
          subscriptionId: extraBusinessSubscriptions.subscriptionId,
        });
      if (removed.length === 0) return;
      const quantity = subscriptionQuantity(row);
      await db
        .update(organizations)
        .set({
          extraBusinesses: sql`GREATEST(${organizations.extraBusinesses} - ${quantity}, 0)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
      return;
    }
    case "whitelabel": {
      await db
        .update(organizations)
        .set({ stripeWhitelabelSubscriptionId: null, updatedAt: new Date() })
        .where(
          and(
            eq(organizations.id, orgId),
            eq(
              organizations.stripeWhitelabelSubscriptionId,
              row.subscriptionId ?? "",
            ),
          ),
        );
      return;
    }
    case "onboarding":
    case "card_update":
      return; // One-time — nothing to revoke.
  }
}

/**
 * Refusal message for a deleted organization — the billing kill switch.
 *
 * A soft-deleted org (organizations.is_deleted, set when its owner deletes
 * their account) must never be charged again and must never be able to start
 * a new charge. Everything here that can move money checks `isOrgDeleted`
 * first: the three checkout entry points, the webhook that activates a paid
 * subscription, and the daily renewal cron. That check fails closed — an org
 * id resolving to no row reads as deleted, because a lookup miss quietly
 * authorising a charge is the one outcome no database update can undo.
 */
export const DELETED_ORG_BILLING_ERROR =
  "This account has been deleted. Billing is disabled.";

/**
 * Tear down every billing arrangement an organization has: cancel its
 * subscriptions and destroy the card-on-file.
 *
 * Called from the account-deletion flow (lib/org/deletion.ts). Both halves
 * matter and for different reasons:
 *
 *  - Cancelling the rows stops the daily cron from selecting them (it only
 *    picks ACTIVE ones) and strips their entitlements, exactly as an
 *    immediate user-initiated cancellation would. PENDING rows go too, so a
 *    hosted payment completed after the account is gone cannot activate one.
 *  - Clearing `skipcash_token_id` removes the MIT token itself, which is what
 *    every recurring charge is made against. Without it no code path in this
 *    module — present or future, cron or otherwise — is capable of charging
 *    this org, regardless of what any row says.
 *
 * Best-effort per row: one row that fails to cancel must not leave the rest
 * (or the token) untouched, so failures are collected and returned rather
 * than thrown.
 */
export async function disableBillingForOrg(orgId: string): Promise<{
  cancelled: number;
  errors: string[];
}> {
  const db = getDb();
  const errors: string[] = [];

  const rows = await db
    .select()
    .from(organizationSubscriptions)
    .where(
      and(
        eq(organizationSubscriptions.orgId, orgId),
        inArray(organizationSubscriptions.subscriptionStatus, [
          "ACTIVE",
          "PENDING",
        ]),
      ),
    );

  let cancelled = 0;
  for (const row of rows) {
    try {
      await expireSubscription(row);
      cancelled += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      errors.push(`${row.subscriptionId ?? row.id}: ${message}`);
    }
  }

  // The card-on-file goes even when a cancellation above failed — it is the
  // capability, and revoking it is what actually makes a charge impossible.
  try {
    await db
      .update(organizations)
      .set({
        skipcashTokenId: null,
        cardBrand: null,
        cardLast4: null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    errors.push(`card-on-file: ${message}`);
  }

  return { cancelled, errors };
}

export type CancelMode = "immediate" | "at_period_end";

/**
 * Cancel a subscription. No provider call — SkipCash has nothing to cancel;
 * we simply stop scheduling charges.
 *
 * Without `rowId` this acts on the org's NEWEST active row of that kind, which
 * is unambiguous for the kinds an org can only hold one of (plan, booster,
 * whitelabel). `extra_business` is the exception — checkout lets an org buy
 * several batches, each its own row with its own quantity and renewal date —
 * so callers cancelling one of those pass the specific row id (see
 * {@link listActiveExtraBusinessSubscriptions}).
 */
export async function cancelSubscription(params: {
  orgId: string;
  kind: SubscriptionKind;
  mode: CancelMode;
  /** Cancel this specific row instead of the newest one. Org-scoped. */
  rowId?: string;
}): Promise<
  { ok: true; accessUntil: string | null } | { ok: false; error: string }
> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(organizationSubscriptions)
    .where(
      and(
        eq(organizationSubscriptions.orgId, params.orgId),
        eq(organizationSubscriptions.kind, params.kind),
        eq(organizationSubscriptions.subscriptionStatus, "ACTIVE"),
        ...(params.rowId
          ? [eq(organizationSubscriptions.id, params.rowId)]
          : []),
      ),
    )
    .orderBy(sql`${organizationSubscriptions.createdAt} desc`)
    .limit(1);

  if (!row) {
    return { ok: false, error: "No active subscription found." };
  }

  if (params.mode === "at_period_end") {
    await db
      .update(organizationSubscriptions)
      .set({ cancelAtPeriodEnd: true, updatedAt: new Date() })
      .where(eq(organizationSubscriptions.id, row.id));
    await notifyCancellation(row, "at_period_end");
    return { ok: true, accessUntil: row.endsAt };
  }

  await expireSubscription(row);
  await notifyCancellation(row, "immediate");
  return { ok: true, accessUntil: null };
}

/** One purchased additional-business batch, as the Billing page shows it. */
export type ExtraBusinessSubscriptionSummary = {
  /** `organization_subscriptions.id` — what the cancel endpoint takes. */
  id: string;
  /** How many businesses this one purchase granted. */
  quantity: number;
  /** Paid period end (YYYY-MM-DD) — when a scheduled cancellation takes effect. */
  endsAt: string;
  /** Next renewal date (YYYY-MM-DD), or null once cancellation is scheduled. */
  nextChargeAt: string | null;
  /** True when this batch is already scheduled to cancel at period end. */
  cancelAtPeriodEnd: boolean;
  /** Recurring amount for the whole batch, in `currency`. */
  amount: string;
  currency: string;
};

/**
 * The org's active additional-business purchases, oldest first. Each row is a
 * separate batch (checkout deliberately allows repeat purchases), so the
 * Billing page lists them individually rather than showing one aggregate the
 * user could not act on.
 */
export async function listActiveExtraBusinessSubscriptions(
  orgId: string,
): Promise<ExtraBusinessSubscriptionSummary[]> {
  const rows = await getDb()
    .select()
    .from(organizationSubscriptions)
    .where(
      and(
        eq(organizationSubscriptions.orgId, orgId),
        eq(organizationSubscriptions.kind, "extra_business"),
        eq(organizationSubscriptions.subscriptionStatus, "ACTIVE"),
      ),
    )
    .orderBy(sql`${organizationSubscriptions.createdAt} asc`);

  return rows.map((row) => ({
    id: row.id,
    quantity: subscriptionQuantity(row),
    endsAt: row.endsAt,
    nextChargeAt: row.nextChargeAt,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    amount: row.amount,
    currency: row.currency,
  }));
}

/** "Growth plan", "AI credit booster" … — names the thing in owner emails. */
async function cancelledLabel(row: OrganizationSubscription): Promise<string> {
  switch (row.kind) {
    case "plan": {
      if (!row.planId) return "subscription";
      const [plan] = await getDb()
        .select({ name: pricingPlans.name })
        .from(pricingPlans)
        .where(eq(pricingPlans.id, row.planId))
        .limit(1);
      return plan?.name ? `${plan.name} plan` : "subscription";
    }
    case "credit_booster":
      return "AI credit booster";
    case "whitelabel":
      return "whitelabel add-on";
    case "extra_business":
      return "additional business add-on";
    default:
      return "subscription";
  }
}

/** "2026-09-30" → "September 30, 2026". A DATE column, so read it as UTC. */
function emailDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Confirms a USER-INITIATED cancellation to the org owner.
 *
 * Deliberately hung off cancelSubscription rather than expireSubscription,
 * which has two other callers that must not send this: the dunning downgrade
 * (handleChargeFailure already sends its own "subscription has been
 * cancelled" mail — this would duplicate it) and account deletion via
 * disableBillingForOrg (the owner is gone; mailing them is noise).
 *
 * Best-effort, like every other mail in this module: the cancellation is
 * already persisted by the time we get here and must not be undone by a mail
 * failure.
 */
async function notifyCancellation(
  row: OrganizationSubscription,
  mode: CancelMode,
): Promise<void> {
  try {
    const label = await cancelledLabel(row);
    const isPlan = row.kind === "plan";
    const restore = isPlan
      ? "You can resubscribe anytime from Settings → Billing."
      : "You can repurchase it anytime from Settings → Billing.";

    if (mode === "at_period_end") {
      const until = emailDate(row.endsAt);
      await notifyOwner(
        row.orgId,
        "Your cancellation is scheduled",
        `Your ${label} is scheduled to cancel${
          until ? ` on ${until}` : " at the end of the current billing period"
        }.\n\n` +
          `You keep it and everything it includes until then, and you won't be charged again.\n\n` +
          `${
            isPlan
              ? "After that your account reverts to the Free plan. No data is deleted — your contacts and conversation history stay put.\n\n"
              : ""
          }` +
          `Changed your mind? ${restore}\n\n` +
          `— The ReplyCleverly Team`,
      );
      return;
    }

    await notifyOwner(
      row.orgId,
      "Your subscription has been cancelled",
      `Your ${label} has been cancelled and is no longer active.\n\n` +
        `${
          isPlan
            ? "Your account is now on the Free plan. No data is deleted — your contacts and conversation history stay put.\n\n"
            : ""
        }` +
        `${restore}\n\n` +
        `— The ReplyCleverly Team`,
    );
  } catch {
    // Email is best-effort; the cancellation is already persisted.
  }
}

/**
 * Mark a row CANCELLED and strip its entitlements — atomically. A crash
 * between the two used to leave a CANCELLED row whose entitlements nothing
 * would ever revoke (the cron never selects CANCELLED rows again).
 */
async function expireSubscription(
  row: OrganizationSubscription,
  opts: {
    db?: DbExecutor;
    /** Cron trace stamp for this row (see runMarkerUpdate); omitted off-cron. */
    marker?: { requestPayload?: Record<string, unknown> };
  } = {},
): Promise<void> {
  const run = async (tx: DbExecutor) => {
    await tx
      .update(organizationSubscriptions)
      .set({
        ...opts.marker,
        subscriptionStatus: "CANCELLED",
        cancelledAt: new Date(),
        nextChargeAt: null,
        cancelAtPeriodEnd: false,
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.id, row.id));
    await removeEntitlements(row, tx);
  };
  if (opts.db) {
    await run(opts.db);
    return;
  }
  await getDb().transaction(run);
}

/**
 * Correlation trail stamped onto every subscription row a cron run touches,
 * under `request_payload.lastBillingRun`. The requestId is the one
 * /api/cron/billing logs against (which is the billing worker's run id +
 * batch number when the worker drives it), so any row's last billing attempt
 * can be joined straight back to that invocation's logs. Only ever the LAST
 * attempt — the invoices table remains the durable per-charge ledger.
 */
export type BillingRunMarker = {
  requestId: string;
  /** When the attempt ran (ISO 8601). */
  at: string;
  outcome: "charged" | "failed" | "expired";
  /** Why it didn't charge (failure/expiry only). */
  reason?: string;
  /** SkipCash payment id, on a successful charge. */
  paymentId?: string;
};

/**
 * Spreadable `.set({...})` fragment that merges the run marker into the row's
 * existing request_payload (which also carries description/coupon/pending*
 * markers — never clobber it). Empty when the caller passed no requestId, so
 * non-cron paths write nothing.
 */
function runMarkerUpdate(
  row: OrganizationSubscription,
  requestId: string | undefined,
  marker: Omit<BillingRunMarker, "requestId" | "at">,
): { requestPayload?: Record<string, unknown> } {
  if (!requestId) return {};
  return {
    requestPayload: {
      ...((row.requestPayload as Record<string, unknown> | null) ?? {}),
      lastBillingRun: {
        requestId,
        at: new Date().toISOString(),
        ...marker,
      } satisfies BillingRunMarker,
    },
  };
}

/** Trace line tagged with the run's request id (no-op tag when unset). */
function billingTrace(
  requestId: string | undefined,
  message: string,
  extra?: Record<string, unknown>,
): void {
  const line = `[billing ${requestId ?? "-"}] ${message}`;
  if (extra) console.log(line, extra);
  else console.log(line);
}

export type BillingRunSummary = {
  due: number;
  charged: number;
  failed: number;
  expired: number;
  errors: string[];
  /**
   * Batch pagination: when a `limit` was given and the batch came back full,
   * the last processed row id — pass it back as `cursor` to continue. Null
   * when this run drained everything due.
   */
  nextCursor: string | null;
  /** True when no more due rows remain past this batch. */
  done: boolean;
  /** Trace id this batch logged and stamped onto the rows it touched. */
  requestId: string | null;
};

/**
 * The recurring billing engine: charge every ACTIVE subscription whose
 * next_charge_at has arrived. Designed to be run daily (idempotent per day:
 * a successful charge moves next_charge_at forward; a failure leaves it in
 * the past so the next daily run retries).
 *
 * Per due row:
 *  - cancel_at_period_end → expire, remove entitlements (no charge).
 *  - pending_plan_id (downgrade) → switch the plan BEFORE charging, so the
 *    renewal bills the new (cheaper) price.
 *  - Charge the current catalog price via MIT. Success → advance the period
 *    (monthly: +1 month; yearly: +14 months), issue the invoice, apply
 *    renewal effects (plan: reset purchased credits, matching the old Stripe
 *    behavior; booster: grant the tier's credits). Failure → dun: increment
 *    failed_attempts, email the owner on the first failure, and after
 *    the org's grace attempts (getGraceAttemptsForOrg) expire the subscription (plan → Free).
 */
export async function runDueBilling(
  now: Date = new Date(),
  opts: {
    /** Max rows to process this call; omit for an unbounded run. */
    limit?: number;
    /** Resume after this row id (from a prior batch's `nextCursor`). */
    cursor?: string;
    /**
     * Trace id for this run (see BillingRunMarker). Logged on every line and
     * persisted onto each row touched; omit to skip both.
     */
    requestId?: string;
  } = {},
): Promise<BillingRunSummary> {
  const db = getDb();
  const requestId = opts.requestId;
  const today = isoDate(now);
  const summary: BillingRunSummary = {
    due: 0,
    charged: 0,
    failed: 0,
    expired: 0,
    errors: [],
    nextCursor: null,
    done: true,
    requestId: requestId ?? null,
  };

  // Batched runs paginate by row id (uuidv7 → monotonic), NOT by re-querying
  // the due predicate: failed charges stay due (next_charge_at is unchanged),
  // so a re-query loop would retry them within the same run and break the
  // one-dunning-attempt-per-day policy. The id cursor walks past them.
  const conditions = [
    eq(organizationSubscriptions.subscriptionStatus, "ACTIVE"),
    lte(organizationSubscriptions.nextChargeAt, today),
  ];
  if (opts.cursor) {
    conditions.push(gt(organizationSubscriptions.id, opts.cursor));
  }
  const baseQuery = db
    .select()
    .from(organizationSubscriptions)
    .where(and(...conditions))
    .orderBy(asc(organizationSubscriptions.id));
  const due =
    opts.limit && opts.limit > 0 ? await baseQuery.limit(opts.limit) : await baseQuery;

  summary.due = due.length;
  // A full batch means there may be more; a short batch drained the queue.
  if (opts.limit && opts.limit > 0 && due.length === opts.limit) {
    summary.nextCursor = due[due.length - 1]!.id;
    summary.done = false;
  }

  billingTrace(requestId, `selected ${due.length} due row(s)`, {
    today,
    limit: opts.limit ?? "unbounded",
    cursor: opts.cursor ?? null,
  });

  // Deleted orgs are cancelled at deletion time (disableBillingForOrg), so a
  // due row belonging to one means that teardown was interrupted or the row
  // was written afterwards. Resolve it the same way — expire it here — rather
  // than charging a card whose owner deleted their account. One lookup for
  // the whole batch; the set is empty on essentially every run.
  const deletedOrgIds = new Set<string>();
  const orgIds = [...new Set(due.map((row) => row.orgId))];
  if (orgIds.length > 0) {
    const deletedRows = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        and(
          inArray(organizations.id, orgIds),
          eq(organizations.isDeleted, true),
        ),
      );
    for (const row of deletedRows) deletedOrgIds.add(row.id);
  }

  for (const row of due) {
    const ref = row.subscriptionId ?? row.id;
    try {
      if (deletedOrgIds.has(row.orgId)) {
        billingTrace(requestId, `${ref}: org deleted → expiring`, {
          orgId: row.orgId,
          kind: row.kind,
        });
        await expireSubscription(row, {
          marker: runMarkerUpdate(row, requestId, {
            outcome: "expired",
            reason: "org_deleted",
          }),
        });
        summary.expired += 1;
        continue;
      }
      if (row.cancelAtPeriodEnd) {
        billingTrace(requestId, `${ref}: cancel_at_period_end → expiring`, {
          orgId: row.orgId,
          kind: row.kind,
        });
        await expireSubscription(row, {
          marker: runMarkerUpdate(row, requestId, {
            outcome: "expired",
            reason: "cancel_at_period_end",
          }),
        });
        summary.expired += 1;
        continue;
      }
      billingTrace(requestId, `${ref}: renewing`, {
        orgId: row.orgId,
        kind: row.kind,
        planId: row.planId,
        nextChargeAt: row.nextChargeAt,
        failedAttempts: row.failedAttempts,
      });
      await renewSubscription(row, now, summary, requestId);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "unknown error";
      console.error(`[billing ${requestId ?? "-"}] ${ref}: run error`, error);
      summary.errors.push(`${ref}: ${message}`);
    }
  }

  return summary;
}

async function renewSubscription(
  row: OrganizationSubscription,
  now: Date,
  summary: BillingRunSummary,
  requestId?: string,
): Promise<void> {
  const db = getDb();
  const interval = (row.billingInterval as CheckoutInterval) ?? "monthly";

  // Apply a scheduled downgrade before charging, so this renewal bills the
  // new plan's price. Applies even if the charge then fails — the customer
  // asked for the cheaper plan either way.
  let planId = row.planId;
  if (row.kind === "plan" && row.pendingPlanId) {
    planId = row.pendingPlanId;
    const downgradePlanId = planId;
    // Ledger row and org pointer move together.
    await db.transaction(async (tx) => {
      await tx
        .update(organizationSubscriptions)
        .set({ planId: downgradePlanId, pendingPlanId: null, updatedAt: new Date() })
        .where(eq(organizationSubscriptions.id, row.id));
      await tx
        .update(organizations)
        .set({ orgPlanId: downgradePlanId, updatedAt: new Date() })
        .where(eq(organizations.id, row.orgId));
      // A scheduled move onto an offered plan lands here, not at checkout.
      await redeemPlanOffer(tx, {
        orgId: row.orgId,
        planId: downgradePlanId,
        subscriptionId: row.subscriptionId,
      });
    });
  }

  // Current catalog price (re-priced plans/add-ons take effect at renewal).
  let amount: string | null = null;
  let description = KIND_LABELS[row.kind] ?? row.kind;
  if (row.kind === "plan") {
    if (planId) {
      const price = await planPriceFor(planId, interval);
      if (price !== null) {
        amount = toMoney(price);
        description = `${KIND_LABELS.plan}: ${planId} (${interval} renewal)`;
      }
    }
  } else {
    const code: AddonCode | null =
      row.kind === "credit_booster" && row.tier && isCreditPack(row.tier)
        ? (`credits_${row.tier}` as AddonCode)
        : row.kind === "extra_business"
          ? "extra_business"
          : row.kind === "whitelabel"
            ? "whitelabel"
            : null;
    if (code) {
      const addon = await addonAmountFor(code);
      if (addon) {
        // extra_business batches renew at unit price × purchased quantity.
        const quantity = subscriptionQuantity(row);
        amount = toMoney(addon.amount * quantity);
        description =
          quantity > 1
            ? `${addon.label} × ${quantity} (renewal)`
            : `${addon.label} (renewal)`;
      }
    }
  }
  if (!amount) {
    // Catalog row missing/inactive — treat as a dunning failure so it retries
    // and eventually expires rather than silently renewing for free forever.
    await recordChargeFailure(row, "renewal price unavailable", summary, requestId);
    return;
  }

  const [org] = await db
    .select({ tokenId: organizations.skipcashTokenId })
    .from(organizations)
    .where(eq(organizations.id, row.orgId))
    .limit(1);
  const tokenId = org?.tokenId?.trim() || null;
  if (!tokenId) {
    await recordChargeFailure(row, "no saved card on file", summary, requestId);
    return;
  }

  const contact = await billingContactForOrg(row.orgId);
  if (!contact) {
    await recordChargeFailure(
      row,
      "no valid billing phone on file",
      summary,
      requestId,
    );
    return;
  }
  const transactionId = newTransactionId(row.subscriptionId ?? `scs_${row.id}`);
  billingTrace(requestId, `${row.subscriptionId ?? row.id}: charging`, {
    amount,
    currency: BILLING_CURRENCY,
    transactionId,
  });
  const charge = await chargeMit({
    // `amount` (USD) is what our row/invoice record; SkipCash charges QAR.
    amount: usdToQar(amount),
    firstName: contact.firstName,
    lastName: contact.lastName,
    phone: contact.phone,
    email: contact.email,
    transactionId,
    orgId: row.orgId,
    tokenId,
  });

  if (!charge.ok || !isPaid(charge.data.statusId)) {
    const reason = charge.ok
      ? `MIT charge not paid (statusId ${charge.data.statusId})`
      : charge.error;
    await db
      .update(organizationSubscriptions)
      .set({
        pgResponse: (charge.ok
          ? charge.data
          : { error: charge.error, raw: charge.raw ?? null }) as Record<
            string,
            unknown
          >,
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.id, row.id));
    await recordChargeFailure(row, reason, summary, requestId);
    return;
  }

  // Success → advance the service period from the old anchor.
  const anchor = row.nextChargeAt ? fromIsoDate(row.nextChargeAt) : now;
  const newEnd =
    interval === "yearly"
      ? addMonthsUtc(anchor, YEARLY_SERVICE_MONTHS)
      : addMonthsUtc(anchor, 1);
  const period = {
    startsAt: isoDate(anchor),
    endsAt: isoDate(newEnd),
    nextChargeAt: isoDate(newEnd),
  };

  // Booster credits are read up front so the transaction below is pure writes.
  const boosterCredits =
    row.kind === "credit_booster" && row.tier && isCreditPack(row.tier)
      ? await creditsForPack(row.tier)
      : 0;

  // Period advance, invoice (the idempotency gate vs the webhook race), and
  // renewal side effects commit as one unit. The charge above already
  // happened and can't roll back — if this transaction fails, the webhook
  // redelivery for the same payment re-runs it via recordPaidPayment.
  // Receipt captured inside the tx, emailed AFTER commit (never inside it).
  let renewalInvoice: Invoice | null = null;
  await db.transaction(async (tx) => {
    await tx
      .update(organizationSubscriptions)
      .set({
        ...runMarkerUpdate(row, requestId, {
          outcome: "charged",
          paymentId: charge.data.id,
        }),
        ...period,
        paymentStatus: "PAID",
        failedAttempts: 0,
        amount,
        conversionRate: String(USD_TO_QAR_RATE),
        chargedAmount: charge.data.amount,
        chargedCurrency: charge.data.currency ?? "QAR",
        pgResponse: charge.data as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(organizationSubscriptions.id, row.id));

    const { invoice, created } = await createInvoiceForPayment(
      {
        orgId: row.orgId,
        currency: BILLING_CURRENCY,
        conversionRate: USD_TO_QAR_RATE,
        chargedAmount: charge.data.amount,
        chargedCurrency: charge.data.currency ?? "QAR",
        kind: row.kind,
        planId: row.kind === "plan" ? planId : null,
        description,
        amount,
        subscriptionId: row.subscriptionId,
        skipcashPaymentId: charge.data.id,
        transactionId: charge.data.transactionId,
        periodStart: period.startsAt,
        periodEnd: period.endsAt,
        cardBrand: charge.data.cardType ?? null,
        cardLast4: last4(charge.data.cardNumber),
      },
      tx,
    );

    // Renewal side effects, gated on the invoice being new (webhook race).
    if (created) {
      if (row.kind === "plan") {
        // Purchased/booster credits don't carry over across plan cycles.
        await tx
          .update(organizations)
          .set({ purchasedCredits: 0, updatedAt: new Date() })
          .where(eq(organizations.id, row.orgId));
      } else if (row.kind === "credit_booster" && boosterCredits > 0) {
        await tx
          .update(organizations)
          .set({
            purchasedCredits: sql`${organizations.purchasedCredits} + ${boosterCredits}`,
            updatedAt: new Date(),
          })
          .where(eq(organizations.id, row.orgId));
      }
      renewalInvoice = invoice;
    }
  });
  if (renewalInvoice) await sendReceiptEmail(row.orgId, renewalInvoice);

  // Refresh the card-on-file if the MIT response rotated the token. Outside
  // the transaction on purpose: cosmetic, and self-corrects on the next charge.
  if (charge.data.tokenId && charge.data.tokenId !== tokenId) {
    await db
      .update(organizations)
      .set({
        skipcashTokenId: charge.data.tokenId,
        cardBrand: charge.data.cardType ?? null,
        cardLast4: last4(charge.data.cardNumber),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, row.orgId));
  }

  summary.charged += 1;
  billingTrace(requestId, `${row.subscriptionId ?? row.id}: charged`, {
    amount,
    paymentId: charge.data.id,
    transactionId: charge.data.transactionId,
    periodEnd: period.endsAt,
    nextChargeAt: period.nextChargeAt,
  });
}

/** Dunning: count the failure, warn on the first, drop after the limit. */
async function recordChargeFailure(
  row: OrganizationSubscription,
  reason: string,
  summary: BillingRunSummary,
  requestId?: string,
): Promise<void> {
  const db = getDb();
  const attempts = (row.failedAttempts ?? 0) + 1;
  summary.failed += 1;
  summary.errors.push(`${row.subscriptionId ?? row.id}: ${reason}`);
  console.warn(
    `[billing ${requestId ?? "-"}] ${row.subscriptionId ?? row.id}: charge failed`,
    { reason, attempts, orgId: row.orgId, kind: row.kind },
  );

  await db
    .update(organizationSubscriptions)
    .set({
      ...runMarkerUpdate(row, requestId, { outcome: "failed", reason }),
      failedAttempts: attempts,
      paymentStatus: "FAILED",
      updatedAt: new Date(),
    })
    .where(eq(organizationSubscriptions.id, row.id));

  const maxAttempts = await getGraceAttemptsForOrg(row.orgId);
  if (attempts >= maxAttempts) {
    // Re-stamp as "expired" so the row's final marker reflects what this run
    // actually did to it, not the failure that triggered it.
    await expireSubscription(row, {
      marker: runMarkerUpdate(row, requestId, {
        outcome: "expired",
        reason: `${reason} (attempt ${attempts}/${maxAttempts})`,
      }),
    });
    summary.expired += 1;
    billingTrace(
      requestId,
      `${row.subscriptionId ?? row.id}: expired after ${attempts} failed attempt(s)`,
    );
    await notifyOwner(
      row.orgId,
      "Your subscription has been cancelled",
      row.kind === "plan"
        ? "We were unable to process your subscription payment after several attempts, so your account has been downgraded to the Free plan.\n\nYou can resubscribe anytime from Settings → Billing.\n\n— The ReplyCleverly Team"
        : "We were unable to process the payment for one of your add-ons after several attempts, so it has been cancelled.\n\nYou can repurchase it anytime from Settings → Billing.\n\n— The ReplyCleverly Team",
    );
    return;
  }

  if (attempts === 1) {
    // One attempt a day: N attempts leaves N-1 days after this first failure.
    const graceDays = maxAttempts - 1;
    await notifyOwner(
      row.orgId,
      "Payment failed — action required",
      "We were unable to process the payment for your ReplyCleverly subscription.\n\n" +
      `Please update your payment method within the next ${graceDays} ${graceDays === 1 ? "day" : "days"} to avoid interruption. ` +
      `If payment is not received within ${graceDays} ${graceDays === 1 ? "day" : "days"}, your account will be automatically ` +
      "downgraded to the Free plan and paid features will be disabled.\n\n" +
      "You can update your billing details from your dashboard under Settings → Billing.\n\n" +
      "— The ReplyCleverly Team",
    );
  }
}

/** The org owner's email, or null when there's no owner/email on file. */
async function ownerEmailForOrg(orgId: string): Promise<string | null> {
  const db = getDb();
  const [org] = await db
    .select({ ownerId: organizations.ownerId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org?.ownerId) return null;
  const [profile] = await db
    .select({ emailId: userProfile.emailId })
    .from(userProfile)
    .where(eq(userProfile.id, org.ownerId))
    .limit(1);
  return profile?.emailId?.trim() || null;
}

/** Email the org owner (best-effort). */
async function notifyOwner(
  orgId: string,
  subject: string,
  message: string,
): Promise<void> {
  try {
    const email = await ownerEmailForOrg(orgId);
    if (!email) return;
    await sendAccountEmail(
      { to: email, subject, message },
      { kind: "billing_notice", organizationId: orgId },
    );
  } catch {
    // Email is best-effort; billing state is already persisted.
  }
}

/** Site origin for absolute links in emails (invoice receipts). */
function siteOriginForEmail(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://app.replycleverly.com"
  ).replace(/\/+$/, "");
}

/** Format a USD-or-other amount for a receipt, e.g. "$99.00" or "QAR 99.00". */
function receiptMoney(amount: string | number | null, currency: string): string {
  const n = Number(amount ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  return currency === "USD" ? `$${safe.toFixed(2)}` : `${currency} ${safe.toFixed(2)}`;
}

/**
 * Email the org owner a receipt for a successful payment (activation,
 * renewal, upgrade top-up, or an arrears renewal settled by a card update).
 * Best-effort — mirrors notifyOwner, never throws, and is called
 * only AFTER the payment transaction commits so a slow/failed send can't
 * affect billing state. Sent once per invoice (callers gate on the invoice
 * being newly created, so redelivery/cron races don't double-send).
 */
async function sendReceiptEmail(orgId: string, invoice: Invoice): Promise<void> {
  try {
    const email = invoice.billTo?.email?.trim() || (await ownerEmailForOrg(orgId));
    if (!email) return;

    const currency = invoice.currency ?? "USD";
    const description =
      invoice.lineItems?.[0]?.description ??
      KIND_LABELS[invoice.kind] ??
      "ReplyCleverly subscription";
    const hasDiscount = Number(invoice.discount ?? 0) > 0;

    const lines: string[] = [
      "Thank you for your payment. Here's your receipt.",
      "",
      description,
      "",
      `Subtotal: ${receiptMoney(invoice.subtotal, currency)}`,
    ];
    if (hasDiscount) {
      const label = invoice.couponCode
        ? `Discount (coupon ${invoice.couponCode}${invoice.couponDiscount ? ` — ${invoice.couponDiscount}` : ""})`
        : "Discount";
      lines.push(`${label}: -${receiptMoney(invoice.discount, currency)}`);
    }
    lines.push(`Total paid: ${receiptMoney(invoice.total, currency)}`);
    lines.push("");
    if (invoice.periodStart && invoice.periodEnd) {
      lines.push(`Service period: ${invoice.periodStart} – ${invoice.periodEnd}`);
    }
    if (invoice.cardBrand || invoice.cardLast4) {
      lines.push(
        `Paid with ${invoice.cardBrand ?? "card"}${invoice.cardLast4 ? ` ending ${invoice.cardLast4}` : ""}`,
      );
    }
    lines.push(`Invoice: ${invoice.publicInvoiceNumber}`);
    lines.push("");
    lines.push("Your invoice is attached as a PDF. You can also view it online:");
    lines.push(`${siteOriginForEmail()}/dashboard/settings/billing/invoices/${invoice.id}`);
    lines.push("");
    lines.push("— The ReplyCleverly Team");

    // The PDF is a convenience: if rendering fails, the receipt still goes out
    // with the link.
    let attachments: Parameters<typeof sendAccountEmail>[0]["attachments"];
    try {
      attachments = [
        {
          filename: `${invoice.publicInvoiceNumber}.pdf`,
          content: await renderInvoicePdf(invoice),
          contentType: "application/pdf",
        },
      ];
    } catch {
      attachments = undefined;
    }

    await sendAccountEmail(
      {
        to: email,
        subject: `Your ReplyCleverly receipt — ${invoice.publicInvoiceNumber}`,
        message: lines.join("\n"),
        attachments,
      },
      { kind: "billing_receipt", organizationId: orgId },
    );
  } catch {
    // Best-effort; the payment and invoice are already persisted.
  }
}
