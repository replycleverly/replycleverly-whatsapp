"use client";

import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

// Green for helpful (matches the page's 👍 figures) against orange rather
// than red, so the pair stays separable for red/green colour-blind viewers.
const chartConfig = {
  up: { label: "Helpful", theme: { light: "#059669", dark: "#10b981" } },
  down: { label: "Not helpful", theme: { light: "#ea580c", dark: "#ea580c" } },
} satisfies ChartConfig;

/**
 * One column per channel: its rated replies, stacked into helpful and not
 * helpful, with the total on top.
 */
export function FeedbackChannelChart({
  rows,
}: {
  rows: { key: string; label: string; up: number; down: number; total: number }[];
}) {
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
      <BarChart data={rows} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={<ChartTooltipContent indicator="dot" />}
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="up"
          stackId="feedback"
          fill="var(--color-up)"
          stroke="var(--card)"
          strokeWidth={1}
          maxBarSize={56}
        />
        <Bar
          dataKey="down"
          stackId="feedback"
          fill="var(--color-down)"
          stroke="var(--card)"
          strokeWidth={1}
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
        >
          <LabelList
            dataKey="total"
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
