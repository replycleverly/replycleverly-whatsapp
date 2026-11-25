export type AgentGroupRow = {
  id: string;
  displayName: string;
  isActive: boolean;
  /** Routing criteria: conversation.channel values ([] = any channel). */
  channels: string[];
  /** Routing criteria: label ids — matches when the conversation carries at
   *  least one ([] = any label). No criteria at all = manual-only group. */
  labelIds: string[];
  /** Active memberships (may include people who are no longer agents). */
  memberCount: number;
  createdAt: string;
};

export type AgentGroupsPageData = {
  teamId: string;
  teamName: string;
  groups: AgentGroupRow[];
  /** Team labels selectable as routing criteria. */
  labels: Array<{ id: string; name: string; color: string }>;
  canManage: boolean;
};

export type AgentGroupsPageError = {
  message: string;
  denied?: boolean;
};

export type AgentGroupMutationResult = {
  error?: string;
  success?: string;
};

/** A candidate for group membership — a current agent of the team. */
export type AgentGroupCandidate = {
  userId: string;
  displayName: string | null;
  email: string;
};

export type AgentGroupMembersData = {
  groupId: string;
  groupName: string;
  /** Current agents of the team (enrolled or org-wide). */
  candidates: AgentGroupCandidate[];
  /** userIds with an active membership in the group. */
  activeMemberIds: string[];
  /** Active members who are no longer agents for this team (stale — they are
   *  excluded from routing already and get deactivated on save). */
  staleMemberCount: number;
};
