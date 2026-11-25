import "server-only";

import { cookies } from "next/headers";

import { RC_THEME_COOKIE } from "./theme-cookie";
import { isThemeMode, type ThemeMode } from "./types";

export async function getServerThemeCookie(): Promise<ThemeMode | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(RC_THEME_COOKIE)?.value;

  if (!isThemeMode(value)) {
    return null;
  }

  return value;
}

export async function getInitialThemeForDocument(): Promise<ThemeMode> {
  return (await getServerThemeCookie()) ?? "system";
}
