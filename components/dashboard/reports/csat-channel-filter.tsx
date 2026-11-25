"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL = "all";

/**
 * Channel picker for the CSAT report. The choice lives in `?channel=` so the
 * server filters the numbers and the Excel export matches what is on screen.
 */
export function CsatChannelFilter({
  value,
  channels,
}: {
  /** The active channel key, or null for all channels. */
  value: string | null;
  channels: { key: string; label: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function onChange(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (next === ALL) params.delete("channel");
    else params.set("channel", next);
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  }

  return (
    <Select value={value ?? ALL} onValueChange={onChange} disabled={pending}>
      <SelectTrigger
        className="h-[38px] w-[170px] rounded-[10px]"
        aria-label="Filter by channel"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All channels</SelectItem>
        {channels.map((c) => (
          <SelectItem key={c.key} value={c.key}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
