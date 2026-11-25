import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AuditLog } from "@/components/dashboard/audit/audit-log";
import { isDbConfigured } from "@/lib/db";
import { resolveActiveTeamId } from "@/lib/dashboard/active-team";
import { getAuditLogPage, type AuditLogPage } from "@/lib/audit/queries";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { requireRoutePermission } from "@/lib/access/route-guard";

function PageHeader() {
  return (
    <div>
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
        Audit Log
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        An immutable record of administrative actions — members, roles,
        billing, settings, API keys, and integrations — with who did what and
        when.
      </p>
    </div>
  );
}

export default async function AuditLogPage() {
  await requireRoutePermission("/dashboard/settings/audit-log");

  if (!isDbConfigured()) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <PageHeader />
        <p className="text-sm text-muted-foreground">
          Activity is unavailable because the database is not configured.
        </p>
      </div>
    );
  }

  // Plan gate: Audit Logs unlock on higher plans (features.auditLogs).
  const plan = await fetchCurrentPlanFeatures();

  const auditLock = resolvePlanLock(plan, "auditLogs");
  if (auditLock.locked) {
    return (
      <PlanLockedSection
        heading="Audit Log"
        subheading="An immutable record of administrative actions — members, roles, billing, settings, API keys, and integrations — with who did what and when."
        title="Audit Logs are not included in your plan"
        body="Track every administrative action across your business with a full activity feed. Upgrade to unlock Audit Logs."
        minPlanLabel={auditLock.minPlanLabel}
      />
    );
  }

  const teamId = await resolveActiveTeamId();

  if (!teamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <PageHeader />
        <p className="text-sm text-muted-foreground">
          Select a business from the switcher to view its activity.
        </p>
      </div>
    );
  }

  let initial: AuditLogPage = {
    items: [],
    total: 0,
    page: 1,
    pageCount: 1,
    pageSize: 20,
  };
  try {
    initial = await getAuditLogPage(teamId, { page: 1 });
  } catch {
    /* fall back to the empty page above */
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader />

      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Activity feed
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Every administrative action for this business. Filter by date and
            page through the full history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AuditLog initial={initial} />
        </CardContent>
      </Card>
    </div>
  );
}
