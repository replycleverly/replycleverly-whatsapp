"use client";

import { useEffect, useState } from "react";

const FORMAT: Intl.DateTimeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
};

/**
 * A payment's completion time: UTC (what the gateway reports, stable for
 * support) plus the viewer's own local time. The local line is computed in the
 * browser — the page is server-rendered, where "local" would be the server's
 * zone — so it appears after mount rather than risking a hydration mismatch.
 */
export function CompletedAt({ iso }: { iso: string }) {
  const [local, setLocal] = useState<string | null>(null);

  useEffect(() => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setLocal(
      `${date.toLocaleString("en-GB", FORMAT)}${zone ? ` (${zone.replace(/_/g, " ")})` : ""}`,
    );
  }, [iso]);

  const utc = `${new Date(iso).toLocaleString("en-GB", { ...FORMAT, timeZone: "UTC" })} UTC`;

  return (
    <span className="flex flex-col items-end gap-0.5">
      {local ? <span>{local}</span> : null}
      <span className={local ? "text-xs text-muted-foreground" : undefined}>
        {utc}
      </span>
    </span>
  );
}
