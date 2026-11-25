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
import type { LabelReportRow } from "@/lib/reports/queries";

// Status hues rather than each label's own colour: tenants pick label colours
// freely, so two labels (or a label and a status) could otherwise collide.
const chartConfig = {
  open: { label: "Open", theme: { light: "#2563eb", dark: "#3b82f6" } },
  resolved: { label: "Resolved", theme: { light: "#059669", dark: "#10b981" } },
  other: { label: "Other", theme: { light: "#94a3b8", dark: "#64748b" } },
} satisfies ChartConfig;

const SERIES = ["open", "resolved", "other"] as const;

const MAX_NAME_CHARS = 16;

/**
 * One column per label: the conversations carrying it, stacked by status
 * (open, resolved, anything else), with the total on top. Columns keep the
 * report's order (busiest first). Every label is always drawn, zeros
 * included, so the axis stays put when a period is quiet.
 */
export function LabelConversationsChart({ rows }: { rows: LabelReportRow[] }) {
  const data = rows.map((row) => ({
    id: row.id,
    name: row.name,
    open: row.open,
    resolved: row.resolved,
    other: Math.max(row.total - row.open - row.resolved, 0),
    total: row.total,
  }));

  const empty = data.every((d) => d.total === 0);

  return (
    <div className="flex flex-col gap-2">
      <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
        <BarChart data={data} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="name"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            interval={0}
            // Full name is in the tooltip.
            tickFormatter={(value: string) =>
              value.length > MAX_NAME_CHARS
                ? `${value.slice(0, MAX_NAME_CHARS - 1)}…`
                : value
            }
          />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip
            cursor={{ fillOpacity: 0.5 }}
            content={<ChartTooltipContent indicator="dot" />}
          />
          <ChartLegend content={<ChartLegendContent />} />
          {SERIES.map((series, index) => {
            const last = index === SERIES.length - 1;
            return (
              <Bar
                key={series}
                dataKey={series}
                stackId="labels"
                fill={`var(--color-${series})`}
                stroke="var(--card)"
                strokeWidth={1}
                radius={last ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                maxBarSize={56}
              >
                {last ? (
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
          })}
        </BarChart>
      </ChartContainer>
      {empty ? (
        <p className="text-sm text-muted-foreground">
          No labelled conversations started in this period.
        </p>
      ) : null}
    </div>
  );
}
