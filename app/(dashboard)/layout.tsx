import { AnnouncementDisplay } from "@/components/announcements/announcement-display";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { BusinessSuspendedGate } from "@/components/onboarding/business-suspended-gate";
import { CreateFirstTeamGate } from "@/components/onboarding/create-first-team-gate";
import { loadRouteAccess } from "@/lib/access/route-guard";
import { getUnreadAlertCount } from "@/lib/alerts/queries";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { ACCOUNT_DELETED_PATH, MFA_CHALLENGE_PATH } from "@/lib/auth/constants";
import { getProfilePageData } from "@/lib/profile/queries";
import { getAdminSuspendedGateState } from "@/lib/team/suspension";
import { getMfaSessionState } from "@/lib/auth/mfa";
import { isDbConfigured } from "@/lib/db";
import { getTeamLabels } from "@/lib/labels/queries";
import type { ConversationLabel } from "@/lib/labels/types";
import { ensureAccountProvisioned } from "@/lib/onboarding/provision";
import { getAccountUsage, type AccountUsage } from "@/lib/plans/usage";
import { redirect } from "next/navigation";
import { Suspense } from "react";

function DashboardShellFallback() {
  return (
    <div className="flex min-h-svh w-full bg-surface-app">
      <div
        className="hidden w-64 shrink-0 border-r border-border bg-sidebar md:block"
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-14 shrink-0 border-b border-border bg-surface-app md:h-16" />
        <div className="flex flex-1 flex-col gap-6 p-4 md:p-6 lg:p-8">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-muted" />
          <div className="h-32 animate-pulse rounded-[20px] bg-muted" />
        </div>
      </div>
    </div>
  );
}

async function AuthenticatedDashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  // Second factor first: a session that still owes its TOTP code is `aal1`,
  // and Supabase rejects both a password change and removing the factor at
  // that level. Sign-in doesn't challenge the factor (OAuth/SSO land straight
  // here), so this is what actually promotes such a session to `aal2`.
  const mfa = await getMfaSessionState();
  if (mfa.needsChallenge) {
    redirect(MFA_CHALLENGE_PATH);
  }

  await ensureAccountProvisioned();

  // Org-wide kill switch (organizations.is_deleted). getDashboardAuthSession
  // below already refuses a deleted org — it is built on this same loader —
  // but it collapses every failure to null, which the layout reads as "log in
  // again". Members of a deleted org still hold valid sessions, so that would
  // hand them a login form that returns them straight here. Branch on the
  // reason first and send them somewhere that explains itself. React-cached,
  // so this costs nothing the next line wasn't already paying.
  const profileData = await getProfilePageData();
  if ("message" in profileData && profileData.code === "ORG_DELETED") {
    redirect(ACCOUNT_DELETED_PATH);
  }

  // Platform suspension of the business (teams.status = 'SUSPENDED_BY_ADMIN',
  // written by the admin app). Every team lookup filters on status = 'ACTIVE',
  // so a suspended business leaves the user with nothing to work in — and the
  // two paths out of that state both lie: a member's profile load fails, which
  // getDashboardAuthSession collapses to null and the layout reads as "log in
  // again" (straight back here, forever), and an owner is handed the
  // create-first-business gate as though the org were brand new. Name the real
  // reason instead, before either branch can guess.
  if ("message" in profileData) {
    const suspension = await getAdminSuspendedGateState();
    if (suspension) {
      return (
        <BusinessSuspendedGate
          businessNames={suspension.teams.map((team) => team.name)}
          email={suspension.email}
        />
      );
    }
  }

  const dashboardAuth = await getDashboardAuthSession();

  if (!dashboardAuth) {
    // redirect to login page
    redirect("/auth/login");
  }

  if (dashboardAuth.teamState.teams.length === 0) {
    const suspension = await getAdminSuspendedGateState();
    if (suspension) {
      return (
        <BusinessSuspendedGate
          businessNames={suspension.teams.map((team) => team.name)}
          email={suspension.email}
        />
      );
    }

    // Signup provisions only the org + profile, not a team (see
    // ensureAccountProvisioned) — the owner names their business here, on
    // first load, instead of a name being guessed at signup time. Skip every
    // other dashboard query; none of it means anything without a team yet.
    if (dashboardAuth.teamState.isOrgLevel) {
      return (
        <CreateFirstTeamGate
          displayName={dashboardAuth.displayName}
          email={dashboardAuth.email}
        />
      );
    }
  }

  const authSession = {
    isAuthenticated: true,
    accessToken: dashboardAuth.accessToken,
    agentId: dashboardAuth.agentId,
    email: dashboardAuth.email,
    displayName: dashboardAuth.displayName,
    orgId: dashboardAuth.orgId,
    agentTeamIds: dashboardAuth.agentTeamIds,
  };

  const usage: AccountUsage | undefined = dashboardAuth.orgId
    ? await getAccountUsage(dashboardAuth.orgId)
    : undefined;

  // Effective route permissions (org-owner flag + expanded slugs) for
  // client-side nav filtering; pages re-check server-side via
  // requireRoutePermission, sharing this load through React cache.
  const routeAccess = await loadRouteAccess();
  const permissions = {
    isOrgOwner: routeAccess?.isOrgOwner ?? false,
    isAdmin: routeAccess?.isAdmin ?? false,
    permissionSlugs: routeAccess ? [...routeAccess.permissionSlugs] : [],
  };

  // Team labels (created in Settings → Labels) drive the sidebar rows beneath
  // Conversations + CRM. Use the same active team as the rest of the dashboard.
  const activeTeamId = dashboardAuth.teamState.initialSelectedTeamId;
  const [labels, unreadAlertCount] =
    isDbConfigured() && activeTeamId
      ? await Promise.all([
          getTeamLabels(activeTeamId),
          getUnreadAlertCount(activeTeamId),
        ])
      : [[] as ConversationLabel[], 0];

  return (
    <DashboardShell
      authSession={authSession}
      userEmail={dashboardAuth.email}
      displayName={dashboardAuth.displayName}
      teamState={dashboardAuth.teamState}
      usage={usage}
      labels={labels}
      notificationCount={unreadAlertCount}
      permissions={permissions}
    >
      <AnnouncementDisplay />
      {children}
    </DashboardShell>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<DashboardShellFallback />}>
      <AuthenticatedDashboardShell>{children}</AuthenticatedDashboardShell>
    </Suspense>
  );
}
