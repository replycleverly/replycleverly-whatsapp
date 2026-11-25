/**
 * The agent's declared availability, as they pick it in the header control.
 *
 *   AVAILABLE — routable
 *   AWAY      — short break, back shortly
 *   OFFLINE   — left the workspace; the dashboard may still be open
 *
 * AWAY and OFFLINE are equally non-routable — the difference is what teammates
 * and managers read on the roster, not who gets the next chat. The enum also
 * carries BUSY, which predates this and is never written here; it renders as
 * AWAY wherever it turns up.
 */
export type AgentAvailability = "AVAILABLE" | "AWAY" | "OFFLINE";

/** Values the enum holds but the dashboard never writes, mapped for display. */
export function normalizeAvailability(
  value: string | null | undefined,
): AgentAvailability {
  if (value === "AVAILABLE" || value === "AWAY" || value === "OFFLINE") {
    return value;
  }
  // BUSY (worker-era) and anything unrecognised read as a break.
  return "AWAY";
}

export type LiveAgentRow = {
  /** The member's user id (memberships are keyed by user + team). */
  memberId: string;
  /** user_profile id — also used as the conversation assignedAgentId */
  agentId: string;
  displayName: string | null;
  email: string;
  /** Tenant admin rank (user_profile.is_admin). */
  isAdmin: boolean;
  /** Org owner (organizations.owner_id). */
  isOwner: boolean;
  isSelf: boolean;
  /** Agent duty: user_profile.agent_role is non-null (the Make/Remove toggle). */
  isActive: boolean;
  /** Whether the agent's login is blocked (Supabase auth banned). */
  isBlocked: boolean;
  /** Derived display status for the UI badge. */
  status: LiveAgentStatus;
  /**
   * The agent's DECLARED availability preference
   * (user_profile.agent_availability_status === 'AVAILABLE'), not socket
   * liveness — true connectedness is owned by the chat worker's TeamPresence
   * DO and is not read on this page.
   */
  isAvailable: boolean;
  activeChats: number;
  lastSeenAt: string | null;
  /**
   * Whether the viewer may remove this person from the business (delete the
   * user_team_assignments row). Resolved server-side from the MEMBERS
   * permission plus the rank rules — live_agent.manage is not enough, because
   * removal ends their membership of the team, not just their agent duty.
   */
  canRemove: boolean;
};

/** Derived display status shown as a badge in the UI. */
export type LiveAgentStatus =
  | "available"
  | "away"
  | "offline"
  | "disabled"
  | "blocked";

export type LiveAgentsPageData = {
  teamId: string;
  teamName: string;
  agents: LiveAgentRow[];
  canManage: boolean;
  /** Whether the viewer is the org owner (may manage admin accounts). */
  viewerIsOwner: boolean;
  /** The viewer's own user_profile id — the target of the self-duty toggle. */
  viewerId: string;
  /**
   * Whether the viewer holds agent duty for this team. `agents` lists agents
   * only, so a viewer without duty is absent from it entirely — this is what
   * tells the page to offer them the self-enrol action instead.
   */
  viewerIsAgent: boolean;
  /**
   * Business-wide switch for the waiting-customer alert sound
   * (teams.agent_runtime_config.queueAlertSoundEnabled). Defaults on.
   */
  queueAlertSoundEnabled: boolean;
  /**
   * Whether the viewer may create a new agent. Creating an account is a
   * MEMBERS action (members.manage, ORG-level only) — the Live Agents
   * permission never grants it, or it would be a backdoor into account
   * creation for anyone who can manage the roster.
   */
  canAddAgents: boolean;
};

export type LiveAgentsPageError = {
  message: string;
  denied?: boolean;
};

export type LiveAgentMutationResult = {
  error?: string;
  success?: string;
};

