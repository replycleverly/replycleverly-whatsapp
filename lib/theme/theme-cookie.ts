import type { ThemeMode } from "./types";

export const RC_THEME_COOKIE = "rc_theme";
export const RC_THEME_METADATA_KEY = "theme";
export const RC_THEME_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function buildThemeCookieValue(theme: ThemeMode): string {
  return `${RC_THEME_COOKIE}=${encodeURIComponent(theme)}; path=/; max-age=${RC_THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
}

export function buildClearThemeCookieValue(): string {
  return `${RC_THEME_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

export function readThemeCookieFromDocument(): ThemeMode | null {
  if (typeof document === "undefined") {
    return null;
  }

  const match = document.cookie.match(
    new RegExp(`(?:^|; )${RC_THEME_COOKIE}=([^;]*)`),
  );

  if (!match?.[1]) {
    return null;
  }

  const value = decodeURIComponent(match[1]);
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }

  return null;
}

export function setThemeCookie(theme: ThemeMode): void {
  if (typeof document === "undefined") {
    return;
  }

  document.cookie = buildThemeCookieValue(theme);
}

export function clearThemeCookie(): void {
  if (typeof document === "undefined") {
    return;
  }

  document.cookie = buildClearThemeCookieValue();
}
