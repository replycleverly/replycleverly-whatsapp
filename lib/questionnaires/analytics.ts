/**
 * Turns a questionnaire's questions and the answers that came in into the
 * numbers and charts on its Report tab. Pure and isomorphic: the report is
 * always calculated from the questions and the real answers.
 *
 * Headline scores:
 *   NPS  = % promoters (9-10) - % detractors (0-6), from -100 to 100.
 *   CSAT = % of answers in the top two points of the scale.
 *   CES  = the average answer on the effort question (higher = easier).
 */

import {
  answerableQuestions,
  ratingLevels,
  type AnswerValue,
  type HeadlineMetric,
  type QuestionDefinition,
  type ResponseSource,
} from "./definitions";

export type ResponseLike = {
  id: string;
  submittedAt: string;
  source: ResponseSource;
  answers: Record<string, AnswerValue>;
};

/** [lowest "unsatisfied" score, lowest "satisfied" score] per scale size. */
const BANDS: Record<number, [number, number]> = { 5: [2, 4], 7: [3, 5], 10: [5, 8] };

export type Band = "hi" | "mid" | "lo";

export const BAND_LABELS: Record<Exclude<HeadlineMetric, "none">, [string, string, string]> = {
  nps: ["Promoters (9–10)", "Passives (7–8)", "Detractors (0–6)"],
  csat: ["Satisfied", "Neutral", "Unsatisfied"],
  ces: ["Easy", "Neutral", "Difficult"],
};

export const METRIC_INFO: Record<
  Exclude<HeadlineMetric, "none">,
  { name: string; long: string; how: string; needs: string }
> = {
  nps: {
    name: "NPS",
    long: "Net Promoter Score",
    how: "Percent of promoters (9 to 10) minus percent of detractors (0 to 6). It ranges from -100 to 100.",
    needs: "a Net Promoter Score question",
  },
  csat: {
    name: "CSAT",
    long: "Customer Satisfaction",
    how: "Percent of customers who gave one of the top two scores. Higher is better.",
    needs: "a Rating question",
  },
  ces: {
    name: "CES",
    long: "Customer Effort Score",
    how: "The average score on the effort question. Higher means it was easier.",
    needs: "a Rating question",
  },
};

/** Scores at or above `hiMin` are "hi"; at or below `loMax` are "lo". */
export function bandBounds(
  metric: "nps" | "csat" | "ces",
  levels: number,
): { hiMin: number; loMax: number } {
  if (metric === "nps") return { hiMin: 9, loMax: 6 };
  const [loMax, hiMin] = BANDS[levels] ?? BANDS[5];
  return { hiMin, loMax };
}

export function bandOf(
  metric: "nps" | "csat" | "ces",
  value: number,
  levels: number,
): Band {
  const { hiMin, loMax } = bandBounds(metric, levels);
  return value >= hiMin ? "hi" : value <= loMax ? "lo" : "mid";
}

/** The question that feeds the headline score, if the questionnaire has one. */
export function headlineQuestion(
  questions: QuestionDefinition[],
  metric: HeadlineMetric,
): QuestionDefinition | null {
  const list = answerableQuestions(questions);
  if (metric === "nps") return list.find((q) => q.type === "nps") ?? null;
  if (metric === "csat" || metric === "ces") {
    const ratings = list.filter((q) => q.type === "rating");
    return ratings.find((q) => q.metric === metric) ?? ratings[0] ?? null;
  }
  return null;
}

/** How many answers each score got: index 0 is the lowest score. */
export function scoreCounts(values: number[], min: number, max: number): number[] {
  const counts = Array.from({ length: max - min + 1 }, () => 0);
  for (const value of values) {
    if (Number.isInteger(value) && value >= min && value <= max) {
      counts[value - min] += 1;
    }
  }
  return counts;
}

export type Headline = {
  metric: "nps" | "csat" | "ces";
  name: string;
  /** What to print big, e.g. "39", "82%", "5.8". */
  text: string;
  /** Where the needle sits, 0 to 1. */
  frac: number;
  tone: "good" | "ok" | "bad";
  verdict: string;
  /** Small text under the number. */
  sub: string;
  ends: [string, string, string];
  hi: number;
  mid: number;
  lo: number;
  n: number;
  question: QuestionDefinition;
  counts: number[];
  /** First score on the chart's horizontal axis. */
  min: number;
};

