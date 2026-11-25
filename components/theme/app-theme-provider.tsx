"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

import { ThemeInitializer } from "@/components/theme/theme-initializer";
import type { ThemeMode } from "@/lib/theme/types";

type AppThemeProviderProps = {
  children: React.ReactNode;
  initialTheme: ThemeMode;
};

export function AppThemeProvider({
  children,
  initialTheme,
}: AppThemeProviderProps) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme={initialTheme}
      enableSystem
      disableTransitionOnChange
      storageKey="rc-theme-ui-cache"
    >
      <ThemeInitializer />
      {children}
    </NextThemesProvider>
  );
}
