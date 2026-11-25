"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Resets scroll to the top whenever the dashboard route changes, so every page
 * opens from the top instead of inheriting the previous page's scroll position.
 * Scrolls both the main content container (id="dashboard-main") and the window.
 */
export function ScrollReset() {
  const pathname = usePathname();
  useEffect(() => {
    const main = document.getElementById("dashboard-main");
    if (main) main.scrollTo({ top: 0, left: 0 });
    window.scrollTo({ top: 0, left: 0 });
  }, [pathname]);
  return null;
}
