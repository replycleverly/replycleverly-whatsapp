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

// Same blue / orange pair as the agent chart: colour-blind separable and
// >= 3:1 on both the light and dark card.
const chartConfig = {
  inbound: {
    label: "Customer messages",
    theme: { light: "#2563eb", dark: "#3b82f6" },
  },
  outbound: {
    label: "Replies",
    theme: { light: "#ea580c", dark: "#ea580c" },
  },
} satisfies ChartConfig;

export type ChannelMessagesDatum = {
  key: string;
  label: string;
  inbound: number;
  outbound: number;
};

/**
 * One column per channel: its message count, stacked into what customers
 * sent and what the business (agents + AI) replied, with the total on top.
 */
export function ChannelMessagesChart({
  data,
}: {
  data: ChannelMessagesDatum[];
}) {
  const rows = data.map((d) => ({ ...d, total: d.inbound + d.outbound }));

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
          dataKey="inbound"
          stackId="messages"
          fill="var(--color-inbound)"
          stroke="var(--card)"
          strokeWidth={1}
          maxBarSize={56}
        />
        <Bar
          dataKey="outbound"
          stackId="messages"
          fill="var(--color-outbound)"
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
