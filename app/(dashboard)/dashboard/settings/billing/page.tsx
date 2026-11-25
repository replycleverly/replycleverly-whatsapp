import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  BoosterAddons,
  ExtraBusinessAddon,
  OnboardingAddon,
  type ExtraBusinessSubscriptionItem,
} from "@/components/dashboard/billing/addons";
import { CancelPlanButton } from "@/components/dashboard/billing/cancel-plan-button";
import { UpdateCardButton } from "@/components/dashboard/billing/update-card-button";
import {
  UpgradePlans,
  type InitialPlanSelection,
  type UpgradePlanDetails,
} from "@/components/dashboard/billing/upgrade-plans";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getDb, isDbConfigured } from "@/lib/db";
import {
  organizations,
  organizationSubscriptions,
  planPricing,
  pricingPlans,
} from "@/lib/db/schema";
import { getAccountUsage, type AccountUsage } from "@/lib/plans/usage";
import type { CreditPack } from "@/lib/billing/config";
import { listCheckoutablePlans } from "@/lib/billing/plan-eligibility";
import { isOrgSubscribed } from "@/lib/plans/addons";
import { isWhitelabelIncludedInPlan } from "@/lib/plans/whitelabel";
import {
  getAddonPrices,
  type AddonPriceDisplay,
} from "@/lib/billing/addon-pricing";
import { listActiveExtraBusinessSubscriptions } from "@/lib/billing/skipcash-billing";
import {
  hasPermissionSlug,
  requireRoutePermission,
} from "@/lib/access/route-guard";

const CREDIT_PACK_TIERS: CreditPack[] = ["1k", "3k", "8k"];

/** Formats an addon price from `addon_pricing` for display, e.g. "$25/mo" or "$149". */
function formatAddonPrice(info?: AddonPriceDisplay): string | null {
  if (!info) return null;
  const symbol = info.currency === "USD" ? "$" : `${info.currency} `;
  const amountText = Number.isInteger(info.amount)
    ? info.amount.toString()
    : info.amount.toFixed(2);
  const suffix =
    info.interval === "year" ? "/yr" : info.interval === "month" ? "/mo" : "";
  return `${symbol}${amountText}${suffix}`;
}

