"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { setSelectedTeamCookie } from "@/lib/team/selected-team-cookie";
import type { TeamSummary } from "@/lib/team/types";

type SelectedTeamContextValue = {
  selectedTeamId: string | null;
  selectedTeam: TeamSummary | null;
  teams: TeamSummary[];
  showTeamSelector: boolean;
  isOrgLevel: boolean;
  setSelectedTeam: (teamId: string) => void;
};

const SelectedTeamContext = createContext<SelectedTeamContextValue | null>(null);

export { SelectedTeamContext };

type SelectedTeamProviderProps = {
  children: ReactNode;
  teams: TeamSummary[];
  initialSelectedTeamId: string | null;
  showTeamSelector: boolean;
  isOrgLevel: boolean;
};

export function SelectedTeamProvider({
  children,
  teams,
  initialSelectedTeamId,
  showTeamSelector,
  isOrgLevel,
}: SelectedTeamProviderProps) {
  const [selectedTeamId, setSelectedTeamIdState] = useState<string | null>(
    initialSelectedTeamId,
  );

  const selectedTeam = useMemo(
    () => teams.find((team) => team.id === selectedTeamId) ?? null,
    [teams, selectedTeamId],
  );

  const setSelectedTeam = useCallback(
    (teamId: string) => {
      if (!isOrgLevel) {
        return;
      }

      const team = teams.find((entry) => entry.id === teamId);
      if (!team) {
        return;
      }

      setSelectedTeamIdState(teamId);
      setSelectedTeamCookie(teamId);
    },
    [isOrgLevel, teams],
  );

  const value = useMemo(
    () => ({
      selectedTeamId,
      selectedTeam,
      teams,
      showTeamSelector,
      isOrgLevel,
      setSelectedTeam,
    }),
    [
      selectedTeamId,
      selectedTeam,
      teams,
      showTeamSelector,
      isOrgLevel,
      setSelectedTeam,
    ],
  );

  return (
    <SelectedTeamContext.Provider value={value}>
      {children}
    </SelectedTeamContext.Provider>
  );
}

export function useSelectedTeam(): SelectedTeamContextValue {
  const context = useContext(SelectedTeamContext);
  if (!context) {
    throw new Error("useSelectedTeam must be used within SelectedTeamProvider.");
  }

  return context;
}
