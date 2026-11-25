"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const chartConfig = {
  count: {
    label: "Conversations",
    theme: { light: "#2563eb", dark: "#3b82f6" },
  },
} satisfies ChartConfig;

export type ConversationsTrendDatum = {
  /** Short axis label, e.g. "Sep 18". */
  label: string;
  /** Full label for the tooltip, e.g. "Thu, Sep 18, 2026". */
  fullLabel: string;
  count: number;
};

function fullLabelOf(payload: unknown): string | undefined {
  if (!Array.isArray(payload)) return undefined;
  return (payload[0]?.payload as ConversationsTrendDatum | undefined)
    ?.fullLabel;
}

/** New conversations per day across the selected window, oldest → newest. */
export function ConversationsTrendChart({
  data,
}: {
  data: ConversationsTrendDatum[];
}) {
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[240px] w-full">
      <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="label"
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
              labelFormatter={(_, payload) => fullLabelOf(payload)}
            />
          }
        />
        <Bar
          dataKey="count"
          fill="var(--color-count)"
          radius={[4, 4, 0, 0]}
          maxBarSize={32}
        />
      </BarChart>
    </ChartContainer>
  );
}