export function headlineFromCounts(
  metric: "nps" | "csat" | "ces",
  question: QuestionDefinition,
  counts: number[],
): Headline {
  const levels = ratingLevels(question);
  const min = metric === "nps" ? 0 : 1;
  const n = counts.reduce((sum, c) => sum + c, 0);
  let hi = 0;
  let mid = 0;
  let lo = 0;
  let sum = 0;
  counts.forEach((c, index) => {
    const score = index + min;
    sum += score * c;
    const band = bandOf(metric, score, levels);
    if (band === "hi") hi += c;
    else if (band === "lo") lo += c;
    else mid += c;
  });

  if (metric === "nps") {
    const score = n ? Math.round(((hi - lo) / n) * 100) : 0;
    return {
      metric,
      name: "NPS",
      text: String(score),
      frac: (score + 100) / 200,
      tone: score >= 30 ? "good" : score >= 0 ? "ok" : "bad",
      verdict:
        score >= 70 ? "Excellent" : score >= 50 ? "Great" : score >= 30 ? "Good" : score >= 0 ? "Needs work" : "Critical",
      sub: "from -100 to 100",
      ends: ["-100", "0", "100"],
      hi, mid, lo, n, question, counts, min,
    };
  }

  if (metric === "csat") {
    const pct = n ? Math.round((hi / n) * 100) : 0;
    return {
      metric,
      name: "CSAT",
      text: `${pct}%`,
      frac: pct / 100,
      tone: pct >= 75 ? "good" : pct >= 55 ? "ok" : "bad",
      verdict: pct >= 85 ? "Excellent" : pct >= 75 ? "Good" : pct >= 60 ? "Fair" : "Needs work",
      sub: "satisfied customers",
      ends: ["0%", "50%", "100%"],
      hi, mid, lo, n, question, counts, min,
    };
  }

  const avg = n ? sum / n : 0;
  const frac = levels > 1 ? Math.max(0, Math.min(1, (avg - 1) / (levels - 1))) : 0;
  return {
    metric,
    name: "CES",
    text: avg.toFixed(1),
    frac,
    tone: frac >= 0.65 ? "good" : frac >= 0.45 ? "ok" : "bad",
    verdict: frac >= 0.8 ? "Very easy" : frac >= 0.65 ? "Easy" : frac >= 0.5 ? "Fair" : "Hard to use",
    sub: `out of ${levels}`,
    ends: ["1", String(Math.round((1 + levels) / 2)), String(levels)],
    hi, mid, lo, n, question, counts, min,
  };
}

function numericValues(responses: ResponseLike[], question: QuestionDefinition): number[] {
  const out: number[] = [];
  for (const response of responses) {
    const value = response.answers[question.id];
    if (typeof value === "number") out.push(value);
  }
  return out;
}

export function computeHeadline(
  questions: QuestionDefinition[],
  metric: HeadlineMetric,
  responses: ResponseLike[],
): Headline | null {
  if (metric === "none") return null;
  const question = headlineQuestion(questions, metric);
  if (!question) return null;
  const [min, max] = metric === "nps" ? [0, 10] : [1, ratingLevels(question)];
  return headlineFromCounts(
    metric,
    question,
    scoreCounts(numericValues(responses, question), min, max),
  );
}

/** The headline value for each of the last eight weeks (oldest first). */
export function weeklyHeadline(
  questions: QuestionDefinition[],
  metric: HeadlineMetric,
  responses: ResponseLike[],
  now: Date = new Date(),
): number[] | null {
  const question = headlineQuestion(questions, metric);
  if (!question || metric === "none") return null;
  const [min, max] = metric === "nps" ? [0, 10] : [1, ratingLevels(question)];
  const week = 7 * 24 * 60 * 60 * 1000;
  const buckets: number[][] = Array.from({ length: 8 }, () => []);
  for (const response of responses) {
    const value = response.answers[question.id];
    if (typeof value !== "number") continue;
    const age = Math.floor((now.getTime() - Date.parse(response.submittedAt)) / week);
    if (age < 0 || age > 7) continue;
    buckets[7 - age].push(value);
  }
  return buckets.map((values) => {
    if (!values.length) return 0;
    const headline = headlineFromCounts(metric, question, scoreCounts(values, min, max));
    return metric === "nps" ? Number(headline.text) : metric === "csat" ? Math.round(headline.frac * 100) : Number(headline.text);
  });
}

