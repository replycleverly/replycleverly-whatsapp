"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";

import { createClient } from "@/lib/supabase/client";
import {
  clearThemeCookie,
  RC_THEME_METADATA_KEY,
  readThemeCookieFromDocument,
} from "@/lib/theme/theme-cookie";
import { parseThemeMode } from "@/lib/theme/types";

export function ThemeInitializer() {
  const { setTheme } = useTheme();
  // Run the sync exactly once per page load. next-themes' setTheme changes
  // identity whenever the theme changes, so without this guard the effect
  // re-runs right after the user picks a theme and stomps their fresh choice
  // with the STALE metadata value (the updateUser call is still in flight) —
  // making theme changes appear to only apply after a reload.
  const initialized = useRef(false);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    let cancelled = false;

    async function initializeTheme() {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled) {
        return;
      }

      if (user) {
        const metadataTheme = parseThemeMode(
          user.user_metadata?.[RC_THEME_METADATA_KEY],
          "system",
        );
        const cookieTheme = readThemeCookieFromDocument();

        if (user.user_metadata?.[RC_THEME_METADATA_KEY]) {
          setTheme(metadataTheme);
        } else if (cookieTheme) {
          setTheme(cookieTheme);
          await supabase.auth.updateUser({
            data: { [RC_THEME_METADATA_KEY]: cookieTheme },
          });
          clearThemeCookie();
        } else {
          setTheme("system");
        }
      } else {
        const cookieTheme = readThemeCookieFromDocument();
        setTheme(cookieTheme ?? "system");
      }
    }

    void initializeTheme();

    return () => {
      cancelled = true;
    };
  }, [setTheme]);

  return null;
}
