import { SsoPageContent } from "@/components/dashboard/sso-page-content";
import { SsoPageSkeleton } from "@/components/dashboard/sso-page-skeleton";
import { Suspense } from "react";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function SsoPage() {
  await requireRoutePermission("/dashboard/settings/sso");

  return (
    <Suspense fallback={<SsoPageSkeleton />}>
      <SsoPageContent />
    </Suspense>
  );
}
