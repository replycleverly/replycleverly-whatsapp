/**
 * Questionnaire schema: forms a business builds and shares by public link, and
 * the responses they collect. Mirror of
 * supabase/migrations/20261013000000_questionnaires.sql.
 *
 * Questions are a jsonb array on the questionnaire row (the builder saves the
 * whole form at once); every write is validated by
 * lib/questionnaires/validation.ts. Each response carries a snapshot of the
 * questions as answered, so editing a published form never re-labels an old
 * answer.
 */
import {
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  AnswerValue,
  AutomationTrigger,
  InvitationChannel,
  InvitationStatus,
  InvitationTrigger,
  QuestionDefinition,
  QuestionnaireStatus,
  ResponseSource,
} from "../questionnaires/definitions";
import {
  contacts,
  conversations,
  teams,
  tickets,
  userProfile,
} from "./schema";
import type { StoredQuestion } from "../questionnaires/settings";
import { createUuidV7 } from "../uuid";

export const questionnaires = pgTable(
  "questionnaires",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    thankYouMessage: text("thank_you_message"),
    /** The questions, plus one reserved settings entry: read with splitStored. */
    questions: jsonb("questions")
      .$type<StoredQuestion[]>()
      .notNull()
      .default([]),
    status: text("status")
      .$type<QuestionnaireStatus>()
      .notNull()
      .default("draft"),
    /** The unguessable part of the public link — never the row id. */
    publicToken: text("public_token").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("questionnaires_public_token_unique").on(table.publicToken),
    index("questionnaires_team_idx").on(table.teamId, table.createdAt),
  ],
);
export type QuestionnaireRow = typeof questionnaires.$inferSelect;

/**
 * One send of a questionnaire to one customer. The token is their personal
 * link; a response through it is attributed to the conversation / ticket /
 * contact and can be submitted once. Mirror of
 * supabase/migrations/20261013000100_questionnaire_invitations.sql.
 */
export const questionnaireInvitations = pgTable(
  "questionnaire_invitations",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    questionnaireId: uuid("questionnaire_id")
      .notNull()
      .references(() => questionnaires.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    channel: text("channel").$type<InvitationChannel>().notNull(),
    trigger: text("trigger")
      .$type<InvitationTrigger>()
      .notNull()
      .default("manual"),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    recipientEmail: text("recipient_email"),
    sentBy: uuid("sent_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    status: text("status")
      .$type<InvitationStatus>()
      .notNull()
      .default("pending"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("questionnaire_invitations_token_unique").on(table.token),
    index("questionnaire_invitations_questionnaire_idx").on(
      table.questionnaireId,
      table.createdAt,
    ),
  ],
);
export type QuestionnaireInvitationRow =
  typeof questionnaireInvitations.$inferSelect;

export const questionnaireResponses = pgTable(
  "questionnaire_responses",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    questionnaireId: uuid("questionnaire_id")
      .notNull()
      .references(() => questionnaires.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    answers: jsonb("answers")
      .$type<Record<string, AnswerValue>>()
      .notNull()
      .default({}),
    questionsSnapshot: jsonb("questions_snapshot")
      .$type<QuestionDefinition[]>()
      .notNull()
      .default([]),
    source: text("source").$type<ResponseSource>().notNull().default("link"),
    /** Set when answered through a personal link; one response per invitation. */
    invitationId: uuid("invitation_id").references(
      () => questionnaireInvitations.id,
      { onDelete: "set null" },
    ),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    ticketId: uuid("ticket_id").references(() => tickets.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("questionnaire_responses_questionnaire_idx").on(
      table.questionnaireId,
      table.submittedAt,
    ),
    index("questionnaire_responses_team_idx").on(
      table.teamId,
      table.submittedAt,
    ),
  ],
);
export type QuestionnaireResponseRow =
  typeof questionnaireResponses.$inferSelect;

/** Per-business automatic sends, one row per trigger. Off by default. */
export const questionnaireAutomations = pgTable(
  "questionnaire_automations",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    trigger: text("trigger").$type<AutomationTrigger>().notNull(),
    questionnaireId: uuid("questionnaire_id").references(
      () => questionnaires.id,
      { onDelete: "set null" },
    ),
    isEnabled: boolean("is_enabled").notNull().default(false),
    message: text("message"),
    subject: text("subject"),
    updatedBy: uuid("updated_by").references(() => userProfile.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.trigger] })],
);
export type QuestionnaireAutomationRow =
  typeof questionnaireAutomations.$inferSelect;
