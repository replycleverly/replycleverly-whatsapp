import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label,
  Pie,
  PieChart,
  ReferenceDot,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { Band } from "@/lib/questionnaires/analytics";

/** Chart colours: the same three for good / middle / bad everywhere. */
export const BAND_COLOR: Record<Band, string> = {
  hi: "var(--promoter)",
  mid: "var(--passive)",
  lo: "var(--detractor)",
};
export const TONE_COLOR = { good: "var(--promoter)", ok: "var(--passive)", bad: "var(--detractor)" } as const;
export const PALETTE = ["var(--brand)", "#16A34A", "#F59E0B", "#DC2626", "#7C3AED", "#0E8FA8", "#DB2777", "#64748B"];

const TICK = { fill: "var(--muted)", fontSize: 11 } as const;
// Inside `.rcx`, `--muted` is the text grey, not shadcn's faint background, so
// the chart's own hover highlight (`fill-muted`) would come out as a heavy grey
// slab. Pin it to a light wash of the ink colour in both themes.
const PLOT_HEIGHT =
  "h-[240px] w-full aspect-auto [&_.recharts-rectangle.recharts-tooltip-cursor]:!fill-[color-mix(in_srgb,var(--ink)_8%,transparent)]";

/** A half-circle gauge: `frac` is how far round the needle sits, 0 to 1. */
export function Gauge({
  frac,
  color,
  ends,
}: {
  frac: number;
  color: string;
  ends: [string, string, string];
}) {
  const f = Math.max(0, Math.min(1, frac));
  const data = [
    { name: "score", value: f, fill: color },
    { name: "rest", value: 1 - f, fill: "var(--surface-2)" },
  ];
  return (
    <div className="relative mx-auto h-[150px] w-full max-w-[300px]" role="img" aria-label="Score gauge">
      <ChartContainer config={{ score: { label: "Score", color } }} className="aspect-auto h-full w-full">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            startAngle={180}
            endAngle={0}
            cx="50%"
            cy={140}
            innerRadius={108}
            outerRadius={136}
            stroke="none"
            cornerRadius={14}
            isAnimationActive={false}
          >
            {data.map((d) => (
              <Cell key={d.name} fill={d.fill} />
            ))}
          </Pie>
        </PieChart>
      </ChartContainer>
      <span className="absolute bottom-0 left-0 text-[10px]" style={{ color: "var(--muted)" }}>{ends[0]}</span>
      <span className="absolute left-1/2 top-0 -translate-x-1/2 text-[10px]" style={{ color: "var(--muted)" }}>{ends[1]}</span>
      <span className="absolute bottom-0 right-0 text-[10px]" style={{ color: "var(--muted)" }}>{ends[2]}</span>
    </div>
  );
}

/** Vertical bars: one per label, coloured individually. */
export function ColumnChart({
  labels,
  counts,
  colors,
  label,
}: {
  labels: string[];
  counts: number[];
  colors: string[];
  label: string;
}) {
  const data = labels.map((name, i) => ({ name, count: counts[i] ?? 0, fill: colors[i] ?? PALETTE[0] }));
  const config = { count: { label: "Answers", color: PALETTE[0] } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className={PLOT_HEIGHT} aria-label={label}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} tick={TICK} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} tick={TICK} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="count" radius={4} maxBarSize={44}>
          {data.map((d) => (
            <Cell key={d.name} fill={d.fill} />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

/** A line over eight weeks with the last point highlighted. */
export function LineChart({
  values,
  min,
  max,
  format,
  label,
}: {
  values: number[];
  min: number;
  max: number;
  format: (value: number) => string;
  label: string;
}) {
  const data = values.map((value, i) => ({ week: `W${i + 1}`, value }));
  const config = { value: { label, color: "var(--brand)" } } satisfies ChartConfig;
  const lastPoint = data[data.length - 1];
  return (
    <ChartContainer config={config} className={PLOT_HEIGHT} aria-label={label}>
      <AreaChart data={data} margin={{ top: 24, right: 14, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="week" tickLine={false} axisLine={false} tick={TICK} />
        <YAxis
          domain={[min, max]}
          ticks={[min, (min + max) / 2, max]}
          tickFormatter={format}
          tickLine={false}
          axisLine={false}
          width={40}
          tick={TICK}
        />
        <ChartTooltip
          content={<ChartTooltipContent hideIndicator formatter={(v) => format(Number(v))} />}
        />
        <Area
          dataKey="value"
          type="linear"
          stroke="var(--brand)"
          strokeWidth={2.5}
          fill="var(--brand)"
          fillOpacity={0.12}
          isAnimationActive={false}
        />
        {lastPoint && (
          <ReferenceDot x={lastPoint.week} y={lastPoint.value} r={5} fill="var(--brand)" stroke="var(--surface)" strokeWidth={2}>
            <Label value={format(lastPoint.value)} position="top" fill="var(--ink)" fontSize={12} fontWeight={700} />
          </ReferenceDot>
        )}
      </AreaChart>
    </ChartContainer>
  );
}

/** A ring split by share, with a number in the middle. */
export function Donut({ counts, center }: { counts: number[]; center: string }) {
  const total = counts.reduce((sum, c) => sum + c, 0);
  const data = total
    ? counts.map((count, i) => ({ name: `Option ${i + 1}`, count, fill: PALETTE[i % PALETTE.length] }))
    : [{ name: "None", count: 1, fill: "var(--surface-2)" }];
  return (
    <ChartContainer
      config={{ count: { label: "Answers", color: PALETTE[0] } }}
      className="aspect-square h-[124px] w-[124px] flex-none"
      aria-label="Share of answers"
    >
      <PieChart>
        <Pie
          data={data}
          dataKey="count"
          innerRadius={36}
          outerRadius={58}
          stroke="none"
          startAngle={90}
          endAngle={-270}
          isAnimationActive={false}
        >
          {data.map((d) => (
            <Cell key={d.name} fill={d.fill} />
          ))}
          <Label
            value={center}
            position="center"
            fill="var(--ink)"
            style={{ fontSize: 20, fontWeight: 800 }}
          />
        </Pie>
      </PieChart>
    </ChartContainer>
  );
}

/** Horizontal share bars: label, bar, percent. */
export function ShareBars({
  rows,
  total,
}: {
  rows: Array<{ label: string; count: number }>;
  total: number;
}) {
  return (
    <>
      {rows.map((row) => {
        const pct = total ? Math.round((row.count / total) * 100) : 0;
        return (
          <div className="bar" key={row.label}>
            <span title={row.label}>{row.label}</span>
            <div className="tr">
              <i style={{ width: `${pct}%` }} />
            </div>
            <b className="num">{pct}%</b>
          </div>
        );
      })}
    </>
  );
}
