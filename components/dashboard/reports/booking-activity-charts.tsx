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

export type BookingChartDatum = {
  /** Stable key (period start or person/resource key). */
  key: string;
  /** Short axis label. */
  label: string;
  /** Full label for the tooltip. */
  fullLabel: string;
  booked: number;
  cancelled: number;
  rescheduled: number;
};

// Fixed order, same hue per event type everywhere on the page.
const chartConfig = {
  booked: { label: "Bookings", theme: { light: "#2a78d6", dark: "#3987e5" } },
  cancelled: { label: "Cancellations", theme: { light: "#eb6834", dark: "#d95926" } },
  rescheduled: { label: "Reschedules", theme: { light: "#1baf7a", dark: "#199e70" } },
} satisfies ChartConfig;

const SERIES = ["booked", "cancelled", "rescheduled"] as const;

function fullLabelOf(payload: unknown): string | undefined {
  if (!Array.isArray(payload)) return undefined;
  return (payload[0]?.payload as BookingChartDatum | undefined)?.fullLabel;
}

// Called as a function, not rendered as a component: recharts 2 only finds
// <Bar> elements that are direct children of the chart. With `withTotal`,
// the top segment carries each column's total above it.
function renderBars({ withTotal = false }: { withTotal?: boolean } = {}) {
  return SERIES.map((series, index) => {
    const last = index === SERIES.length - 1;
    return (
      <Bar
        key={series}
        dataKey={series}
        stackId="events"
        fill={`var(--color-${series})`}
        stroke="var(--card)"
        strokeWidth={1}
        radius={last ? [4, 4, 0, 0] : [0, 0, 0, 0]}
        maxBarSize={withTotal ? 56 : 32}
      >
        {last && withTotal ? (
          <LabelList
            dataKey="total"
            position="top"
            offset={6}
            className="fill-muted-foreground"
            fontSize={12}
          />
        ) : null}
      </Bar>
    );
  });
}

/** Bookings, cancellations and reschedules stacked per period, oldest → newest. */
export function BookingTrendChart({ data }: { data: BookingChartDatum[] }) {
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[260px] w-full">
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
            <ChartTooltipContent labelFormatter={(_, payload) => fullLabelOf(payload)} />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {renderBars()}
      </BarChart>
    </ChartContainer>
  );
}

const MAX_NAME_CHARS = 16;

/** One column per team member or resource, busiest first, total on top. */
export function BookingByNameChart({ data }: { data: BookingChartDatum[] }) {
  const withTotals = data.map((d) => ({
    ...d,
    total: d.booked + d.cancelled + d.rescheduled,
  }));
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
      <BarChart data={withTotals} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          interval={0}
          // Full name is in the tooltip and the table below.
          tickFormatter={(value: string) =>
            value.length > MAX_NAME_CHARS
              ? `${value.slice(0, MAX_NAME_CHARS - 1)}…`
              : value
          }
        />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={
            <ChartTooltipContent labelFormatter={(_, payload) => fullLabelOf(payload)} />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {renderBars({ withTotal: true })}
      </BarChart>
    </ChartContainer>
  );
}
