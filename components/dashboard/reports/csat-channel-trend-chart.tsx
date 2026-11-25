"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { CsatReport } from "@/lib/reports/queries";

// Same categorical palette as the Channel report, so a channel keeps its colour.
const PALETTE = [
  "#2563eb",
  "#ea580c",
  "#16a34a",
  "#9333ea",
  "#0891b2",
  "#ca8a04",
  "#db2777",
  "#64748b",
];

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Daily average CSAT score, one bar per channel, grouped by day. A channel with
 * no ratings on a day simply has no bar there.
 */
export function CsatChannelTrendChart({
  channels,
  trend,
}: {
  channels: { key: string; label: string }[];
  trend: CsatReport["trend"];
}) {
  const config = Object.fromEntries(
    channels.map((c, i) => [
      c.key,
      { label: c.label, color: PALETTE[i % PALETTE.length] },
    ]),
  ) satisfies ChartConfig;

  return (
    <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
      <BarChart
        data={trend}
        margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="day"
          tickFormatter={shortDay}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={16}
        />
        <YAxis
          domain={[0, 5]}
          ticks={[0, 1, 2, 3, 4, 5]}
          tickLine={false}
          axisLine={false}
          width={40}
        />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(value) => shortDay(String(value))}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {channels.map((c) => (
          <Bar
            key={c.key}
            dataKey={c.key}
            fill={`var(--color-${c.key})`}
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
