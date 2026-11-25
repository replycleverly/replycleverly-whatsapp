// import { redirect } from "next/navigation";
// import { after } from "next/server";

// import { getDashboardAuthSession } from "@/lib/auth/queries";
// import {
//   isLiveReviewSource,
//   syncConnectedReviewSources,
// } from "@/lib/reviews/sync";
// import {
//   getReviewsAwaitingApproval,
//   getReviewsForTeam,
//   getReviewSourcesForTeam,
//   getReviewStats,
//   type ReviewSourceFilter,
// } from "@/lib/reviews/queries";
// import { ReviewsPageContent } from "@/components/dashboard/reviews/reviews-page-content";
// import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
// import { fetchReviewInboxGate } from "@/lib/plans/features";
// import { requireRoutePermission } from "@/lib/access/route-guard";

import { Card } from "@/components/ui/card";
import { Star } from "lucide-react";

// const SOURCES: ReviewSourceFilter[] = [
//   "GOOGLE",
//   "TRUSTPILOT",
//   "BOOKING",
//   "YELP",
//   "TRIPADVISOR",
//   "AIRBNB",
//   "FACEBOOK",
//   "CUSTOM",
//   "OTHER",
// ];

/**
 * Review Inbox — TEMPORARILY PARKED behind a "coming soon" panel.
 *
 * The feature itself is built and untouched: `ReviewsPageContent`, the review
 * queries/sync helpers and the plan gate (`fetchReviewInboxGate`) all still
 * exist. To put the page back, restore this file's previous body from git
 * history — nothing else was changed to disable it.
 *
 * Mirrors how `/dashboard/customer-reviews` was parked.
 */
export default async function ReviewsPage() {
  // await requireRoutePermission("/dashboard/reviews");

  // const auth = await getDashboardAuthSession();
  // if (!auth) redirect("/auth/login");

  // const teamId = auth.teamState.initialSelectedTeamId ?? null;
  // if (!teamId) {
  //   return (
  //     <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
  //       Select a business from the switcher to view reviews.
  //     </div>
  //   );
  // }

  // // Plan gate, data-driven: the Review Inbox is available when the plan
  // // enables ANY review platform (review_*_enabled codes in plan_permissions)
  // // — there is intentionally no separate global code to keep in sync.
  // const reviewGate = await fetchReviewInboxGate();
  // if (!reviewGate.enabled) {
  //   return (
  //     <PlanLockedSection
  //       heading="Review Inbox"
  //       subheading="Monitor and reply to customer reviews across platforms."
  //       title="Review Inbox is not included in your plan"
  //       body="Collect reviews from Google, Trustpilot, and more, then reply with AI from one inbox. Upgrade to unlock the Review Inbox."
  //       minPlanLabel={reviewGate.minPlanLabel || "a higher"}
  //     />
  //   );
  // }

  // const sp = await searchParams;
  // const source: ReviewSourceFilter = SOURCES.includes(
  //   sp?.source as ReviewSourceFilter,
  // )
  //   ? (sp!.source as ReviewSourceFilter)
  //   : "ALL";

  // const [reviews, sources, stats, pendingApproval] = await Promise.all([
  //   getReviewsForTeam(teamId, source),
  //   getReviewSourcesForTeam(teamId),
  //   getReviewStats(teamId),
  //   getReviewsAwaitingApproval(teamId),
  // ]);

  // // Staleness-guarded background refresh; skipped within SYNC_STALE_AFTER_MS.
  // after(() => syncConnectedReviewSources(teamId));

  // // Any connected source with a live sync integration enables "Sync now".
  // const canSyncNow = sources.some(
  //   (s) => s.isConnected && isLiveReviewSource(s.source),
  // );

  // return (
  //   <ReviewsPageContent
  //     reviews={reviews}
  //     sources={sources}
  //     stats={stats}
  //     activeSource={source}
  //     pendingApproval={pendingApproval}
  //     canSyncNow={canSyncNow}
  //     googleCallback={
  //       sp?.google ? { status: sp.google, reason: sp.reason ?? null } : null
  //     }
  //   />
  // );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Review Inbox
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Monitor and reply to customer reviews across platforms.
        </p>
      </div>
      <Card className="flex flex-col items-center gap-3 p-10 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-surface-hover">
          {/* Closest match to the sidebar's ti-message-star for this route. */}
          <Star className="size-5 text-[var(--accent)]" aria-hidden />
        </div>
        <div className="text-base font-semibold text-foreground">
          Coming soon
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          One inbox for reviews from Google, Trustpilot and more — this section
          will be enabled shortly.
        </p>
      </Card>
    </div>
  );
}