export function weeklyResponseCounts(
  responses: ResponseLike[],
  now: Date = new Date(),
): number[] {
  const week = 7 * 24 * 60 * 60 * 1000;
  const counts = Array.from({ length: 8 }, () => 0);
  for (const response of responses) {
    const age = Math.floor((now.getTime() - Date.parse(response.submittedAt)) / week);
    if (age >= 0 && age <= 7) counts[7 - age] += 1;
  }
  return counts;
}

export const SOURCE_LABELS: Record<ResponseSource, string> = {
  link: "Link or QR code",
  chat: "Sent in chat",
  email: "Sent by email",
};

export function sourceCounts(responses: ResponseLike[]): Array<{ label: string; count: number }> {
  const counts = new Map<ResponseSource, number>();
  for (const response of responses) {
    counts.set(response.source, (counts.get(response.source) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([source, count]) => ({ label: SOURCE_LABELS[source], count }))
    .sort((a, b) => b.count - a.count);
}

/* ── One result per question ─────────────────────────────────────────── */

export type QuestionResult =
  | { kind: "nps"; question: QuestionDefinition; n: number; counts: number[]; headline: Headline }
  | { kind: "rating"; question: QuestionDefinition; n: number; counts: number[]; avg: number; levels: number }
  | { kind: "choice"; question: QuestionDefinition; n: number; multi: boolean; rows: Array<{ label: string; count: number }> }
  | { kind: "ranking"; question: QuestionDefinition; n: number; rows: Array<{ label: string; avg: number }> }
  | { kind: "likert"; question: QuestionDefinition; n: number; matrix: number[][] }
  | { kind: "text"; question: QuestionDefinition; n: number; words: Array<{ word: string; count: number }>; samples: string[] }
  | { kind: "date"; question: QuestionDefinition; n: number; rows: Array<{ label: string; count: number }> }
  | { kind: "number"; question: QuestionDefinition; n: number; avg: number };

const STOP_WORDS = new Set(
  "the and for with was were are but not you your our that this have has had from just they them there their been will would could can its did too very all any out get got one more some than then what when who how why into about also because".split(" "),
);

export function topWords(texts: string[], limit = 10): Array<{ word: string; count: number }> {
  const counts = new Map<string, number>();
  for (const text of texts) {
    for (const raw of text.toLowerCase().replace(/[^\p{L}\s']/gu, " ").split(/\s+/)) {
      if (raw.length > 2 && !STOP_WORDS.has(raw)) {
        counts.set(raw, (counts.get(raw) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function questionResults(
  questions: QuestionDefinition[],
  responses: ResponseLike[],
): QuestionResult[] {
  const results: QuestionResult[] = [];
  for (const question of answerableQuestions(questions)) {
    const raw = responses
      .map((response) => response.answers[question.id])
      .filter((value) => value !== undefined && value !== null && value !== "");
    const n = raw.length;

    switch (question.type) {
      case "nps": {
        const values = raw.filter((v): v is number => typeof v === "number");
        results.push({
          kind: "nps",
          question,
          n,
          counts: scoreCounts(values, 0, 10),
          headline: headlineFromCounts("nps", question, scoreCounts(values, 0, 10)),
        });
        break;
      }
      case "rating": {
        const levels = ratingLevels(question);
        const values = raw.filter((v): v is number => typeof v === "number");
        results.push({
          kind: "rating",
          question,
          n,
          counts: scoreCounts(values, 1, levels),
          avg: values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0,
          levels,
        });
        break;
      }
      case "single_choice":
      case "multiple_choice":
      case "dropdown":
      case "yes_no": {
        const options =
          question.type === "yes_no" ? ["yes", "no"] : (question.options ?? []);
        const rows = options
          .map((option) => ({
            label: question.type === "yes_no" ? (option === "yes" ? "Yes" : "No") : option,
            count: raw.filter((v) => (Array.isArray(v) ? v.includes(option) : v === option)).length,
          }))
          .sort((a, b) => b.count - a.count);
        results.push({ kind: "choice", question, n, multi: question.type === "multiple_choice", rows });
        break;
      }
      case "ranking": {
        const options = question.options ?? [];
        const rows = options
          .map((option) => {
            let sum = 0;
            for (const v of raw) {
              if (Array.isArray(v)) sum += v.indexOf(option) + 1;
            }
            return { label: option, avg: n ? sum / n : 0 };
          })
          .sort((a, b) => a.avg - b.avg);
        results.push({ kind: "ranking", question, n, rows });
        break;
      }
      case "likert": {
        const statements = question.statements ?? [];
        const options = question.options ?? [];
        const matrix = statements.map((_, row) =>
          options.map((option) => {
            if (!n) return 0;
            const c = raw.filter((v) => Array.isArray(v) && v[row] === option).length;
            return Math.round((c / n) * 100);
          }),
        );
        results.push({ kind: "likert", question, n, matrix });
        break;
      }
      case "date": {
        const counts = new Map<string, number>();
        for (const v of raw) {
          if (typeof v === "string") counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        const rows = [...counts.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, count]) => ({ label, count }));
        results.push({ kind: "date", question, n, rows });
        break;
      }
      case "number": {
        const values = raw.filter((v): v is number => typeof v === "number");
        results.push({
          kind: "number",
          question,
          n,
          avg: values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0,
        });
        break;
      }
      default: {
        const texts = raw.filter((v): v is string => typeof v === "string");
        results.push({ kind: "text", question, n, words: topWords(texts), samples: texts.slice(0, 2) });
      }
    }
  }
  return results;
}

/** A few plain-language takeaways shown above the question cards. */
export function highlightLines(results: QuestionResult[]): string[] {
  const lines: string[] = [];
  const ratings = results.filter((r): r is Extract<QuestionResult, { kind: "rating" }> => r.kind === "rating" && r.n > 0);
  if (ratings.length > 1) {
    const sorted = [...ratings].sort((a, b) => b.avg / b.levels - a.avg / a.levels);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    lines.push(`Highest rated: “${best.question.label}” at ${best.avg.toFixed(1)} / ${best.levels}`);
    lines.push(`Lowest rated: “${worst.question.label}” at ${worst.avg.toFixed(1)} / ${worst.levels}`);
  } else if (ratings.length === 1) {
    lines.push(`Average rating for “${ratings[0].question.label}”: ${ratings[0].avg.toFixed(1)} / ${ratings[0].levels}`);
  }
  for (const result of results) {
    if (lines.length >= 5) break;
    if (result.kind === "choice" && !result.multi && result.n > 0 && result.rows[0]) {
      lines.push(`Most picked for “${result.question.label}”: ${result.rows[0].label} (${Math.round((result.rows[0].count / result.n) * 100)}%)`);
    } else if (result.kind === "ranking" && result.n > 0 && result.rows[0]) {
      lines.push(`Ranked first for “${result.question.label}”: ${result.rows[0].label}`);
    }
  }
  return lines;
}

/** Written answers with the headline score the same person gave, newest first. */
export function recentComments(
  questions: QuestionDefinition[],
  responses: Array<ResponseLike & { who?: string | null }>,
  headline: Headline | null,
  limit = 5,
): Array<{ text: string; who: string | null; source: ResponseSource; score: number | null; band: Band | null }> {
  const textQuestions = answerableQuestions(questions).filter(
    (q) => q.type === "long_text" || q.type === "short_text",
  );
  const out: Array<{ text: string; who: string | null; source: ResponseSource; score: number | null; band: Band | null }> = [];
  for (const response of responses) {
    for (const question of textQuestions) {
      const value = response.answers[question.id];
      if (typeof value !== "string" || !value.trim()) continue;
      const rawScore = headline ? response.answers[headline.question.id] : undefined;
      const score = typeof rawScore === "number" ? rawScore : null;
      out.push({
        text: value,
        who: response.who ?? null,
        source: response.source,
        score,
        band: headline && score !== null ? bandOf(headline.metric, score, ratingLevels(headline.question)) : null,
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
