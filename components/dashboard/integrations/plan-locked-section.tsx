import { ArrowUp, Sparkles } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  UpgradeNote,
  UPGRADE_HREF,
} from "@/components/dashboard/integrations/plan-lock";

/**
 * Graceful, full-section upgrade state for a plan-gated page. Renders an
 * optional page header followed by a centered card with an "Upgrade" button
 * (to Settings → Billing) and an {@link UpgradeNote}. Server-safe (no client
 * hooks) so pages can render it directly behind a plan check without crashing
 * or blanking.
 */
export function PlanLockedSection({
  heading,
  subheading,
  title,
  body,
  minPlanLabel,
}: {
  /** Optional page heading shown above the upgrade card. */
  heading?: string;
  /** Optional sub-heading shown under the page heading. */
  subheading?: string;
  /** Bold title inside the upgrade card. */
  title: string;
  /** Supporting copy inside the upgrade card. */
  body: string;
  /** Title-cased minimum plan name (from resolvePlanLock). */
  minPlanLabel: string;
}) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      {heading ? (
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            {heading}
          </h1>
          {subheading ? (
            <p className="mt-2 text-sm text-content-body">
              {subheading}
            </p>
          ) : null}
        </div>
      ) : null}
      <Card className="flex flex-col items-center gap-3 p-10 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-surface-hover">
          <Sparkles className="size-5 text-[var(--accent)]" aria-hidden />
        </div>
        <div className="text-base font-semibold text-foreground">{title}</div>
        <p className="max-w-md text-sm text-muted-foreground">{body}</p>
        <Button asChild className="mt-1 rounded-[10px] dashboard-btn-primary">
          <Link href={UPGRADE_HREF}>
            <ArrowUp className="size-4" aria-hidden />
            Upgrade
          </Link>
        </Button>
        <UpgradeNote minPlanLabel={minPlanLabel} />
      </Card>
    </div>
  );
}
