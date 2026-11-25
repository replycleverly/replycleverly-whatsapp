import "server-only";

import { and, count, desc, eq, ilike, inArray, max, or, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  questionnaireInvitations,
  questionnaireResponses,
  questionnaires,
  teams,
  tickets,
  type QuestionnaireInvitationRow,
  type QuestionnaireRow,
} from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  answerableQuestions,
  isChoiceType,
  ratingLevels,
  scaleOf,
  type QuestionDefinition,
} from "./definitions";
import { bandBounds, headlineFromCounts, headlineQuestion } from "./analytics";
import {
  collectAnswerKey,
  collectQuestions,
  isPastCloseDate,
  splitStored,
} from "./settings";
import {
  checkQuestionnaireGate,
  getQuestionnairePlanAccess,
  isQuestionnairesEnabledPlatformWide,
} from "./gate";
import {
  canManageQuestionnaires,
  canViewQuestionnaires,
  VIEW_DENIED_REASON,
} from "./permissions";
import type {
  InvitationStats,
  PublicQuestionnaireState,
  QuestionnaireCustomersPage,
  QuestionnaireDetail,
  QuestionnaireEditorData,
  QuestionnaireGateView,
  QuestionnairePageError,
  QuestionnaireReportData,
  QuestionnaireResponseRecord,
  QuestionnaireResponsesData,
  QuestionnairesPageData,
  QuestionSummary,
} from "./types";

export const QUESTIONNAIRES_PAGE_SIZE = 20;
export const RESPONSES_PAGE_SIZE = 25;
/** The Report and Customers tabs read at most this many of the latest responses. */
export const REPORT_RESPONSES_LIMIT = 5000;
/** Rows per page on the Customers tab. */
export const CUSTOMERS_PAGE_SIZE = 25;

type AccessOk = {
  teamId: string;
  teamName: string;
  canManage: boolean;
};

/**
 * Resolve team scope + permission for any Questionnaires read.
 * validateRequestedTeamId first (may this user act on this business at all),
 * then the feature permission — the other order would leak another tenant's
 * team through the error message.
 */
export async function resolveQuestionnaireAccess(
  teamId: string,
): Promise<AccessOk | QuestionnairePageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canViewQuestionnaires(access)) {
    return { message: VIEW_DENIED_REASON, denied: true };
  }

  const db = getDb();
  const [teamRow] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, teamScope.teamId))
    .limit(1);

  return {
    teamId: teamScope.teamId,
    teamName: teamRow?.name ?? "this business",
    canManage: canManageQuestionnaires(access),
  };
}

export function isAccessError(
  value: AccessOk | QuestionnairePageError,
): value is QuestionnairePageError {
  return "message" in value;
}

function toGateView(
  gate: Awaited<ReturnType<typeof checkQuestionnaireGate>>,
): QuestionnaireGateView {
  return gate.allowed ? { allowed: true } : { allowed: false, reason: gate.reason };
}

function mapDetail(
  row: QuestionnaireRow,
  responseCount: number,
): QuestionnaireDetail {
  const { questions, settings } = splitStored(row.questions);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    thankYouMessage: row.thankYouMessage,
    questions,
    settings,
    status: row.status,
    publicToken: row.publicToken,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt?.toISOString() ?? null,
    responseCount,
  };
}

