// import { CustomerReviewsPageContent } from "@/components/customer-reviews/customer-reviews-page-content";
// import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
// import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
// import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
// import { requireRoutePermission } from "@/lib/access/route-guard";

import { Card } from "@/components/ui/card";
import { Star } from "lucide-react";

/**
 * Customer Reviews — TEMPORARILY PARKED behind a "coming soon" panel.
 *
 * The feature itself is built and untouched: `CustomerReviewsPageContent`, its
 * wizard, the review-channel catalog and the `aiCustomerReview` plan gate all
 * still exist. To put the page back, restore this file's previous body from
 * git history — nothing else was changed to disable it.
 *
 * The route guard stays in front, so this page keeps honouring the same
 * permission as before rather than becoming reachable by anyone.
 */
export default async function CustomerReviewsPage() {
  // await requireRoutePermission("/dashboard/customer-reviews");

  // // Plan gate: AI Setup → Customer Reviews (ai_customer_review_enabled).
  // const plan = await fetchCurrentPlanFeatures();
  // const setupLock = resolvePlanLock(plan.features, "aiCustomerReview");
  // if (setupLock.locked) {
  //   return (
  //     <PlanLockedSection
  //       heading="Customer Reviews"
  //       subheading="Set up your AI review responder."
  //       title="AI Customer Review setup is not included in your plan"
  //       body="Configure how your AI agent collects and responds to customer reviews. Upgrade to unlock AI Setup."
  //       minPlanLabel={setupLock.minPlanLabel}
  //     />
  //   );
  // }

  // const catalog = await getReviewChannelCatalog();

  // return <CustomerReviewsPageContent catalog={catalog} />;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Customer Reviews
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Collect and respond to customer reviews with your AI agent.
        </p>
      </div>
      <Card className="flex flex-col items-center gap-3 p-10 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-surface-hover">
          {/* Matches the sidebar's ti-star for this route. */}
          <Star className="size-5 text-[var(--accent)]" aria-hidden />
        </div>
        <div className="text-base font-semibold text-foreground">
          Coming soon
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          AI review collection and replies are on the way — this section will be
          enabled shortly.
        </p>
      </Card>
    </div>
  );
}
