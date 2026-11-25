"use client";

import { useEffect, useState } from "react";

/**
 * A timestamp rendered in the VIEWER's locale and timezone, without a
 * hydration mismatch.
 *
 * `toLocaleString()` resolves against whatever locale and timezone the runtime
 * has, and the server's are not the viewer's — the server renders
 * "15/08/2026, 12:32:03" (UTC, en-GB) where the browser renders
 * "8/15/2026, 12:32:03 PM". React compares the two and blows the whole subtree
 * away with "server rendered text didn't match the client".
 *
 * Fixing the format alone doesn't fix this: pinning a locale AND a timezone
 * makes the markup deterministic but shows every viewer the server's timezone,
 * which is worse than the bug. So this renders a stable ISO date server-side,
 * then swaps to the viewer's own formatting on mount. `suppressHydrationWarning`
 * covers the one frame where the two legitimately differ.
 *
 * Prefer this to a bare `toLocaleString()` anywhere a timestamp is server
 * rendered.
 */
export function LocalDateTime({
  value,
  options = { dateStyle: "medium", timeStyle: "short" },
  className,
}: {
  /** Date, ISO string, or epoch ms. Invalid values render nothing. */
  value: Date | string | number;
  /** Intl options; defaults to a medium date with a short time. */
  options?: Intl.DateTimeFormatOptions;
  className?: string;
}) {
  const date = value instanceof Date ? value : new Date(value);
  const valid = !Number.isNaN(date.getTime());

  // Locale formatting is deferred to the client, so the first paint (server and
  // hydration alike) uses the timezone-independent ISO date.
  const [localized, setLocalized] = useState<string | null>(null);

  useEffect(() => {
    if (!valid) return;
    setLocalized(date.toLocaleString(undefined, options));
    // Re-run on the instant and the requested format, not on the options object
    // identity — an inline literal would otherwise loop every render.
  }, [date.getTime(), JSON.stringify(options), valid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!valid) return null;

  return (
    <time
      dateTime={date.toISOString()}
      className={className}
      suppressHydrationWarning
    >
      {localized ?? date.toISOString().slice(0, 10)}
    </time>
  );
}