/** One live (non-deleted) questionnaire, scoped to the team. */
export async function getQuestionnaireRow(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireRow | null> {
  if (!isUuid(questionnaireId)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(questionnaires)
    .where(
      and(
        eq(questionnaires.id, questionnaireId),
        eq(questionnaires.teamId, teamId),
        eq(questionnaires.isDeleted, false),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function countResponses(questionnaireId: string): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: count() })
    .from(questionnaireResponses)
    .where(eq(questionnaireResponses.questionnaireId, questionnaireId));
  return Number(row?.n ?? 0);
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function clampPage(page: number): number {
  return Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
}

/* ── List ──────────────────────────────────────────────────────────────── */

/**
 * The score printed on each list card: one small grouped query per scored
 * questionnaire (a histogram of the headline question's answers), turned into
 * NPS / CSAT / CES with the same functions the Report uses.
 */
async function getCardHeadlines(
  rows: QuestionnaireRow[],
  responseCounts: Map<string, number>,
): Promise<Map<string, { label: string; value: string }>> {
  const out = new Map<string, { label: string; value: string }>();
  const db = getDb();
  await Promise.all(
    rows.map(async (row) => {
      if (!responseCounts.get(row.id)) return;
      const { questions, settings } = splitStored(row.questions);
      if (settings.metric === "none") return;
      const question = headlineQuestion(questions, settings.metric);
      const range = question ? scaleOf(question) : null;
      if (!question || !range) return;
      const result = await db.execute(sql`
        select (r.answers ->> ${question.id}::text)::int as score, count(*)::int as n
        from questionnaire_responses r
        where r.questionnaire_id = ${row.id}
          and jsonb_typeof(r.answers -> ${question.id}::text) = 'number'
        group by 1
      `);
      const [min, max] = range;
      const counts = Array.from({ length: max - min + 1 }, () => 0);
      for (const raw of result as unknown as Array<Record<string, unknown>>) {
        const score = Number(raw.score);
        if (score >= min && score <= max) counts[score - min] = Number(raw.n ?? 0);
      }
      const headline = headlineFromCounts(settings.metric, question, counts);
      out.set(row.id, { label: headline.name, value: headline.text });
    }),
  );
  return out;
}

export async function getQuestionnairesPageData(
  teamId: string,
  options: { page?: number; search?: string } = {},
): Promise<QuestionnairesPageData | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const page = clampPage(options.page ?? 1);
  const search = options.search?.trim() ?? "";
  const db = getDb();

  const where = and(
    eq(questionnaires.teamId, access.teamId),
    eq(questionnaires.isDeleted, false),
    search
      ? ilike(questionnaires.title, `%${search.replace(/[\\%_]/g, "\\$&")}%`)
      : undefined,
  );

  const [rows, totalRow, teamRow, gate, platformEnabled, plan] = await Promise.all([
    db
      .select()
      .from(questionnaires)
      .where(where)
      .orderBy(desc(questionnaires.createdAt))
      .limit(QUESTIONNAIRES_PAGE_SIZE)
      .offset((page - 1) * QUESTIONNAIRES_PAGE_SIZE),
    db.select({ n: count() }).from(questionnaires).where(where),
    db
      .select({ enabled: teams.isQuestionnairesEnabled })
      .from(teams)
      .where(eq(teams.id, access.teamId))
      .limit(1),
    checkQuestionnaireGate(access.teamId),
    isQuestionnairesEnabledPlatformWide(),
    getQuestionnairePlanAccess(access.teamId),
  ]);

  // Response counts for just this page, in one grouped query.
  const ids = rows.map((row) => row.id);
  const stats = ids.length
    ? await db
        .select({
          questionnaireId: questionnaireResponses.questionnaireId,
          n: count(),
          last: max(questionnaireResponses.submittedAt),
        })
        .from(questionnaireResponses)
        .where(inArray(questionnaireResponses.questionnaireId, ids))
        .groupBy(questionnaireResponses.questionnaireId)
    : [];
  const statsById = new Map(stats.map((s) => [s.questionnaireId, s]));
  const headlines = await getCardHeadlines(
    rows,
    new Map(stats.map((s) => [s.questionnaireId, Number(s.n)])),
  );

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    canManage: access.canManage,
    // The toggle reflects what this business chose, which stays true even
    // while the platform switch overrides it — read separately from `gate`.
    isEnabled: teamRow[0]?.enabled ?? false,
    platformEnabled,
    gate: toGateView(gate),
    plan,
    questionnaires: rows.map((row) => {
      const stat = statsById.get(row.id);
      const { questions, settings } = splitStored(row.questions);
      return {
        id: row.id,
        title: row.title,
        status: row.status,
        questionCount: answerableQuestions(questions).length,
        metric: settings.metric,
        template: settings.template,
        headline: headlines.get(row.id) ?? null,
        responseCount: Number(stat?.n ?? 0),
        publicToken: row.publicToken,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt?.toISOString() ?? null,
        lastResponseAt: stat?.last ? new Date(stat.last).toISOString() : null,
      };
    }),
    pagination: {
      page,
      pageSize: QUESTIONNAIRES_PAGE_SIZE,
      total: Number(totalRow[0]?.n ?? 0),
    },
  };
}

/* ── Editor ────────────────────────────────────────────────────────────── */

export async function getQuestionnaireEditorData(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireEditorData | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const row = await getQuestionnaireRow(access.teamId, questionnaireId);
  if (!row) {
    return {
      message: "This questionnaire doesn't exist in the selected business.",
      notFound: true,
    };
  }

  const [responseCount, gate] = await Promise.all([
    countResponses(row.id),
    checkQuestionnaireGate(access.teamId),
  ]);

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    canManage: access.canManage,
    gate: toGateView(gate),
    questionnaire: mapDetail(row, responseCount),
  };
}

