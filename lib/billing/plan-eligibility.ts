import "server-only";

import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";

import { getDb, type DbClient, type DbTransaction } from "@/lib/db";
import { planPricing, pricingPlans } from "@/lib/db/schema";
import { orgPlanOffers } from "@/lib/db/platform-schema";
import { getOfferContext } from "@/lib/billing/offer-context";
import {
  YEARLY_SERVICE_MONTHS,
  type CheckoutInterval,
} from "@/lib/billing/config";

/**
 * Who may check a plan out. Data, not a list in code:
 *
 *   - a PUBLIC plan: pricing_plans.is_active AND is_visible_to_public AND
 *     NOT is_custom_pricing — anyone can buy it;
 *   - an OFFERED plan: an open row in org_plan_offers for (org, plan, interval),
 *     made by staff in the admin app — only that org can buy it.
 *
 * Either way the plan also needs an active plan_pricing row with a price above
 * zero for the interval — that row is what SkipCash is charged, and it is what
 * keeps a free (price 0) plan from being "purchasable". canCheckoutPlan
 * enforces it; planPriceFor in skipcash-billing.ts re-reads the amount to
 * charge. This module never computes an amount itself.
 */

type DbExecutor = DbClient | DbTransaction;

/** SQL predicate: the plan is on sale to everyone. */
const isPublicPlan = and(
  eq(pricingPlans.isActive, true),
  eq(pricingPlans.isVisibleToPublic, true),
  eq(pricingPlans.isCustomPricing, false),
);

/** Predicate: an open (not cancelled, redeemed or expired) offer. */
const isOpenOffer = and(
  isNull(orgPlanOffers.cancelledAt),
  isNull(orgPlanOffers.redeemedAt),
  or(isNull(orgPlanOffers.expiresAt), gt(orgPlanOffers.expiresAt, sql`now()`)),
);

/** Is `planId` on public sale (no offer needed)? */
export async function isPublicSelfServePlan(planId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: pricingPlans.id })
    .from(pricingPlans)
    .where(and(eq(pricingPlans.id, planId), isPublicPlan))
    .limit(1);
  return !!row;
}

/** Does `planId` have an active, chargeable (> 0) price on `interval`? */
async function hasChargeablePrice(
  planId: string,
  interval: CheckoutInterval,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: planPricing.id })
    .from(planPricing)
    .where(
      and(
        eq(planPricing.planId, planId),
        eq(planPricing.billingInterval, interval),
        eq(planPricing.isActive, true),
        sql`${planPricing.priceAfterDiscount} > 0`,
      ),
    )
    .limit(1);
  return !!row;
}

/**
 * May `orgId` check `planId` out on `interval`? Needs BOTH:
 *   - a chargeable price: an active plan_pricing row above zero for that
 *     interval (so `free`, priced 0, is never eligible), and
 *   - a way in: the plan is on public sale, or the org holds an open offer for
 *     exactly that plan and interval.
 */
export async function canCheckoutPlan(params: {
  orgId: string;
  planId: string;
  interval: CheckoutInterval;
}): Promise<boolean> {
  if (!(await hasChargeablePrice(params.planId, params.interval))) return false;
  if (await isPublicSelfServePlan(params.planId)) return true;

  const db = getDb();
  const [plan] = await db
    .select({ id: pricingPlans.id })
    .from(pricingPlans)
    .where(and(eq(pricingPlans.id, params.planId), eq(pricingPlans.isActive, true)))
    .limit(1);
  if (!plan) return false;

  const [offer] = await db
    .select({ id: orgPlanOffers.id })
    .from(orgPlanOffers)
    .where(
      and(
        eq(orgPlanOffers.orgId, params.orgId),
        eq(orgPlanOffers.planId, params.planId),
        eq(orgPlanOffers.billingInterval, params.interval),
        isOpenOffer,
      ),
    )
    .limit(1);
  return !!offer;
}

/** A plan shown in the billing page's plan picker. */
export type CheckoutablePlan = {
  id: string;
  name: string;
  slogan: string | null;
  /** True when it is on the list only because staff offered it to this org. */
  offered: boolean;
  /** Intervals the org may buy it on (an offer pins one). */
  intervals: CheckoutInterval[];
};

/**
 * Every plan `orgId` may check out, cheapest first: public plans plus the
 * org's open offers. Plans without any active priced interval are left out —
 * they could not be charged.
 */
