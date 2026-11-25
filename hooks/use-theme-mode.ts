"use client";

import { useCallback, useState } from "react";
import { useTheme } from "next-themes";

import { createClient } from "@/lib/supabase/client";
import {
  clearThemeCookie,
  RC_THEME_METADATA_KEY,
  setThemeCookie,
} from "@/lib/theme/theme-cookie";
import { parseThemeMode, type ThemeMode } from "@/lib/theme/types";

type UseThemeModeResult = {
  themeMode: ThemeMode;
  resolvedTheme: "light" | "dark" | undefined;
  isSaving: boolean;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
};

export function useThemeMode(): UseThemeModeResult {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [isSaving, setIsSaving] = useState(false);

  const setThemeMode = useCallback(
    async (mode: ThemeMode) => {
      setIsSaving(true);
      setTheme(mode);

      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (user) {
          const { error } = await supabase.auth.updateUser({
            data: { [RC_THEME_METADATA_KEY]: mode },
          });

          if (error) {
            throw error;
          }

          clearThemeCookie();
        } else {
          setThemeCookie(mode);
        }
      } finally {
        setIsSaving(false);
      }
    },
    [setTheme],
  );

  return {
    themeMode: parseThemeMode(theme, "system"),
    resolvedTheme:
      resolvedTheme === "light" || resolvedTheme === "dark"
        ? resolvedTheme
        : undefined,
    isSaving,
    setThemeMode,
  };
}
