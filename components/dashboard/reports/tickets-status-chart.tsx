"use client";

import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const chartConfig = {
  tickets: { label: "Tickets", theme: { light: "#2563eb", dark: "#3b82f6" } },
} satisfies ChartConfig;

// Lifecycle order, so the columns read left to right the way a ticket moves.
const STATUSES = [
  { status: "OPEN", label: "Open" },
  { status: "PENDING", label: "Pending" },
  { status: "RESOLVED", label: "Resolved" },
  { status: "CLOSED", label: "Closed" },
] as const;

/**
 * One column per ticket status. Every status is always shown (zeros
 * included) so the axis doesn't shift between date ranges.
 */
export function TicketsStatusChart({
  rows,
}: {
  rows: { status: string; value: number }[];
}) {
  const byStatus = new Map(rows.map((r) => [r.status, r.value]));
  const data = STATUSES.map(({ status, label }) => ({
    status,
    label,
    tickets: byStatus.get(status) ?? 0,
  }));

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
          dataKey="tickets"
          fill="var(--color-tickets)"
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
        >
          <LabelList
            dataKey="tickets"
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
