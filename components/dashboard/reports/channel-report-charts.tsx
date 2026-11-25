"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { ChannelReport } from "@/lib/reports/channels";

// Categorical palette, colour-blind separable, readable on light and dark cards.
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

function configFor(channels: { key: string; label: string }[]): ChartConfig {
  return Object.fromEntries(
    channels.map((c, i) => [
      c.key,
      { label: c.label, color: PALETTE[i % PALETTE.length] },
    ]),
  );
}

/** Conversations per channel, one column each, count on top. */
export function ChannelVolumeChart({ rows }: { rows: ChannelReport["rows"] }) {
  const data = rows.map((r, i) => ({
    label: r.label,
    conversations: r.conversations,
    fill: PALETTE[i % PALETTE.length],
  }));
  const config = {
    conversations: { label: "Conversations" },
  } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
      <BarChart data={data} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={<ChartTooltipContent hideLabel indicator="dot" />}
        />
        <Bar dataKey="conversations" radius={[4, 4, 0, 0]} maxBarSize={56}>
          <LabelList
            dataKey="conversations"
            position="top"
            offset={6}
            className="fill-muted-foreground"
            fontSize={12}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Daily conversations, stacked by channel. */
export function ChannelTrendChart({
  channels,
  trend,
}: {
  channels: ChannelReport["trendChannels"];
  trend: ChannelReport["trend"];
}) {
  const config = configFor(channels);
  return (
    <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
      <BarChart data={trend} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="day"
          tickFormatter={shortDay}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={16}
        />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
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
        {channels.map((c, i) => (
          <Bar
            key={c.key}
            dataKey={c.key}
            stackId="day"
            fill={`var(--color-${c.key})`}
            stroke="var(--card)"
            strokeWidth={1}
            radius={i === channels.length - 1 ? [4, 4, 0, 0] : 0}
            maxBarSize={32}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