/* ── Responses ─────────────────────────────────────────────────────────── */

/**
 * Per-question roll-up over EVERY response (not the page), in SQL. Keyed by
 * question id, so a question that was edited keeps its history and a deleted
 * one simply stops being shown.
 */
async function getQuestionSummaries(
  detail: QuestionnaireDetail,
): Promise<QuestionSummary[]> {
  const db = getDb();

  const countableIds = detail.questions
    .filter(
      (q) => isChoiceType(q.type) || q.type === "yes_no" || scaleOf(q),
    )
    .map((q) => q.id);

  const [answeredRows, valueRows] = await Promise.all([
    db.execute(sql`
      select e.key as question_id,
             count(*)::int as answered,
             avg(case when jsonb_typeof(e.value) = 'number'
                      then (e.value #>> '{}')::numeric end)::float8 as average
      from questionnaire_responses r
      cross join lateral jsonb_each(r.answers) e
      where r.questionnaire_id = ${detail.id}
      group by e.key
    `),
    countableIds.length
      ? db.execute(sql`
          select e.key as question_id, v.value, count(*)::int as n
          from questionnaire_responses r
          cross join lateral jsonb_each(r.answers) e
          cross join lateral (
            select jsonb_array_elements_text(e.value) as value
              where jsonb_typeof(e.value) = 'array'
            union all
            select e.value #>> '{}'
              where jsonb_typeof(e.value) <> 'array'
          ) v
          where r.questionnaire_id = ${detail.id}
            and e.key in ${countableIds}
          group by e.key, v.value
        `)
      : Promise.resolve([]),
  ]);

  const answered = new Map<string, { answered: number; average: number | null }>();
  for (const raw of answeredRows as unknown as Array<Record<string, unknown>>) {
    answered.set(String(raw.question_id), {
      answered: Number(raw.answered ?? 0),
      average: raw.average === null || raw.average === undefined
        ? null
        : Number(raw.average),
    });
  }

  const counts = new Map<string, Map<string, number>>();
  for (const raw of valueRows as unknown as Array<Record<string, unknown>>) {
    const id = String(raw.question_id);
    const bucket = counts.get(id) ?? new Map<string, number>();
    bucket.set(String(raw.value), Number(raw.n ?? 0));
    counts.set(id, bucket);
  }

  return detail.questions.map((question) => {
    const stat = answered.get(question.id);
    const summary: QuestionSummary = {
      questionId: question.id,
      answered: stat?.answered ?? 0,
    };

    const bucket = counts.get(question.id) ?? new Map<string, number>();
    if (isChoiceType(question.type)) {
      summary.counts = (question.options ?? []).map((option) => ({
        value: option,
        count: bucket.get(option) ?? 0,
      }));
    } else if (question.type === "yes_no") {
      summary.counts = ["yes", "no"].map((value) => ({
        value,
        count: bucket.get(value) ?? 0,
      }));
    } else if (scaleOf(question)) {
      const [min, maxScore] = scaleOf(question)!;
      summary.counts = [];
      for (let score = min; score <= maxScore; score += 1) {
        summary.counts.push({
          value: String(score),
          count: bucket.get(String(score)) ?? 0,
        });
      }
      summary.average = stat?.average ?? null;
    } else if (question.type === "number") {
      summary.average = stat?.average ?? null;
    }

    return summary;
  });
}

