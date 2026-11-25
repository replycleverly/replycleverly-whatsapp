export type ThemeMode = "light" | "dark" | "system";

export const THEME_MODES = ["light", "dark", "system"] as const satisfies readonly ThemeMode[];

export function isThemeMode(value: unknown): value is ThemeMode {
  return (
    typeof value === "string" &&
    (THEME_MODES as readonly string[]).includes(value)
  );
}

export function parseThemeMode(
  value: unknown,
  fallback: ThemeMode = "system",
): ThemeMode {
  return isThemeMode(value) ? value : fallback;
}

export function resolveThemeMode(
  mode: ThemeMode,
  prefersDark: boolean,
): "light" | "dark" {
  if (mode === "system") {
    return prefersDark ? "dark" : "light";
  }

  return mode;
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}
