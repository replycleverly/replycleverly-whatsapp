"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import {
  BAND_LABELS,
  bandOf,
  computeHeadline,
  highlightLines,
  METRIC_INFO,
  questionResults,
  recentComments,
  sourceCounts,
  weeklyHeadline,
  weeklyResponseCounts,
  type QuestionResult,
  type ResponseLike,
} from "@/lib/questionnaires/analytics";
import { ratingLevels } from "@/lib/questionnaires/definitions";
import type { QuestionnaireReportData } from "@/lib/questionnaires/types";

import {
  BAND_COLOR,
  ColumnChart,
  Donut,
  Gauge,
  LineChart,
  PALETTE,
  ShareBars,
  TONE_COLOR,
} from "./report-charts";
import { typeLabel } from "./type-meta";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const PRESETS = [
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
  { key: "all", label: "All time", days: null },
] as const;

/** Either a preset, or a custom span of whole days (local time, inclusive). */
type Range =
  | { kind: "preset"; key: (typeof PRESETS)[number]["key"]; days: number | null }
  | { kind: "custom"; from: Date; to: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function shortDay(date: Date): string {
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function rangeLabel(range: Range): string {
  if (range.kind === "custom") return `${shortDay(range.from)} – ${shortDay(range.to)}`;
  return PRESETS.find((p) => p.key === range.key)?.label ?? "All time";
}

/**
 * The Report tab, in the approved design. Everything here is calculated from
 * the questionnaire's own questions and the answers that came in: the
 * headline score you chose (NPS, CSAT or CES), then a chart for each question
 * that suits its type.
 */
export function ReportView({ report }: { report: QuestionnaireReportData }) {
  const { questionnaire: q } = report;
  const { questions, settings } = q;
  const [range, setRange] = useState<Range>({ kind: "preset", key: "all", days: null });
  const [rangeOpen, setRangeOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const [presenting, setPresenting] = useState(false);

  const view = useMemo(() => {
    const [since, until] =
      range.kind === "custom"
        ? [range.from.getTime(), startOfDay(range.to).getTime() + DAY_MS]
        : [range.days === null ? 0 : Date.now() - range.days * DAY_MS, Infinity];
    const responses: Array<ResponseLike & { who: string | null }> = report.responses
      .filter((r) => {
        const at = Date.parse(r.submittedAt);
        return at >= since && at < until;
      })
      .map((r) => ({
        id: r.id,
        submittedAt: r.submittedAt,
        source: r.source,
        answers: r.answers,
        who: r.contactName ?? (typeof r.answers.c_name === "string" ? r.answers.c_name : null),
      }));
    const headline = computeHeadline(questions, settings.metric, responses);
    const results = questionResults(questions, responses);
    const week = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return {
      count: responses.length,
      headline,
      results,
      trend: weeklyHeadline(questions, settings.metric, responses),
      weekly: weeklyResponseCounts(responses),
      sources: sourceCounts(responses),
      comments: recentComments(questions, responses, headline, 5),
      lines: highlightLines(results),
      lastWeek: responses.filter((r) => Date.parse(r.submittedAt) >= week).length,
      latest: responses[0]?.submittedAt ?? null,
    };
  }, [report.responses, questions, settings.metric, range]);

  if (report.total === 0) {
    return (
      <div className="rep">
        <div className="card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 style={{ fontSize: 18 }}>No responses yet</h3>
          <p className="hint" style={{ maxWidth: 420, margin: "6px auto 0" }}>
            Share the link or QR code to start collecting answers. Results appear
            here as they arrive, scored the way you chose in Settings.
          </p>
        </div>
      </div>
    );
  }

  const { headline, results } = view;
  const metric = settings.metric;
  const invites = report.invitationStats;

  const kpis = [
    { label: "Responses", value: String(view.count) },
    { label: "In the last 7 days", value: String(view.lastWeek) },
    { label: "Latest response", value: view.latest ? formatDate(view.latest) : "-" },
    ...(invites.sent > 0
      ? [{ label: "Reply rate to sent links", value: `${Math.round((invites.answered / invites.sent) * 100)}%` }]
      : []),
  ];

  const bands = headline
    ? (["hi", "mid", "lo"] as const).map((band) => ({
        band,
        count: headline[band],
        pct: Math.round((headline[band] / (headline.n || 1)) * 100),
      }))
    : [];

  return (
    <div className="rep">
      <div className="rhead">
        <h2>Results</h2>
        <span className="note">
          {metric === "none" ? "No headline score" : `Scored as ${METRIC_INFO[metric].name}`}
        </span>
        {report.truncated && (
          <span className="note">
            Latest {report.responses.length.toLocaleString()} of {report.total.toLocaleString()} responses
          </span>
        )}
        <span className="sp" />
        <Popover
          open={rangeOpen}
          onOpenChange={(open) => {
            setRangeOpen(open);
            if (open) {
              setPicking(range.kind === "custom");
              setDraft(range.kind === "custom" ? { from: range.from, to: range.to } : undefined);
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" aria-label="Date range">
              {rangeLabel(range)} <ChevronDown aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-0">
            <div className="flex flex-col sm:flex-row">
              <div className="flex min-w-44 flex-col gap-1 p-2">
                {PRESETS.map((option) => {
                  const active = range.kind === "preset" && range.key === option.key;
                  return (
                    <Button
                      key={option.key}
                      type="button"
                      variant={active ? "secondary" : "ghost"}
                      size="sm"
                      className="justify-between"
                      onClick={() => {
                        setRange({ kind: "preset", key: option.key, days: option.days });
                        setRangeOpen(false);
                      }}
                    >
                      {option.label}
                      {active && <Check className="h-4 w-4" />}
                    </Button>
                  );
                })}
                <Button
                  type="button"
                  variant={range.kind === "custom" || picking ? "secondary" : "ghost"}
                  size="sm"
                  className="justify-between"
                  onClick={() => setPicking(true)}
                >
                  Custom range
                  {range.kind === "custom" && <Check className="h-4 w-4" />}
                </Button>
              </div>
              {picking && (
                <div className="border-t sm:border-l sm:border-t-0">
                  <Calendar
                    mode="range"
                    selected={draft}
                    onSelect={setDraft}
                    disabled={{ after: new Date() }}
                    defaultMonth={draft?.from}
                  />
                  <div className="flex items-center justify-end gap-2 border-t p-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(undefined)}>
                      Clear
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!draft?.from}
                      onClick={() => {
                        if (!draft?.from) return;
                        setRange({ kind: "custom", from: startOfDay(draft.from), to: startOfDay(draft.to ?? draft.from) });
                        setRangeOpen(false);
                      }}
                    >
                      Apply
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
        <Button asChild variant="outline">
          <a href={`/api/questionnaires/${q.id}/export?team=${encodeURIComponent(report.teamId)}`}>
            Export Excel
          </a>
        </Button>
        <Button type="button" variant="outline" onClick={() => window.print()}>
          Export PDF
        </Button>
        <Button type="button" disabled={view.count === 0} onClick={() => setPresenting(true)}>
          Present
        </Button>
      </div>

      {view.count === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 style={{ fontSize: 18 }}>No responses in this period</h3>
          <p className="hint" style={{ margin: "6px 0 0" }}>Choose “All time” to see every response.</p>
        </div>
      ) : (
        <div id="rbody" style={{ display: "grid", gap: 16 }}>
          <div className="hero">
            {headline ? (
              <div className="card gauge">
                <h3>
                  {METRIC_INFO[headline.metric].long} ({headline.name})
                </h3>
                <Gauge frac={headline.frac} color={TONE_COLOR[headline.tone]} ends={headline.ends} />
                <div className="score num">{headline.text}</div>
                <span
                  className="verdict"
                  style={{
                    background: `color-mix(in srgb, ${TONE_COLOR[headline.tone]} 14%, transparent)`,
                    color: TONE_COLOR[headline.tone],
                  }}
                >
                  {headline.verdict}
                </span>
                <p className="hint" style={{ marginTop: 8 }}>{headline.sub}</p>
              </div>
            ) : (
              <div className="card gauge">
                <h3>Responses</h3>
                <div className="score num" style={{ marginTop: 14 }}>{view.count}</div>
                {metric !== "none" && (
                  <p className="draftnote" style={{ marginTop: 12, textAlign: "left" }}>
                    Add {METRIC_INFO[metric].needs} to see your {METRIC_INFO[metric].name}.
                  </p>
                )}
              </div>
            )}

            <div className="card">
              <div className="kpis" style={{ gridTemplateColumns: `repeat(${Math.min(kpis.length, 4)}, 1fr)` }}>
                {kpis.map((kpi) => (
                  <div className="kpi" key={kpi.label}>
                    <b className="num">{kpi.value}</b>
                    <span>{kpi.label}</span>
                  </div>
                ))}
              </div>
              {headline ? (
                <>
                  <h3>Who answered</h3>
                  <div className="split">
                    {bands.map(({ band, count, pct }) =>
                      count > 0 ? (
                        <div key={band} style={{ background: BAND_COLOR[band], flex: count }}>
                          {pct}%
                        </div>
                      ) : null,
                    )}
                  </div>
                  <div className="legend">
                    {bands.map(({ band, count }, i) => (
                      <span key={band}>
                        <i style={{ background: BAND_COLOR[band] }} />
                        {BAND_LABELS[headline.metric][i]} · {count}
                      </span>
                    ))}
                  </div>
                  <p className="hint" style={{ marginTop: 10 }}>
                    <b>How it is scored:</b> {METRIC_INFO[headline.metric].how}
                  </p>
                </>
              ) : (
                <>
                  <h3>Where answers came from</h3>
                  <ShareBars rows={view.sources} total={view.count} />
                  <p className="hint" style={{ marginTop: 10 }}>
                    No headline score is set. Choose NPS, CSAT or CES in Settings if this questionnaire should have one.
                  </p>
                </>
              )}
            </div>
          </div>

          {headline ? (
            <div className="cols2">
              <div className="card chart">
                <h3>
                  {headline.metric === "nps" ? "Score distribution (0 to 10)" : `Answers to “${headline.question.label}”`}
                </h3>
                <ColumnChart
                  label="Number of answers for each score"
                  labels={headline.counts.map((_, i) => String(i + headline.min))}
                  counts={headline.counts}
                  colors={headline.counts.map((_, i) => BAND_COLOR[bandOf(headline.metric, i + headline.min, ratingLevels(headline.question))])}
                />
              </div>
              {view.trend && (
                <div className="card chart">
                  <h3>{headline.name} over the last 8 weeks</h3>
                  <TrendLine headline={headline} values={view.trend} />
                </div>
              )}
            </div>
          ) : (
            <div className="cols2">
              <div className="card chart">
                <h3>Responses per week</h3>
                <ColumnChart
                  label="Responses in each of the last eight weeks"
                  labels={view.weekly.map((_, i) => `W${i + 1}`)}
                  counts={view.weekly}
                  colors={view.weekly.map(() => PALETTE[0])}
                />
              </div>
              <div className="card">
                <h3>What people said</h3>
                <Comments comments={view.comments} />
              </div>
            </div>
          )}

          {view.lines.length > 0 && (
            <div className="card">
              <h3>Highlights</h3>
              <ul className="hl">
                {view.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <h3 className="secttl">Answers by question</h3>
          {results.length > 0 ? (
            <div className="rgrid">
              {results.map((result) => (
                <div
                  key={result.question.id}
                  className={`card rqc${result.kind === "likert" || result.kind === "date" ? " wide" : ""}`}
                >
                  <h4>{result.question.label || "Untitled question"}</h4>
                  <p className="qtype">
                    {typeLabel(result.question)} · {result.n} answers
                  </p>
                  <QuestionResultView result={result} />
                </div>
              ))}
            </div>
          ) : (
            <p className="hint">Add questions to see results.</p>
          )}

          {headline && (
            <div className="cols2">
              <div className="card">
                <h3>What people said</h3>
                <Comments comments={view.comments} />
              </div>
              <div className="card">
                <h3>Where answers came from</h3>
                <ShareBars rows={view.sources} total={view.count} />
              </div>
            </div>
          )}
        </div>
      )}

      {presenting && (
        <Present
          title={q.title}
          count={view.count}
          headline={headline}
          weekly={view.weekly}
          trend={view.trend}
          comments={view.comments}
          onClose={() => setPresenting(false)}
        />
      )}
    </div>
  );
}

type CommentList = ReturnType<typeof recentComments>;

function Comments({ comments }: { comments: CommentList }) {
  if (comments.length === 0) return <p className="hint">No written answers yet.</p>;
  return (
    <div className="cm">
      {comments.map((comment, index) => (
        <div className="cmi" key={index}>
          <span className="s" style={{ background: comment.band ? BAND_COLOR[comment.band] : "var(--brand)" }}>
            {comment.score ?? "“"}
          </span>
          <div>
            <p>{comment.text}</p>
            <small>{[comment.who, comment.source].filter(Boolean).join(" · ")}</small>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Full-screen slides for showing results to a team: score, split, trend, comments. */
function Present({
  title,
  count,
  headline,
  weekly,
  trend,
  comments,
  onClose,
}: {
  title: string;
  count: number;
  headline: ReturnType<typeof computeHeadline>;
  weekly: number[];
  trend: number[] | null;
  comments: CommentList;
  onClose: () => void;
}) {
  const [slide, setSlide] = useState(0);

  const slides: React.ReactNode[] = [];
  if (headline) {
    const total = headline.n || 1;
    slides.push(
      <div className="in" key="score">
        <p className="tag">{METRIC_INFO[headline.metric].long}</p>
        <h2>{title || "Questionnaire"}</h2>
        <div className="gauge">
          <Gauge frac={headline.frac} color={TONE_COLOR[headline.tone]} ends={headline.ends} />
          <div className="big num" style={{ marginTop: -60 }}>{headline.text}</div>
          <span
            className="verdict"
            style={{
              fontSize: 18,
              padding: "6px 18px",
              background: `color-mix(in srgb, ${TONE_COLOR[headline.tone]} 14%, transparent)`,
              color: TONE_COLOR[headline.tone],
            }}
          >
            {headline.verdict} {headline.name}
          </span>
        </div>
      </div>,
      <div className="in" key="who">
        <h2>Who answered</h2>
        <div className="split" style={{ height: 64, fontSize: 20 }}>
          {(["hi", "mid", "lo"] as const).map((band) =>
            headline[band] > 0 ? (
              <div key={band} style={{ background: BAND_COLOR[band], flex: headline[band] }}>
                {Math.round((headline[band] / total) * 100)}%
              </div>
            ) : null,
          )}
        </div>
        <div className="legend" style={{ justifyContent: "center", fontSize: 16 }}>
          {(["hi", "mid", "lo"] as const).map((band, i) => (
            <span key={band}>
              <i style={{ background: BAND_COLOR[band] }} />
              {BAND_LABELS[headline.metric][i]}
            </span>
          ))}
        </div>
        <p style={{ color: "var(--muted)", marginTop: 18 }}>{count} responses</p>
      </div>,
    );
    if (trend) {
      slides.push(
        <div className="in chart" key="trend">
          <h2>{headline.name} by week</h2>
          <TrendLine headline={headline} values={trend} />
        </div>,
      );
    }
  } else {
    slides.push(
      <div className="in" key="count">
        <p className="tag">{title || "Questionnaire"}</p>
        <h2>Responses</h2>
        <div className="big num">{count}</div>
      </div>,
      <div className="in chart" key="weekly">
        <h2>Responses per week</h2>
        <ColumnChart
          label="Responses in each of the last eight weeks"
          labels={weekly.map((_, i) => `W${i + 1}`)}
          counts={weekly}
          colors={weekly.map(() => PALETTE[0])}
        />
      </div>,
    );
  }
  slides.push(
    <div className="in" key="words">
      <h2>In their words</h2>
      <Comments comments={comments.slice(0, 3)} />
    </div>,
  );

  const index = Math.max(0, Math.min(slides.length - 1, slide));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") setSlide((n) => Math.min(slides.length - 1, n + 1));
      else if (event.key === "ArrowLeft") setSlide((n) => Math.max(0, n - 1));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, slides.length]);

  return createPortal(
    <div className="rcx">
      <div className="pres" role="dialog" aria-modal="true" aria-label="Presentation">
        <div className="pbar">
          <b style={{ fontFamily: "var(--font-display)" }}>{title}</b>
          <span className="sp" />
          <Button type="button" variant="outline" size="sm" onClick={() => setSlide(index - 1)} disabled={index === 0}>
            Back
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSlide(index + 1)}
            disabled={index === slides.length - 1}
          >
            Next
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onClose} autoFocus>
            Close
          </Button>
        </div>
        <div className="slide">{slides[index]}</div>
        <div className="dots">
          {slides.map((_, i) => (
            <i key={i} className={i === index ? "on" : ""} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function TrendLine({
  headline,
  values,
}: {
  headline: NonNullable<ReturnType<typeof computeHeadline>>;
  values: number[];
}) {
  const levels = ratingLevels(headline.question);
  if (headline.metric === "nps") {
    return <LineChart label="NPS by week" values={values} min={-100} max={100} format={(v) => String(Math.round(v))} />;
  }
  if (headline.metric === "csat") {
    return <LineChart label="CSAT by week" values={values} min={0} max={100} format={(v) => `${Math.round(v)}%`} />;
  }
  return <LineChart label="CES by week" values={values} min={1} max={levels} format={(v) => v.toFixed(1)} />;
}

/** The visual that suits one question's type. */
function QuestionResultView({ result }: { result: QuestionResult }) {
  switch (result.kind) {
    case "nps": {
      const h = result.headline;
      return (
        <>
          <div className="split" style={{ height: 26, fontSize: 12 }}>
            {(["hi", "mid", "lo"] as const).map((band) =>
              h[band] > 0 ? (
                <div key={band} style={{ background: BAND_COLOR[band], flex: h[band] }}>
                  {Math.round((h[band] / (h.n || 1)) * 100)}%
                </div>
              ) : null,
            )}
          </div>
          <p className="qstat" style={{ marginTop: 8 }}>
            <b className="num">{h.text}</b> NPS
          </p>
        </>
      );
    }
    case "rating": {
      const rows = result.counts
        .map((count, i) => ({ label: `${i + 1}${result.question.symbol === "star" ? " ★" : ""}`, count }))
        .reverse();
      return (
        <>
          <div className="rate">
            <b className="num">{result.avg.toFixed(1)}</b>
            <span>/ {result.levels}</span>
            {result.question.symbol !== "number" && result.levels === 5 && (
              <span className="starsAvg" aria-hidden>
                <span className="bg">★★★★★</span>
                <span className="fg" style={{ width: `${(result.avg / result.levels) * 100}%` }}>
                  ★★★★★
                </span>
              </span>
            )}
          </div>
          <ShareBars rows={rows} total={result.n} />
        </>
      );
    }
    case "choice": {
      if (result.multi || result.rows.length > 6) return <ShareBars rows={result.rows} total={result.n} />;
      const total = result.rows.reduce((sum, row) => sum + row.count, 0) || 1;
      const top = result.rows[0];
      return (
        <div className="donutrow">
          <Donut counts={result.rows.map((row) => row.count)} center={`${top ? Math.round((top.count / total) * 100) : 0}%`} />
          <div className="dleg">
            {result.rows.map((row, i) => (
              <span key={row.label}>
                <i style={{ background: PALETTE[i % PALETTE.length] }} />
                {row.label} <b className="num">{Math.round((row.count / total) * 100)}%</b>
              </span>
            ))}
          </div>
        </div>
      );
    }
    case "ranking":
      return (
        <div className="rkres">
          {result.rows.map((row, i) => (
            <div className="rkr" key={row.label}>
              <span className="rkn">{i + 1}</span>
              <span className="rkl2">{row.label}</span>
              <div className="tr">
                <i style={{ width: `${100 - ((row.avg - 1) / Math.max(1, result.rows.length - 1)) * 65}%` }} />
              </div>
              <b className="num">avg {row.avg.toFixed(1)}</b>
            </div>
          ))}
        </div>
      );
    case "likert": {
      const options = result.question.options ?? [];
      return (
        <div className="tblwrap">
          <table className="heat">
            <thead>
              <tr>
                <th />
                {options.map((option) => (
                  <th key={option}>{option}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(result.question.statements ?? []).map((statement, row) => (
                <tr key={statement}>
                  <td>{statement}</td>
                  {options.map((option, column) => {
                    const pct = result.matrix[row]?.[column] ?? 0;
                    return (
                      <td
                        key={option}
                        style={{
                          background: `color-mix(in srgb, var(--brand) ${Math.min(100, Math.round(pct * 1.6))}%, transparent)`,
                          color: pct > 38 ? "#fff" : "var(--ink)",
                        }}
                      >
                        {pct}%
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "text":
      return (
        <>
          {result.words.length > 0 && (
            <div className="wc">
              {result.words.map((word) => (
                <span key={word.word} style={{ fontSize: `${11 + Math.min(7, word.count)}px` }}>
                  {word.word}
                </span>
              ))}
            </div>
          )}
          {result.samples.map((sample) => (
            <p key={sample} className="said">
              “{sample}”
            </p>
          ))}
        </>
      );
    case "date":
      return (
        <div className="chart">
          <ColumnChart
            label="Answers by date"
            labels={result.rows.map((row) => row.label.slice(5))}
            counts={result.rows.map((row) => row.count)}
            colors={result.rows.map(() => PALETTE[0])}
          />
        </div>
      );
    case "number":
      return (
        <p className="qstat">
          Average <b className="num">{result.avg.toFixed(1)}</b>
        </p>
      );
  }
}
