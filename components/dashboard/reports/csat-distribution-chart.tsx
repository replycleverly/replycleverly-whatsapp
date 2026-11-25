"use client";

import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const chartConfig = {
  count: { label: "Ratings", theme: { light: "#2563eb", dark: "#3b82f6" } },
} satisfies ChartConfig;

/**
 * One column per CSAT score, 1★ → 5★ left to right, with the count on top.
 * Every score is always shown (zeros included) so the axis stays put.
 */
export function CsatDistributionChart({
  distribution,
}: {
  distribution: { score: number; count: number }[];
}) {
  const data = [...distribution]
    .sort((a, b) => a.score - b.score)
    .map((d) => ({ label: `${d.score}★`, count: d.count }));

  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[260px] w-full">
      <BarChart data={data} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={<ChartTooltipContent indicator="dot" />}
        />
        <Bar
          dataKey="count"
          fill="var(--color-count)"
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
        >
          <LabelList
            dataKey="count"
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
