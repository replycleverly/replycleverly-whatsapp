"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
import type { ConversationsByAgentRow } from "@/lib/reports/queries";

// Blue / orange: validated for colour-blind separation and >= 3:1 contrast on
// both the light card and the dark (--bg-elevated) card.
const chartConfig = {
  attended: {
    label: "Attended",
    theme: { light: "#2563eb", dark: "#3b82f6" },
  },
  unattended: {
    label: "Unattended",
    theme: { light: "#ea580c", dark: "#ea580c" },
  },
} satisfies ChartConfig;

const MAX_LABEL_CHARS = 16;

/**
 * Single-line x-axis label. Long names would run into the neighbouring
 * column, so truncate instead — the full name is in the tooltip and the
 * table below.
 */
function AgentTick({
  x,
  y,
  payload,
}: {
  x?: number;
  y?: number;
  payload?: { value: string };
}) {
  const name = payload?.value ?? "";
  const label =
    name.length > MAX_LABEL_CHARS
      ? `${name.slice(0, MAX_LABEL_CHARS - 1)}…`
      : name;
  return (
    <text
      x={x}
      y={y}
      dy={12}
      textAnchor="middle"
      className="fill-muted-foreground"
      fontSize={12}
    >
      <title>{name}</title>
      {label}
    </text>
  );
}

/**
 * One column per agent: the agent's open conversations, stacked into
 * attended and unattended, with the open total on top. Columns keep the
 * report's order (most open first, Unassigned last).
 */
export function AgentConversationsChart({
  rows,
}: {
  rows: ConversationsByAgentRow[];
}) {
  const data = rows.map((row) => ({
    agentKey: row.agentKey,
    name: row.name,
    attended: Math.max(row.open - row.unattended, 0),
    unattended: row.unattended,
    open: row.open,
  }));

  if (data.every((d) => d.open === 0)) {
    return (
      <p className="text-sm text-muted-foreground">
        No open conversations started in this period.
      </p>
    );
  }

  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
      <BarChart data={data} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="name"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          interval={0}
          tick={<AgentTick />}
        />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip
          cursor={{ fillOpacity: 0.5 }}
          content={<ChartTooltipContent indicator="dot" />}
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="attended"
          stackId="open"
          fill="var(--color-attended)"
          maxBarSize={56}
        >
          {/* Round the top only when this segment ends the column. */}
          {data.map((d) => (
            // Cell's props are typed as plain SVG props, but Recharts spreads
            // them onto the bar's Rectangle, which accepts per-corner radii.
            <Cell
              key={d.agentKey}
              {...({ radius: d.unattended > 0 ? 0 : [4, 4, 0, 0] } as object)}
            />
          ))}
        </Bar>
        <Bar
          dataKey="unattended"
          stackId="open"
          fill="var(--color-unattended)"
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
        >
          <LabelList
            dataKey="open"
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
