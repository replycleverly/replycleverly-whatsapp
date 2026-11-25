import Link from "next/link";
import { Sparkles } from "lucide-react";

import { UPGRADE_HREF } from "@/components/dashboard/integrations/plan-lock";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * "Booking is not included in your plan" banner, shared by the Booking page and
 * Appointments settings. Highlighted (amber) so it reads as an upgrade prompt
 * rather than a neutral notice.
 *
 * The copy goes in ONE paragraph on purpose: AlertDescription is a CSS grid, so
 * inline children (text, a link, trailing punctuation) would each land in their
 * own row.
 */
export function BookingPlanAlert({ body }: { body: string }) {
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <Sparkles className="h-4 w-4" />
      <AlertTitle>Booking is not included in your plan</AlertTitle>
      <AlertDescription className="text-amber-800 dark:text-amber-200">
        <p>{body}</p>
        <Button asChild size="sm" className="mt-2">
          <Link href={UPGRADE_HREF}>Upgrade plan</Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
