import { Suspense } from "react";
import { AlertCircle, Building2 } from "lucide-react";

import { BusinessAddTeamDialog } from "@/components/dashboard/business-add-team-dialog";
import { BusinessRenameDialog } from "@/components/dashboard/business-rename-dialog";
import { BusinessTeamsTable } from "@/components/dashboard/business-teams-table";
import { ProfileForm } from "@/components/dashboard/profile-form";
import { ProfilePageSkeleton } from "@/components/dashboard/profile-page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getBusinessFallbackData,
  getBusinessPageData,
} from "@/lib/business/queries";
import type {
  BusinessPageData,
  BusinessPageError,
} from "@/lib/business/types";
import { getProfilePageData } from "@/lib/profile/queries";
import type { ProfilePageError } from "@/lib/profile/types";

function isProfileError(
  data: Awaited<ReturnType<typeof getProfilePageData>>,
): data is ProfilePageError {
  return "message" in data;
}

function isBusinessError(
  data: BusinessPageData | BusinessPageError,
): data is BusinessPageError {
  return "message" in data && !("teams" in data);
}

async function BusinessFallbackOverview() {
  // When the full org-level overview cannot be loaded (team-level users or
  // denied access), still surface the current business so every authenticated
  // user can see — and, when permitted, rename — their business. The renamed
  // value persists via the team-scoped rename action and reflects in the
  // sidebar business switcher on reload.
  const fallback = await getBusinessFallbackData();

  if (!fallback) {
    return null;
  }

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="font-display text-lg font-bold text-foreground">
              Business overview
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {fallback.orgName
                ? `Your business unit in ${fallback.orgName}.`
                : "Your business unit."}
            </CardDescription>
          </div>
          {fallback.canRename ? (
            <div className="flex flex-wrap items-center gap-2">
              <BusinessRenameDialog
                teamId={fallback.teamId}
                teamName={fallback.teamName}
              />
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-hidden rounded-[16px] border border-border">
          <div className="flex items-center gap-3 px-4 py-4">
            <Building2
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">
                {fallback.teamName}
              </p>
              <p className="text-sm text-muted-foreground">
                {fallback.canRename
                  ? "This is the business shown in your switcher. Use Rename business to change it."
                  : "This is the business shown in your switcher."}
              </p>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

async function BusinessOverviewSection() {
  const data = await getBusinessPageData();

  // When the full org-level overview cannot be loaded (e.g. team-level users or
  // denied access), fall back to a minimal current-business view with a rename
  // control instead of hiding the section entirely.
  if (isBusinessError(data)) {
    return <BusinessFallbackOverview />;
  }

  const subtitle = data.isOrgView
    ? data.orgName
      ? `Manage business units for ${data.orgName}.`
      : "Manage all business units in your organization."
    : data.orgName
      ? `Manage your business unit ${data.orgName}.`
      : "Manage your business unit.";

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="font-display text-lg font-bold text-foreground">
              Business overview
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {subtitle}
            </CardDescription>
          </div>
          {data.isOrgView ? (
            <div className="flex flex-wrap items-center gap-2">
              <BusinessAddTeamDialog
                canCreateTeam={data.canCreateTeam}
                canAddVendorClient={data.canAddVendorClient}
                isVendorClientLimitReached={data.isVendorClientLimitReached}
              />
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <BusinessTeamsTable
          initialTeams={data.teams}
          isOrgView={data.isOrgView}
        />
      </CardContent>
    </Card>
  );
}

async function ProfilePageContent() {
  const data = await getProfilePageData();

  if (isProfileError(data)) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Alert
          variant="destructive"
          className="rounded-[20px] border-destructive/30 bg-destructive/5"
        >
          <AlertCircle aria-hidden />
          <AlertTitle>Unable to load profile</AlertTitle>
          <AlertDescription>{data.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Profile
        </h1>
        <p className="mt-2 text-sm text-content-body">
          View your account details and update how your name appears in
          ReplyCleverly.
        </p>
      </div>

      <ProfileForm
        email={data.email}
        displayName={data.displayName}
        mobile={data.mobile}
      />

      <BusinessOverviewSection />
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<ProfilePageSkeleton />}>
      <ProfilePageContent />
    </Suspense>
  );
}
