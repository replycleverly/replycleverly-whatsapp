"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { refreshAccountUsage } from "@/lib/billing/usage-actions";

/**
 * Post-payment cache nudge for the sidebar usage meter.
 *
 * The meter lives in the dashboard layout, so two things keep it stale after an
 * upgrade and BOTH are fixed here: the 60s usage tag cache (busted by the
 * Server Action, the only context where `updateTag` is legal) and the client
 * router cache holding the already-rendered layout (busted by `router.refresh`,
 * since Next never re-renders a shared layout on client navigation).
 *
 * Renders nothing. Runs exactly once — the ref guards against StrictMode's
 * double-invoke in development and against the refresh re-triggering itself.
 */
export function RefreshUsageOnMount() {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void refreshAccountUsage().then(
      () => router.refresh(),
      // Never surface this: the payment succeeded either way, and the meter
      // self-heals within the TTL. A thrown error here would only replace a
      // success screen with an error boundary.
      () => {},
    );
  }, [router]);

  return null;
}