function formatStorage(mb: number): string {
  if (mb < 0) return "Unlimited";
  if (mb >= 1024) {
    const gb = mb / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * Formats one {label, value} pair from `pricing_plans_with_features` into a
 * display bullet, or null to omit it. The view returns raw permission values
 * (booleans as "true"/"false", -1 for unlimited), not curated marketing copy,
 * so this fills the gap with a few label-specific rules and a generic
 * fallback for anything else.
 */
function formatPlanFeature(label: string, value: string): string | null {
  if (value === "false") return null;
  if (value === "true") return label;

  const num = Number(value);
  if (!Number.isNaN(num)) {
    if (num === -1) return `Unlimited ${label}`;
    if (label === "KB Storage") return `${formatStorage(num)} Knowledge Base`;
    if (label === "AI Credits") return `${num.toLocaleString()} AI Credits/month`;
    if (label === "Businesses") return `${num} Business${num === 1 ? "" : "es"}`;
    return `${label}: ${num.toLocaleString()}`;
  }

  return `${label}: ${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function UsageBar({
  label,
  valueText,
  ratio,
  unlimited,
}: {
  label: string;
  valueText: string;
  ratio: number;
  unlimited: boolean;
}) {
  const percent = unlimited ? 100 : Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
        <span className="font-medium text-muted-foreground">{label}</span>
        <span className="tabular-nums text-content-medium">{valueText}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border-soft,#e5e7eb)]">
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-all"
          style={{ width: `${percent}%`, opacity: unlimited ? 0.6 : 1 }}
        />
      </div>
    </div>
  );
}

type WhitelabelStatus = "included" | "active" | "inactive";

async function loadBilling(): Promise<{
  usage: AccountUsage;
  planName: string;
  price: number | null;
  billingDays: number;
  boosterTier: string | null;
  extraBusinesses: number;
  onboardingPurchased: boolean;
  upgradePlans: UpgradePlanDetails[];
  whitelabel: WhitelabelStatus;
  addonPrices: Partial<Record<string, AddonPriceDisplay>>;
  card: { brand: string | null; last4: string } | null;
  /** The active plan subscription, or null when the org has none (Free). */
  planSubscription: { cancelAtPeriodEnd: boolean; endsAt: string } | null;
  /** Active additional-business purchases, each cancellable on its own. */
  extraBusinessSubscriptions: ExtraBusinessSubscriptionItem[];
} | null> {
  if (!isDbConfigured()) return null;
  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) return null;

  const usage = await getAccountUsage(auth.orgId);

  let planName = usage.planId
    ? usage.planId.charAt(0).toUpperCase() + usage.planId.slice(1)
    : "Free";
  let price: number | null = null;
  let billingDays = 30;
  let boosterTier: string | null = null;
  let extraBusinesses = 0;
  let onboardingPurchased = false;
  let upgradePlans: UpgradePlanDetails[] = [];
  let whitelabel: WhitelabelStatus = "inactive";
  let addonPrices: Partial<Record<string, AddonPriceDisplay>> = {};
  let card: { brand: string | null; last4: string } | null = null;
  let planSubscription: {
    cancelAtPeriodEnd: boolean;
    endsAt: string;
  } | null = null;
  let extraBusinessSubscriptions: ExtraBusinessSubscriptionItem[] = [];

  try {
    const db = getDb();
    if (usage.planId) {
      const [plan] = await db
        .select()
        .from(pricingPlans)
        .where(eq(pricingPlans.id, usage.planId))
        .limit(1);
      if (plan) {
        planName = plan.name;
        price = Number(plan.priceAfterDiscount ?? plan.price);
        billingDays = plan.billingDays;
      }
    }
    const [org] = await db
      .select({
        boosterTier: organizations.boosterTier,
        extraBusinesses: organizations.extraBusinesses,
        onboardingPurchased: organizations.onboardingPurchased,
        whitelabelSubscriptionId: organizations.stripeWhitelabelSubscriptionId,
        orgPlanId: organizations.orgPlanId,
        cardBrand: organizations.cardBrand,
        cardLast4: organizations.cardLast4,
      })
      .from(organizations)
      .where(eq(organizations.id, auth.orgId))
      .limit(1);
    boosterTier = org?.boosterTier ?? null;

    if (org) {
      extraBusinesses = org.extraBusinesses ?? 0;
      onboardingPurchased = org.onboardingPurchased ?? false;
      whitelabel = (await isWhitelabelIncludedInPlan(org.orgPlanId))
        ? "included"
        : org.whitelabelSubscriptionId
          ? "active"
          : "inactive";
      if (org.cardLast4) {
        card = { brand: org.cardBrand, last4: org.cardLast4 };
      }
    }

    // The row the cancel endpoint would act on — same predicate and ordering
    // as cancelSubscription() in lib/billing/skipcash-billing.ts, so the
    // button's state always describes the subscription it will cancel.
    const [activePlanSub] = await db
      .select({
        cancelAtPeriodEnd: organizationSubscriptions.cancelAtPeriodEnd,
        endsAt: organizationSubscriptions.endsAt,
      })
      .from(organizationSubscriptions)
      .where(
        and(
          eq(organizationSubscriptions.orgId, auth.orgId),
          eq(organizationSubscriptions.kind, "plan"),
          eq(organizationSubscriptions.subscriptionStatus, "ACTIVE"),
        ),
      )
      .orderBy(desc(organizationSubscriptions.createdAt))
      .limit(1);
    planSubscription = activePlanSub ?? null;

    extraBusinessSubscriptions = await listActiveExtraBusinessSubscriptions(
      auth.orgId,
    );

    // Addon prices come from addon_pricing — the same amounts checkout
    // charges — isolated so a failure only blanks the addon prices.
    try {
      addonPrices = await getAddonPrices();
    } catch {
      // Leave addonPrices empty - Addons components fall back gracefully.
    }

    // Details + monthly/yearly pricing for the self-serve upgrade dialog.
    // Plans this org may buy: those on public sale plus any staff offered it.
    const checkoutablePlans = await listCheckoutablePlans(auth.orgId);
    const paidPlanIds = checkoutablePlans.map((plan) => plan.id);
    const [pricingRows, featureRows] = await Promise.all([
      db
        .select({
          planId: planPricing.planId,
          billingInterval: planPricing.billingInterval,
          price: planPricing.priceAfterDiscount,
        })
        .from(planPricing)
        .where(
          paidPlanIds.length > 0
            ? inArray(planPricing.planId, paidPlanIds)
            : sql`false`,
        ),
      // Feature list for the "plan selected" dialog — read from the view
      // (built from plan_permissions/plan_permissions_assignment) rather
      // than a hardcoded column, so it stays in sync with the entitlements
      // actually enforced.
      db.execute(sql`
        select id, features
        from public.pricing_plans_with_features
        where id in (${sql.join(
          (paidPlanIds.length > 0 ? paidPlanIds : [""]).map((id) => sql`${id}`),
          sql`, `,
        )})
      `) as unknown as Promise<
        Array<{ id: string; features: { label: string; value: string }[] }>
      >,
    ]);

    const featuresByPlan = new Map(
      featureRows.map((row) => [
        row.id,
        row.features
          .map((f) => formatPlanFeature(f.label, f.value))
          .filter((f): f is string => f !== null),
      ]),
    );

    upgradePlans = checkoutablePlans.map((plan) => {
      const monthly = pricingRows.find(
        (row) => row.planId === plan.id && row.billingInterval === "monthly",
      );
      const yearly = pricingRows.find(
        (row) => row.planId === plan.id && row.billingInterval === "yearly",
      );
      return {
        id: plan.id,
        name: plan.name,
        slogan: plan.slogan,
        offered: plan.offered,
        features: featuresByPlan.get(plan.id) ?? [],
        // An offer pins one interval; the other stays unpriced so the picker
        // can't start a checkout the server would refuse.
        monthlyPrice:
          monthly && plan.intervals.includes("monthly")
            ? Number(monthly.price)
            : null,
        yearlyPrice:
          yearly && plan.intervals.includes("yearly")
            ? Number(yearly.price)
            : null,
      };
    });
  } catch {
    // Fall back to the usage-derived plan name if the lookup fails.
  }

  return {
    usage,
    planName,
    price,
    billingDays,
    boosterTier,
    extraBusinesses,
    onboardingPurchased,
    upgradePlans,
    whitelabel,
    addonPrices,
    card,
    planSubscription,
    extraBusinessSubscriptions,
  };
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams?: Promise<{
    plan?: string | string[];
    interval?: string | string[];
    coupon?: string | string[];
  }>;
}) {
  await requireRoutePermission("/dashboard/settings/billing");

  // A plan picked before sign-in (the website's "Get Started", via
  // /auth/start). Only a hint: the dialog it opens validates the coupon and
  // checkout re-checks everything for this org.
  const query = (await searchParams) ?? {};
  const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v)?.trim();
  const planParam = first(query.plan)?.toLowerCase();
  const initialSelection: InitialPlanSelection | null = planParam
    ? {
        plan: planParam,
        interval: first(query.interval) === "yearly" ? "yearly" : "monthly",
        coupon: first(query.coupon)?.slice(0, 64) || null,
      }
    : null;

  const data = await loadBilling();

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-4xl">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Billing
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Select a business from the switcher to view billing.
        </p>
      </div>
    );
  }

  const { usage, planName, price, billingDays, upgradePlans } = data;
  const creditsUnlimited = usage.creditsTotal === -1;
  const creditsText = creditsUnlimited
    ? "Unlimited"
    : `${usage.creditsUsed.toLocaleString()} / ${usage.creditsTotal.toLocaleString()}`;
  const storageUnlimited = usage.storageTotalMb === -1;
  const storageUsedMb = usage.storageUsedBytes / (1024 * 1024);
  const storageText = storageUnlimited
    ? "Unlimited"
    : `${formatStorage(storageUsedMb)} / ${formatStorage(usage.storageTotalMb)}`;
  const cycle = billingDays === 30 ? "mo" : `${billingDays} days`;
  const isSubscribed = isOrgSubscribed(usage.planId ?? "free");
  // Same slug the cancel endpoint enforces — don't show a control that would
  // come back 403.
  const canManageBilling = await hasPermissionSlug("settings.manage");

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Billing
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Manage your plan, usage, and add-ons. Invoices and the invoice
          address live on Settings → Invoices.
        </p>
      </div>

      {/* 1. Current plan — active plan + AI credit and storage usage only */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Current plan
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Your active subscription for this business.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-foreground">
              {planName}
            </span>
            {price !== null ? (
              <span className="text-sm text-muted-foreground">
                {price === 0
                  ? "Free"
                  : `$${price.toLocaleString()} / ${cycle}`}
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            <div>
              <UsageBar
                label="AI Credits"
                valueText={creditsText}
                ratio={
                  creditsUnlimited
                    ? 0
                    : usage.creditsUsed / Math.max(1, usage.creditsTotal)
                }
                unlimited={creditsUnlimited}
              />
              {usage.purchasedCredits > 0 ? (
                <p className="mt-1.5 text-xs font-medium text-content-medium">
                  Includes +{usage.purchasedCredits.toLocaleString()} booster
                  credits (renew with your booster)
                </p>
              ) : null}
            </div>
            <UsageBar
              label="Storage"
              valueText={storageText}
              ratio={
                storageUnlimited
                  ? 0
                  : storageUsedMb / Math.max(1, usage.storageTotalMb)
              }
              unlimited={storageUnlimited}
            />
          </div>

          {isSubscribed && canManageBilling && data.planSubscription ? (
            <div className="border-t border-border pt-4">
              <CancelPlanButton
                planName={planName}
                cancelScheduled={data.planSubscription.cancelAtPeriodEnd}
                accessUntil={data.planSubscription.endsAt}
              />
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* 2. Boosters */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Boosters
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Top up AI credits or add whitelabel on top of your plan. Active
            boosters are reflected in your usage above and in the sidebar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BoosterAddons
            currentBoosterTier={data.boosterTier}
            isSubscribed={isSubscribed}
            whitelabelStatus={data.whitelabel}
            creditPackTiers={CREDIT_PACK_TIERS.filter(
              (tier) => data.addonPrices[`credits_${tier}`] !== undefined,
            )}
            creditPackLabels={{
              "1k": data.addonPrices.credits_1k?.label ?? "1k credits",
              "3k": data.addonPrices.credits_3k?.label ?? "3k credits",
              "8k": data.addonPrices.credits_8k?.label ?? "8k credits",
            }}
            creditPackPrices={{
              "1k": formatAddonPrice(data.addonPrices.credits_1k) ?? "—",
              "3k": formatAddonPrice(data.addonPrices.credits_3k) ?? "—",
              "8k": formatAddonPrice(data.addonPrices.credits_8k) ?? "—",
            }}
            whitelabelLabel={data.addonPrices.whitelabel?.label ?? "Whitelabel"}
            whitelabelPrice={formatAddonPrice(data.addonPrices.whitelabel) ?? "—"}
          />
        </CardContent>
      </Card>

      {/* 3. Buy Additional Business */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Buy Additional Business
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Run more businesses under this account — each one gets its own
            inbox, AI agent, and settings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ExtraBusinessAddon
            isSubscribed={isSubscribed}
            unitAmount={data.addonPrices.extra_business?.amount ?? null}
            unitPriceText={
              formatAddonPrice(data.addonPrices.extra_business) ?? "—"
            }
            currentCount={data.extraBusinesses}
            subscriptions={data.extraBusinessSubscriptions}
            canManage={canManageBilling}
          />
        </CardContent>
      </Card>

      {/* 4. Plans — subscribed plan highlighted, with upgrade option */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Plans
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Compare plans and upgrade — your current plan is highlighted.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <UpgradePlans
            currentPlanId={(usage.planId ?? "free").toLowerCase()}
            plans={upgradePlans}
            initialSelection={initialSelection}
          />
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            {data.card ? (
              <span className="text-sm text-muted-foreground">
                Payment method: {data.card.brand ?? "Card"} ••••{" "}
                {data.card.last4}
              </span>
            ) : null}
            <UpdateCardButton hasCard={data.card !== null} />
          </div>
        </CardContent>
      </Card>

      {/* 5. One-time setup */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            One-time setup
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Have our team set up your AI agent with you, end to end.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <OnboardingAddon
            isSubscribed={isSubscribed}
            label={data.addonPrices.onboarding?.label ?? "Onboarding"}
            price={formatAddonPrice(data.addonPrices.onboarding)}
            purchased={data.onboardingPurchased}
          />
        </CardContent>
      </Card>
    </div>
  );
}
