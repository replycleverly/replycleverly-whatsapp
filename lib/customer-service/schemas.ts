import { z } from "zod";

import {
  TICKET_FIELD_TYPES,
  TICKET_CSAT_RATING_STYLES,
} from "@/lib/ai-setup/types";
import { MAX_TRIGGER_WORDS } from "@/lib/customer-service/types";

const templateSchema = z.object({
  enabled: z.boolean(),
  subject: z.string().max(998, "Subject is too long."),
  body: z.string().max(20000, "Body is too long."),
});

const customTemplateSchema = z.object({
  name: z.string().max(120),
  subject: z.string().max(998, "Subject is too long."),
  body: z.string().max(20000, "Body is too long."),
  enabled: z.boolean(),
});

// SLA targets are whole minutes (0 = no target). Capped at ~180 days so the
// stored value stays a sane interval when the DB trigger turns it into a
// deadline (created_at + N minutes).
const SLA_MAX_MINUTES = 180 * 24 * 60;
const slaMinutesSchema = z
  .number()
  .int("Enter whole minutes.")
  .min(0, "Minutes cannot be negative.")
  .max(SLA_MAX_MINUTES, "That target is too large.");
const slaTargetSchema = z.object({
  firstResponseMinutes: slaMinutesSchema,
  resolutionMinutes: slaMinutesSchema,
});

/**
 * A business-defined ticket field. Only the standard four are fixed; these
 * carry a label, a data type and whether the customer must supply them.
 */
const additionalTicketFieldSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().trim().min(1, "Give every field a label.").max(120),
  // Defaulted so rows written before the type dropdown existed still parse.
  type: z.enum(TICKET_FIELD_TYPES).default("text"),
  required: z.boolean(),
});

export const customerServiceSaveSchema = z.object({
  triggersAlerts: z.object({
    frustrationEscalation: z.boolean(),
    triggerWords: z
      .array(z.string().trim().max(120))
      .max(
        MAX_TRIGGER_WORDS,
        `You can add up to ${MAX_TRIGGER_WORDS} trigger words.`,
      ),
    alertRecipients: z
      .array(z.string().trim().email("Enter a valid email address.").max(254))
      .max(100),
    alertOnAllSentiments: z.boolean(),
    emailAlertsEnabled: z.boolean(),
    dashboardAlertsEnabled: z.boolean(),
  }),
  general: z.object({
    slaTargets: z.object({
      LOW: slaTargetSchema,
      MEDIUM: slaTargetSchema,
      HIGH: slaTargetSchema,
      URGENT: slaTargetSchema,
    }),
    aiCanCloseTickets: z.boolean(),
  }),
  // `standard` is not accepted from the client: those four are always collected
  // and always required, so the server rebuilds them from the canonical list.
  ticketFields: z.object({
    additional: z.array(additionalTicketFieldSchema).max(50),
  }),
  emailTemplates: z.object({
    ticketCreated: templateSchema,
    ticketResolved: templateSchema,
    couldNotReach: templateSchema,
    customTemplates: z.array(customTemplateSchema).max(50),
  }),
  // Post-chat CSAT is edited in AI Agent → Data Collection (see
  // lib/ai-agent/schemas.ts) and only kept here so payloads saved before the
  // move still parse; this wizard no longer sends it.
  csat: z
    .object({
      enabled: z.boolean(),
      promptMessage: z
        .string()
        .trim()
        .min(1, "Enter a CSAT prompt message.")
        .max(2000),
      ratingStyle: z.enum(TICKET_CSAT_RATING_STYLES).optional(),
    })
    .optional(),
  // Ticket CSAT (email), persisted to its own teams.ticket_config column.
  ticketConfig: z.object({
    csat: z.object({
      enabled: z.boolean(),
      emailSubject: z
        .string()
        .trim()
        .min(1, "Enter a CSAT email subject.")
        .max(998, "Subject is too long."),
      emailBody: z
        .string()
        .trim()
        .min(1, "Enter a CSAT email message.")
        .max(20000, "Message is too long."),
      ratingStyle: z.enum(TICKET_CSAT_RATING_STYLES),
    }),
  }),
});

export type CustomerServiceSaveInput = z.infer<
  typeof customerServiceSaveSchema
>;

/**
 * Per-business SMTP settings submitted from the Integrations form.
 *
 * `password` is OPTIONAL: the client never receives the stored password, so on
 * edit it submits an empty string to mean "keep the saved password". A
 * non-empty value replaces it. The mutation enforces this; the schema only
 * validates shape/length.
 */
export const smtpSaveSchema = z.object({
  enabled: z.boolean(),
  host: z.string().trim().max(255),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: z.string().trim().max(255),
  password: z.string().max(2000).optional(),
  fromName: z.string().trim().max(120),
  fromEmail: z
    .string()
    .trim()
    .max(254)
    .refine((v) => v === "" || z.string().email().safeParse(v).success, {
      message: "Enter a valid From email address.",
    }),
});

export type SmtpSaveInput = z.infer<typeof smtpSaveSchema>;