/**
 * Responses with who answered: the contact, and the conversation / ticket the
 * personal link was sent for. Anonymous (shared-link) responses have none.
 */
function responsesQuery() {
  const db = getDb();
  return db
    .select({
      response: questionnaireResponses,
      contactName: contacts.name,
      contactEmail: contacts.email,
      ticketReference: tickets.reference,
    })
    .from(questionnaireResponses)
    .leftJoin(contacts, eq(contacts.id, questionnaireResponses.contactId))
    .leftJoin(tickets, eq(tickets.id, questionnaireResponses.ticketId));
}

function mapResponse(
  row: Awaited<ReturnType<typeof responsesQuery>>[number],
): QuestionnaireResponseRecord {
  const r = row.response;
  return {
    id: r.id,
    submittedAt: r.submittedAt.toISOString(),
    source: r.source,
    answers: r.answers ?? {},
    personal: r.invitationId !== null,
    conversationId: r.conversationId,
    ticketId: r.ticketId,
    ticketReference: row.ticketReference ?? null,
    contactName: row.contactName ?? null,
    contactEmail: row.contactEmail ? String(row.contactEmail) : null,
  };
}

/** Sent vs answered across a questionnaire's personal links. */
async function getInvitationStats(
  questionnaireId: string,
): Promise<InvitationStats> {
  const db = getDb();
  const [row] = await db
    .select({
      sent: sql<number>`count(*) filter (where ${questionnaireInvitations.status} = 'sent')`.mapWith(Number),
      answered: sql<number>`count(*) filter (where ${questionnaireInvitations.respondedAt} is not null)`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${questionnaireInvitations.status} = 'failed')`.mapWith(Number),
    })
    .from(questionnaireInvitations)
    .where(eq(questionnaireInvitations.questionnaireId, questionnaireId));
  return {
    sent: row?.sent ?? 0,
    answered: row?.answered ?? 0,
    failed: row?.failed ?? 0,
  };
}

export async function getQuestionnaireResponsesData(
  teamId: string,
  questionnaireId: string,
  page = 1,
): Promise<QuestionnaireResponsesData | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const row = await getQuestionnaireRow(access.teamId, questionnaireId);
  if (!row) {
    return {
      message: "This questionnaire doesn't exist in the selected business.",
      notFound: true,
    };
  }

  const safePage = clampPage(page);
  const total = await countResponses(row.id);
  const detail = mapDetail(row, total);

  const [responses, summaries, invitationStats] = await Promise.all([
    responsesQuery()
      .where(eq(questionnaireResponses.questionnaireId, row.id))
      .orderBy(desc(questionnaireResponses.submittedAt))
      .limit(RESPONSES_PAGE_SIZE)
      .offset((safePage - 1) * RESPONSES_PAGE_SIZE),
    getQuestionSummaries(detail),
    getInvitationStats(row.id),
  ]);

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    canManage: access.canManage,
    questionnaire: detail,
    responses: responses.map(mapResponse),
    summaries,
    invitationStats,
    pagination: { page: safePage, pageSize: RESPONSES_PAGE_SIZE, total },
  };
}

/**
 * What the Report and Customers tabs need: the questionnaire, and its latest
 * responses (up to REPORT_RESPONSES_LIMIT) with who answered. The scoring and
 * charts are calculated from these in analytics.ts.
 */
export async function getQuestionnaireReportData(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireReportData | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const row = await getQuestionnaireRow(access.teamId, questionnaireId);
  if (!row) {
    return {
      message: "This questionnaire doesn't exist in the selected business.",
      notFound: true,
    };
  }

  const total = await countResponses(row.id);
  const [responses, invitationStats] = await Promise.all([
    responsesQuery()
      .where(eq(questionnaireResponses.questionnaireId, row.id))
      .orderBy(desc(questionnaireResponses.submittedAt))
      .limit(REPORT_RESPONSES_LIMIT),
    getInvitationStats(row.id),
  ]);

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    canManage: access.canManage,
    questionnaire: mapDetail(row, total),
    responses: responses.map(mapResponse),
    total,
    truncated: total > responses.length,
    invitationStats,
  };
}

/**
 * One page of the Customers tab. Search and the score band are applied in SQL,
 * so the browser only ever holds the page it is showing. Search looks at the
 * contact details the form collects (the enabled fields), the same ones the
 * table shows.
 */
export async function getQuestionnaireCustomersPage(
  teamId: string,
  questionnaireId: string,
  query: { page?: number; search?: string; band?: "all" | "hi" | "mid" | "lo" } = {},
): Promise<QuestionnaireCustomersPage | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const row = await getQuestionnaireRow(access.teamId, questionnaireId);
  if (!row) {
    return {
      message: "This questionnaire doesn't exist in the selected business.",
      notFound: true,
    };
  }

  const { questions, settings } = splitStored(row.questions);
  const conditions = [eq(questionnaireResponses.questionnaireId, row.id)];

  const band = query.band ?? "all";
  if (band !== "all") {
    const headline = headlineQuestion(questions, settings.metric);
    if (!headline || settings.metric === "none") {
      // No score to band by: nothing can match, as in the table's own rule.
      conditions.push(sql`false`);
    } else {
      const { hiMin, loMax } = bandBounds(settings.metric, ratingLevels(headline));
      // The CASE keeps a non-numeric answer from ever reaching the cast.
      const score = sql`case when jsonb_typeof(${questionnaireResponses.answers} -> ${headline.id}::text) = 'number' then (${questionnaireResponses.answers} ->> ${headline.id}::text)::numeric end`;
      conditions.push(
        band === "hi"
          ? sql`${score} >= ${hiMin}`
          : band === "lo"
            ? sql`${score} <= ${loMax}`
            : sql`${score} > ${loMax} and ${score} < ${hiMin}`,
      );
    }
  }

  const needle = (query.search ?? "").trim().slice(0, 100);
  if (needle) {
    const pattern = `%${needle.replace(/[\\%_]/g, "\\$&")}%`;
    const matches = settings.collect
      .filter((field) => field.enabled)
      .flatMap((field) => [
        ilike(sql`${questionnaireResponses.answers} ->> ${collectAnswerKey(field.id)}::text`, pattern),
        ...(field.id === "name" ? [ilike(contacts.name, pattern)] : []),
        ...(field.id === "email" ? [ilike(sql`${contacts.email}::text`, pattern)] : []),
      ]);
    // No contact details collected means there is nothing to search.
    conditions.push(matches.length ? (or(...matches) as ReturnType<typeof sql>) : sql`false`);
  }
  const where = and(...conditions);

  const db = getDb();
  const [filtered, overall] = await Promise.all([
    db
      .select({ n: count() })
      .from(questionnaireResponses)
      .leftJoin(contacts, eq(contacts.id, questionnaireResponses.contactId))
      .where(where),
    countResponses(row.id),
  ]);
  const total = Number(filtered[0]?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / CUSTOMERS_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), totalPages);

  const rows = await responsesQuery()
    .where(where)
    .orderBy(desc(questionnaireResponses.submittedAt), desc(questionnaireResponses.id))
    .limit(CUSTOMERS_PAGE_SIZE)
    .offset((page - 1) * CUSTOMERS_PAGE_SIZE);

  return {
    rows: rows.map(mapResponse),
    pagination: { page, pageSize: CUSTOMERS_PAGE_SIZE, total },
    overall,
  };
}

/**
 * Everything the CSV export needs: every response (oldest first), and the
 * column list — the CURRENT questions first, then any since-removed question
 * that still has answers, under the label it was answered with. The caller has
 * already resolved access; this only reads.
 */
export async function getQuestionnaireExport(
  row: QuestionnaireRow,
): Promise<{
  columns: QuestionDefinition[];
  responses: QuestionnaireResponseRecord[];
}> {
  const rows = await responsesQuery()
    .where(eq(questionnaireResponses.questionnaireId, row.id))
    .orderBy(questionnaireResponses.submittedAt);

  const { questions: current, settings } = splitStored(row.questions);
  const columns: QuestionDefinition[] = [
    ...collectQuestions(settings),
    ...answerableQuestions(current),
  ];
  const known = new Set(columns.map((question) => question.id));
  for (const { response } of rows) {
    for (const question of response.questionsSnapshot ?? []) {
      if (question.type !== "section" && !known.has(question.id)) {
        known.add(question.id);
        columns.push(question);
      }
    }
  }

  return { columns, responses: rows.map(mapResponse) };
}

/* ── Public ────────────────────────────────────────────────────────────── */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isWellFormedToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export type ResolvedToken = {
  row: QuestionnaireRow;
  businessName: string;
  /** Set when the token is a personal link rather than the shared one. */
  invitation: QuestionnaireInvitationRow | null;
};

/**
 * The questionnaire behind a link token, with its team. A token is either the
 * questionnaire's shared link (anonymous) or a personal invitation (one send,
 * tied to a conversation / ticket, answerable once). Both are random 24-char
 * strings from the same generator, so one lookup order is as good as another;
 * personal links are checked first because they are the common case.
 */
export async function getQuestionnaireByToken(
  token: string,
): Promise<ResolvedToken | null> {
  if (!isDbConfigured() || !isWellFormedToken(token)) return null;
  const db = getDb();

  const [personal] = await db
    .select({
      row: questionnaires,
      businessName: teams.name,
      invitation: questionnaireInvitations,
    })
    .from(questionnaireInvitations)
    .innerJoin(
      questionnaires,
      eq(questionnaires.id, questionnaireInvitations.questionnaireId),
    )
    .innerJoin(teams, eq(teams.id, questionnaires.teamId))
    .where(
      and(
        eq(questionnaireInvitations.token, token),
        eq(questionnaires.isDeleted, false),
      ),
    )
    .limit(1);
  if (personal) return personal;

  const [shared] = await db
    .select({ row: questionnaires, businessName: teams.name })
    .from(questionnaires)
    .innerJoin(teams, eq(teams.id, questionnaires.teamId))
    .where(
      and(
        eq(questionnaires.publicToken, token),
        eq(questionnaires.isDeleted, false),
      ),
    )
    .limit(1);
  return shared ? { ...shared, invitation: null } : null;
}

/**
 * What the public page shows for a token. A draft is reported as not found:
 * from the outside it does not exist yet. A personal link that was already
 * used says so, rather than showing a form that would be refused.
 */
export async function getPublicQuestionnaireState(
  token: string,
): Promise<PublicQuestionnaireState> {
  const found = await getQuestionnaireByToken(token);
  if (!found || found.row.status === "draft") {
    return { state: "not_found" };
  }

  const { row, businessName, invitation } = found;
  if (invitation?.respondedAt) {
    return { state: "already_answered", title: row.title, businessName };
  }

  const { questions, settings } = splitStored(row.questions);
  if (row.status === "closed" || isPastCloseDate(settings)) {
    return { state: "closed", title: row.title, businessName };
  }

  const gate = await checkQuestionnaireGate(row.teamId);
  if (!gate.allowed) {
    return { state: "unavailable", title: row.title, businessName };
  }

  return {
    state: "open",
    questionnaire: {
      // The token the visitor came in on, so the submit is attributed to it.
      token,
      title: row.title,
      description: row.description,
      questions,
      settings,
      businessName,
    },
  };
}
