"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Building2, ShieldOff, Sparkles } from "lucide-react";
import { SsoTab } from "@/components/dashboard/business-detail/sso-tab";
import { SsoPageSkeleton } from "@/components/dashboard/sso-page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { fetchTeamSsoPageData } from "@/lib/business/team-detail/actions";
import { PLAN_PERMISSION_SSO } from "@/lib/business/team-detail/constants";
import type {
  TeamSsoPageData,
  TeamSsoPageError,
} from "@/lib/business/team-detail/types";
import { fetchPermissionGates } from "@/lib/plans/features";
import { useSelectedTeam } from "@/hooks/use-selected-team";

function isSsoPageError(
  data: TeamSsoPageData | TeamSsoPageError,
): data is TeamSsoPageError {
  return "message" in data && !("teamId" in data);
}

export function SsoPageContent() {
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<TeamSsoPageData | null>(null);
  const [error, setError] = useState<TeamSsoPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // Plan gating: SSO (SAML) is gated by the sso_saml_enabled permission code,
  // resolved from the current org's plan. Default to locked until it loads.
  const [ssoFeatureEnabled, setSsoFeatureEnabled] = useState(false);
  const [ssoMinPlanLabel, setSsoMinPlanLabel] = useState("");
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  const loadSso = useCallback(async (teamId: string) => {
    setIsLoading(true);
    setError(null);

    const result = await fetchTeamSsoPageData(teamId);

    if (isSsoPageError(result)) {
      setData(null);
      setError(result);
    } else {
      setData(result);
      setError(null);
    }

    setIsLoading(false);
  }, []);

  const loadPlan = useCallback(async () => {
    setIsLoadingPlan(true);
    const gates = await fetchPermissionGates([PLAN_PERMISSION_SSO]);
    setSsoFeatureEnabled(gates[PLAN_PERMISSION_SSO]?.enabled ?? false);
    setSsoMinPlanLabel(gates[PLAN_PERMISSION_SSO]?.minPlanLabel ?? "");
    setIsLoadingPlan(false);
  }, []);

  useEffect(() => {
    void loadPlan();
  }, [loadPlan]);

  useEffect(() => {
    if (!selectedTeamId) {
      setData(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    void loadSso(selectedTeamId);
  }, [selectedTeamId, loadSso]);

  // Plan gate takes priority: while resolving show the skeleton; when SSO is not
  // included on the current plan, render the locked Enterprise upgrade state.
  if (isLoadingPlan) {
    return <SsoPageSkeleton />;
  }

  if (!ssoFeatureEnabled) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            Single Sign-On
          </h1>
          <p className="mt-2 text-sm text-content-body">
            {selectedTeam?.name
              ? `Manage SSO for ${selectedTeam.name}.`
              : "Manage SSO for the selected business."}
          </p>
        </div>

        <Card className="dashboard-card">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="font-display text-lg font-bold text-foreground">
                  Single Sign-On (SAML)
                </CardTitle>
                <CardDescription className="text-muted-foreground">
                  Single Sign-On (SAML) is available on the{" "}
                  {ssoMinPlanLabel || "Enterprise"} plan.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <Alert className="rounded-[12px] border-border bg-surface-hover/60">
              <Sparkles className="size-4 text-foreground" aria-hidden />
              <AlertTitle className="text-foreground">
                Available on the {ssoMinPlanLabel || "Enterprise"} plan
              </AlertTitle>
              <AlertDescription className="text-muted-foreground">
                Configure SAML-based Single Sign-On for your team on the{" "}
                {ssoMinPlanLabel || "Enterprise"} plan. Upgrade to enable SSO.
              </AlertDescription>
              <div className="mt-3">
                <Button
                  asChild
                  className="h-10 rounded-[10px] dashboard-btn-primary"
                >
                  <Link href="/dashboard/settings/billing">Upgrade</Link>
                </Button>
              </div>
            </Alert>

            <div className="flex flex-col gap-3 rounded-[12px] border border-border bg-surface-hover/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-foreground">Enable SSO</p>
                <p className="text-sm text-muted-foreground">
                  Allow members to sign in with your identity provider.
                </p>
              </div>
              <Switch
                checked={false}
                disabled
                aria-label="Enable SSO toggle (locked)"
              />
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!selectedTeamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            Single Sign-On
          </h1>
          <p className="mt-2 text-sm text-content-body">
            Manage SSO for the selected business.
          </p>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            No team selected
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Select a business from the header to view and manage SSO settings.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <SsoPageSkeleton />;
  }

  if (error) {
    const isDenied = Boolean(error.denied);

    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            Single Sign-On
          </h1>
          <p className="mt-2 text-sm text-content-body">
            {selectedTeam?.name
              ? `Manage SSO for ${selectedTeam.name}.`
              : "Manage SSO for the selected business."}
          </p>
        </div>
        <Alert
          variant={isDenied ? "default" : "destructive"}
          className={
            isDenied
              ? "rounded-[20px] border-border bg-surface-hover"
              : "rounded-[20px] border-destructive/30 bg-destructive/5"
          }
        >
          {isDenied ? (
            <ShieldOff className="text-foreground" aria-hidden />
          ) : (
            <AlertCircle aria-hidden />
          )}
          <AlertTitle className="text-foreground">
            {isDenied ? "Access denied" : "Unable to load SSO settings"}
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            {error.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!data) {
    return <SsoPageSkeleton />;
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Single Sign-On
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Manage SSO for {data.teamName}.
        </p>
      </div>

      <SsoTab
        key={data.teamId}
        teamId={data.teamId}
        sso={data.sso}
        planSsoAllowed={data.planSsoAllowed}
        canEnableSso={data.canEnableSso}
        canMutateSso={data.canMutateSso}
        roleOptions={data.roleOptions}
      />
    </div>
  );
}
