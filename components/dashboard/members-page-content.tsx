"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Building2, ShieldOff } from "lucide-react";

import { TeamMembersTab } from "@/components/dashboard/business-detail/team-members-tab";
import { MembersPageSkeleton } from "@/components/dashboard/members-page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { fetchTeamMembersPageData } from "@/lib/business/team-detail/actions";
import type {
  TeamMembersPageData,
  TeamMembersPageError,
} from "@/lib/business/team-detail/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";

function isMembersPageError(
  data: TeamMembersPageData | TeamMembersPageError,
): data is TeamMembersPageError {
  return "message" in data && !("teamId" in data);
}

export function MembersPageContent() {
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<TeamMembersPageData | null>(null);
  const [error, setError] = useState<TeamMembersPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [memberQuery, setMemberQuery] = useState({
    search: "",
    page: 1,
    userLevel: "" as "" | "ORG" | "TEAM",
    filterTeamId: "",
  });
  // Fetches can resolve out of order (typing + filter changes); only the
  // latest request may write state.
  const requestSeq = useRef(0);

  const loadMembers = useCallback(
    async (
      teamId: string,
      query: {
        search: string;
        page: number;
        userLevel: "" | "ORG" | "TEAM";
        filterTeamId: string;
      },
    ) => {
      const seq = ++requestSeq.current;
      setError(null);

      const result = await fetchTeamMembersPageData(teamId, {
        search: query.search,
        page: query.page,
        userLevel: query.userLevel || undefined,
        filterTeamId: query.filterTeamId || undefined,
      });

      if (seq !== requestSeq.current) {
        return;
      }

      if (isMembersPageError(result)) {
        setData(null);
        setError(result);
      } else {
        setData(result);
        setError(null);
      }

      setIsLoading(false);
    },
    [],
  );

  useEffect(() => {
    if (!selectedTeamId) {
      setData(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    void loadMembers(selectedTeamId, memberQuery);
  }, [selectedTeamId, memberQuery, loadMembers]);

  // Reset search/filters/page when switching teams.
  useEffect(() => {
    setIsLoading(true);
    setMemberQuery({ search: "", page: 1, userLevel: "", filterTeamId: "" });
  }, [selectedTeamId]);

  if (!selectedTeamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            Team members
          </h1>
          <p className="mt-2 text-sm text-content-body">
            Manage team members and their access for the selected business.
          </p>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            No team selected
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Select a business from the header to view and manage its team.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <MembersPageSkeleton />;
  }

  if (error) {
    const isDenied = Boolean(error.denied);

    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            Team members
          </h1>
          <p className="mt-2 text-sm text-content-body">
            {selectedTeam?.name
              ? `Manage the team for ${selectedTeam.name}.`
              : "Manage the team for the selected business."}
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
            {isDenied ? "Access denied" : "Unable to load team members"}
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            {error.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!data) {
    return <MembersPageSkeleton />;
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Team members
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Manage team members and their access for {data.teamName}.
        </p>
      </div>

      <TeamMembersTab
        key={data.teamId}
        teamId={data.teamId}
        members={data.members}
        canEdit={data.canEdit}
        canAddMembers={data.canAddMembers}
        canAssignTeamAdmin={data.canAssignTeamAdmin}
        onMembersChange={() => void loadMembers(data.teamId, memberQuery)}
        teams={data.teams}
        permissionCatalog={data.permissionCatalog}
        viewerIsOrgLevel={data.viewerIsOrgLevel}
        query={{
          search: data.search,
          page: data.page,
          pageSize: data.pageSize,
          total: data.totalMembers,
          userLevel: data.userLevel ?? "",
          filterTeamId: data.filterTeamId ?? "",
        }}
        onQueryChange={(next) => setMemberQuery(next)}
      />
    </div>
  );
}
