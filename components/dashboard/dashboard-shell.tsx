"use client";

import { usePathname } from "next/navigation";

import { AppSidebar } from "@/components/dashboard/app-sidebar";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { DashboardSidebarProvider } from "@/components/dashboard/dashboard-sidebar-context";
import { NotificationCenterProvider } from "@/components/dashboard/notification-center";
import { ScrollReset } from "@/components/dashboard/scroll-reset";

/** AI Setup wizard routes. They paint their own full-height shell (sidebar +
 *  step panel + sticky footer) and scroll internally, so <main> must not add
 *  page padding or a second scroller — otherwise the grey panel floats in a
 *  gutter below the header. They DO keep the global header.
 *
 *  /dashboard/customer-reviews is deliberately absent while it is parked
 *  behind its "coming soon" panel: it has no wizard, so it wants the ordinary
 *  padded page. Add it back when the real wizard returns. */
const WIZARD_ROUTES = [
  "/dashboard/ai-agent",
  "/dashboard/customer-service",
  // WhatsApp Campaigns wizards (the list / report pages there stay padded).
  "/dashboard/marketing/whatsapp/campaign-wizard",
  "/dashboard/marketing/whatsapp/reminder-wizard",
  "/dashboard/marketing/whatsapp/drip-wizard",
  "/dashboard/marketing/whatsapp/journey-wizard",
];
import {
  AuthSessionProvider,
  type AuthSessionState,
} from "@/contexts/auth-session-context";
import { PermissionsProvider } from "@/contexts/permissions-context";
import { SelectedTeamProvider } from "@/contexts/selected-team-context";
import { WebSocketProvider } from "@/contexts/websocket-context";
import { QueueAlertProvider } from "@/components/dashboard/queue-alert-provider";
import type { DashboardTeamState } from "@/lib/team/types";
import type { AccountUsage } from "@/lib/plans/usage";
import type { ConversationLabel } from "@/lib/labels/types";

type DashboardShellProps = {
  children: React.ReactNode;
  authSession: AuthSessionState;
  userEmail?: string | null;
  notificationCount?: number;
  displayName?: string | null;
  teamState: DashboardTeamState;
  usage?: AccountUsage;
  labels?: ConversationLabel[];
  permissions?: {
    isOrgOwner: boolean;
    isAdmin: boolean;
    permissionSlugs: string[];
  };
};

export function DashboardShell({
  children,
  authSession,
  userEmail,
  notificationCount = 0,
  displayName,
  teamState,
  usage,
  labels,
  permissions,
}: DashboardShellProps) {
  const pathname = usePathname();
  const isWizard = WIZARD_ROUTES.some((route) => pathname.startsWith(route));
  const workspaceName =
    teamState.teams.find((t) => t.id === teamState.initialSelectedTeamId)
      ?.name ??
    teamState.teams[0]?.name ??
    null;
  return (
    <AuthSessionProvider session={authSession}>
      <PermissionsProvider
        isOrgOwner={permissions?.isOrgOwner ?? false}
        isAdmin={permissions?.isAdmin ?? false}
        permissionSlugs={permissions?.permissionSlugs ?? []}
      >
        <SelectedTeamProvider
          teams={teamState.teams}
          initialSelectedTeamId={teamState.initialSelectedTeamId}
          showTeamSelector={teamState.showTeamSelector}
          isOrgLevel={teamState.isOrgLevel}
        >
          <WebSocketProvider>
            <QueueAlertProvider>
              <NotificationCenterProvider initialCount={notificationCount}>
                <DashboardSidebarProvider>
                  {/* `relative` is load-bearing: without a positioned ancestor,
                  position:absolute helpers rendered by form controls (e.g.
                  Radix Select's hidden native <select>) resolve their
                  containing block to the document, escape this wrapper's
                  overflow-hidden, and stretch the page — the window itself
                  then scrolls past the app, showing a bg-body band. */}
                  <div className="relative flex h-svh overflow-hidden bg-surface-app">
                    <AppSidebar
                      userEmail={userEmail}
                      isOrgLevel={teamState.isOrgLevel}
                      usage={usage}
                      workspaceName={workspaceName}
                      alertCount={notificationCount}
                      labels={labels}
                    />
                    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-app">
                      <DashboardHeader
                        userEmail={userEmail}
                        notificationCount={notificationCount}
                        displayName={displayName}
                      />
                      {/* Compact ordinary pages and their immediate title/content bands.
                          Full-height wizard routes retain their own spacing. */}
                      <main
                        id="dashboard-main"
                        className={
                          isWizard
                            ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                            : "relative flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto p-2 md:p-3 [&>div>div.shrink-0.border-b]:gap-2 [&>div>div.shrink-0.border-b]:px-3 [&>div>div.shrink-0.border-b]:py-2 [&>div>div.flex-1.overflow-y-auto]:px-3 [&>div>div.flex-1.overflow-y-auto]:pt-3"
                        }
                      >
                        <ScrollReset />
                        {children}
                      </main>
                    </div>
                  </div>
                </DashboardSidebarProvider>
              </NotificationCenterProvider>
            </QueueAlertProvider>
          </WebSocketProvider>
        </SelectedTeamProvider>
      </PermissionsProvider>
    </AuthSessionProvider>
  );
}
