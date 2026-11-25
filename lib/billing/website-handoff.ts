import "server-only";

import { validateCouponForPurchase } from "@/lib/billing/coupons";
import { isCheckoutInterval, type CheckoutInterval } from "@/lib/billing/config";
import { isPublicSelfServePlan } from "@/lib/billing/plan-eligibility";
import { planPriceFor } from "@/lib/billing/skipcash-billing";

/**
 * The marketing website's "Get Started" hand-off. The website sends the visitor
 * to `/auth/start?o=<payload>`, where the payload is base64url JSON describing
 * what they picked: `{ v: 1, plan, interval?, coupon? }`.
 *
 * The payload is NOT trusted — it is only a suggestion the visitor could have
 * edited. Everything in it is re-checked here against the live database (the
 * plan must be on public sale with a price, the coupon must exist and cover
 * that plan), and only values that pass are carried on to the billing page,
 * which validates again for the signed-in org before any charge.
 */
const MAX_PAYLOAD_LENGTH = 2000;

export type WebsiteHandoff = {
  plan: string;
  interval: CheckoutInterval;
  coupon: string | null;
};

/** Decode and shape-check the payload; null when it is unusable. */
export function decodeWebsiteHandoff(raw: string | null): WebsiteHandoff | null {
  if (!raw || raw.length > MAX_PAYLOAD_LENGTH) return null;
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { plan, interval, coupon } = data as Record<string, unknown>;
  if (typeof plan !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(plan.trim())) {
    return null;
  }
  const rawInterval = typeof interval === "string" ? interval.trim() : "monthly";
  if (!isCheckoutInterval(rawInterval)) return null;
  const code =
    typeof coupon === "string" && coupon.trim().length <= 64
      ? coupon.trim().toUpperCase().replace(/\s+/g, "")
      : "";
  return {
    plan: plan.trim().toLowerCase(),
    interval: rawInterval,
    coupon: code || null,
  };
}

export type WebsiteHandoffResult =
  /** A paid plan the visitor can buy; `coupon` is set only when it was valid. */
  | { kind: "plan"; plan: string; interval: CheckoutInterval; coupon: string | null }
  /** Nothing purchasable was chosen (free plan, unknown plan, bad payload). */
  | { kind: "none" };

export async function resolveWebsiteHandoff(
  raw: string | null,
): Promise<WebsiteHandoffResult> {
  const handoff = decodeWebsiteHandoff(raw);
  if (!handoff) return { kind: "none" };

  // Free (price 0) is never purchasable, and a private/offered plan must not be
  // reachable through a public link.
  if (!(await isPublicSelfServePlan(handoff.plan))) return { kind: "none" };
  if ((await planPriceFor(handoff.plan, handoff.interval)) === null) {
    return { kind: "none" };
  }

  let coupon: string | null = null;
  if (handoff.coupon) {
    // No org yet, so the per-customer limit is skipped here and enforced at
    // checkout with the real org.
    const validation = await validateCouponForPurchase({
      code: handoff.coupon,
      orgId: null,
      target: { kind: "plan", planId: handoff.plan },
    });
    if (validation.ok) coupon = validation.coupon.code;
  }
  return { kind: "plan", plan: handoff.plan, interval: handoff.interval, coupon };
}