export async function listCheckoutablePlans(
  orgId: string,
): Promise<CheckoutablePlan[]> {
  const db = getDb();
  const [publicRows, offerRows] = await Promise.all([
    db
      .select({
        id: pricingPlans.id,
        name: pricingPlans.name,
        slogan: pricingPlans.slogan,
        price: planPricing.priceAfterDiscount,
        interval: planPricing.billingInterval,
      })
      .from(pricingPlans)
      .innerJoin(planPricing, eq(planPricing.planId, pricingPlans.id))
      .where(
        and(
          isPublicPlan,
          eq(planPricing.isActive, true),
          sql`${planPricing.priceAfterDiscount} > 0`,
        ),
      )
      .orderBy(asc(planPricing.priceAfterDiscount)),
    db
      .select({
        id: pricingPlans.id,
        name: pricingPlans.name,
        slogan: pricingPlans.slogan,
        price: planPricing.priceAfterDiscount,
        interval: orgPlanOffers.billingInterval,
      })
      .from(orgPlanOffers)
      .innerJoin(pricingPlans, eq(pricingPlans.id, orgPlanOffers.planId))
      .innerJoin(
        planPricing,
        and(
          eq(planPricing.planId, orgPlanOffers.planId),
          eq(planPricing.billingInterval, orgPlanOffers.billingInterval),
        ),
      )
      .where(
        and(
          eq(orgPlanOffers.orgId, orgId),
          isOpenOffer,
          eq(pricingPlans.isActive, true),
          eq(planPricing.isActive, true),
          sql`${planPricing.priceAfterDiscount} > 0`,
        ),
      ),
  ]);

  // Monthly-equivalent price, only to order the picker cheapest-first.
  // Yearly buys 14 months of service per charge.
  const monthlyEquivalent = (price: number, interval: CheckoutInterval) =>
    interval === "yearly" ? price / YEARLY_SERVICE_MONTHS : price;

  type Row = (typeof publicRows)[number];
  const plans = new Map<string, CheckoutablePlan & { sort: number }>();
  const merge = (row: Row, offered: boolean): void => {
    const interval = row.interval as CheckoutInterval;
    const sort = monthlyEquivalent(Number(row.price), interval);
    const existing = plans.get(row.id);
    if (!existing) {
      plans.set(row.id, {
        id: row.id,
        name: row.name,
        slogan: row.slogan,
        offered,
        intervals: [interval],
        sort,
      });
      return;
    }
    if (!existing.intervals.includes(interval)) existing.intervals.push(interval);
    existing.sort = Math.min(existing.sort, sort);
  };
  for (const row of publicRows) merge(row, false);
  // A plan already on public sale stays public; offers only add plans.
  for (const row of offerRows) if (!plans.has(row.id)) merge(row, true);
  // ...but a second interval of the same offered plan still joins its entry.
  for (const row of offerRows) {
    const existing = plans.get(row.id);
    if (existing?.offered) merge(row, true);
  }

  return [...plans.values()]
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, slogan, offered, intervals }) => ({
      id,
      name,
      slogan,
      offered,
      intervals,
    }));
}

/**
 * Record who started paying for an offered plan, and from where, on the open
 * offer (`metadata.checkout`). A no-op for a public plan (no offer). Best
 * effort: it never throws, so a failed audit write cannot block a checkout. A
 * later attempt overwrites the earlier one — the last attempt is the one that
 * normally completes.
 */
export async function recordOfferCheckout(params: {
  orgId: string;
  planId: string;
  interval: CheckoutInterval;
}): Promise<void> {
  try {
    const context = await getOfferContext();
    if (!context) return;
    await getDb()
      .update(orgPlanOffers)
      .set({
        metadata: sql`coalesce(${orgPlanOffers.metadata}, '{}'::jsonb)
          || jsonb_build_object('checkout', ${JSON.stringify(context)}::jsonb)`,
      })
      .where(
        and(
          eq(orgPlanOffers.orgId, params.orgId),
          eq(orgPlanOffers.planId, params.planId),
          eq(orgPlanOffers.billingInterval, params.interval),
          isOpenOffer,
        ),
      );
  } catch (error) {
    console.warn("[plan-offers] could not record checkout context", error);
  }
}

/**
 * Stamp the org's open offer for `planId` as used. Called inside the activation
 * transaction so "plan bought" and "offer spent" commit together; a no-op for a
 * public plan (no offer exists) or when the offer was already spent.
 */
export async function redeemPlanOffer(
  db: DbExecutor,
  params: { orgId: string; planId: string; subscriptionId: string | null },
): Promise<void> {
  await db
    .update(orgPlanOffers)
    .set({
      redeemedAt: new Date(),
      redeemedSubscriptionId: params.subscriptionId,
      // `redeemed` is the paying user's request, copied from `checkout`. The
      // webhook that gets us here is SkipCash's server, so its IP says nothing.
      metadata: sql`case
        when ${orgPlanOffers.metadata}->'checkout' is not null
        then ${orgPlanOffers.metadata}
          || jsonb_build_object('redeemed', ${orgPlanOffers.metadata}->'checkout')
        else ${orgPlanOffers.metadata}
      end`,
    })
    .where(
      and(
        eq(orgPlanOffers.orgId, params.orgId),
        eq(orgPlanOffers.planId, params.planId),
        isNull(orgPlanOffers.cancelledAt),
        isNull(orgPlanOffers.redeemedAt),
      ),
    );
}
