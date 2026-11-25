export type TeamSummary = {
  id: string;
  name: string;
};

export type DashboardTeamState = {
  teams: TeamSummary[];
  initialSelectedTeamId: string | null;
  showTeamSelector: boolean;
  isOrgLevel: boolean;
};
