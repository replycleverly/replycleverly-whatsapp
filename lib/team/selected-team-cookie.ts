export const RC_SELECTED_TEAM_COOKIE = "rc_selected_team_id";
export const RC_SELECTED_TEAM_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function buildSelectedTeamCookieValue(teamId: string): string {
  return `${RC_SELECTED_TEAM_COOKIE}=${encodeURIComponent(teamId)}; path=/; max-age=${RC_SELECTED_TEAM_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
}

export function buildClearSelectedTeamCookieValue(): string {
  return `${RC_SELECTED_TEAM_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

export function readSelectedTeamCookieFromDocument(): string | null {
  if (typeof document === "undefined") {
    return null;
  }

  const match = document.cookie.match(
    new RegExp(`(?:^|; )${RC_SELECTED_TEAM_COOKIE}=([^;]*)`),
  );

  if (!match?.[1]) {
    return null;
  }

  const value = decodeURIComponent(match[1]).trim();
  return value.length > 0 ? value : null;
}

export function setSelectedTeamCookie(teamId: string): void {
  if (typeof document === "undefined") {
    return;
  }

  document.cookie = buildSelectedTeamCookieValue(teamId);
}

export function clearSelectedTeamCookie(): void {
  if (typeof document === "undefined") {
    return;
  }

  document.cookie = buildClearSelectedTeamCookieValue();
}
