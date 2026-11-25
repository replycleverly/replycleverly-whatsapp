"use client";

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";

import { SelectedTeamContext } from "@/contexts/selected-team-context";

export type AuthSessionState = {
  isAuthenticated: boolean;
  accessToken: string;
  agentId: string;
  email: string;
  displayName: string | null;
  orgId: string | null;
  /**
   * Teams this user may hold a presence websocket for. Empty when they are
   * not a live agent — see getPresenceEligibleTeamIds.
   */
  agentTeamIds: string[];
};

export type AuthSessionContextValue = AuthSessionState & {
  /** Active team id from the team selector (assignments-driven for
   *  team-level users, all org teams for org-level users). */
  teamId: string | null;
  /**
   * Whether this user takes live chats for the ACTIVE team, and so has a
   * presence socket to open. False for everyone else — an owner or admin who
   * never enrolled as an agent, a member who only reads the inbox, or an
   * agent looking at a team they do not serve.
   */
  isPresenceAgent: boolean;
};

const AuthSessionContext = createContext<AuthSessionState | null>(null);

type AuthSessionProviderProps = {
  children: ReactNode;
  session: AuthSessionState;
};

export function AuthSessionProvider({
  children,
  session,
}: AuthSessionProviderProps) {
  const value = useMemo(() => session, [session]);

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionContextValue {
  const auth = useContext(AuthSessionContext);
  if (!auth) {
    throw new Error("useAuthSession must be used within AuthSessionProvider.");
  }

  const selectedTeam = useContext(SelectedTeamContext);
  const teamId = selectedTeam?.selectedTeamId ?? null;

  return {
    ...auth,
    teamId,
    isPresenceAgent: teamId !== null && auth.agentTeamIds.includes(teamId),
  };
}
