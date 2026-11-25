import { z } from "zod";

const starTemplateSchema = z.object({
  aiGuide: z.string().max(4000),
  savedReply: z.string().max(4000),
});

export const reviewsConfigSchema = z.object({
  replyMode: z.enum(["ai", "saved"]),
  escalation: z.object({
    ticketFor1Star: z.boolean(),
    ticketFor2Star: z.boolean(),
    triggerWords: z.array(z.string().max(80)).max(50),
  }),
  approvalWorkflow: z.enum(["auto", "below3", "all"]),
  behaviour: z.object({
    autoTranslate: z.boolean(),
    skipAnonymous: z.boolean(),
    includeBusinessName: z.boolean(),
    replyDelayMinutes: z.number().int().min(0).max(1440),
    replyLength: z.enum(["short", "medium", "long"]),
  }),
  useKnowledgeBase: z.boolean(),
  templates: z.object({
    "1": starTemplateSchema,
    "2": starTemplateSchema,
    "3": starTemplateSchema,
    "4": starTemplateSchema,
    "5": starTemplateSchema,
  }),
});

export type ReviewsConfigInput = z.infer<typeof reviewsConfigSchema>;

export const REVIEW_CHANNEL_SOURCES = [
  "GOOGLE",
  "TRUSTPILOT",
  "TRIPADVISOR",
  "BOOKING",
  "YELP",
  "AIRBNB",
  "CUSTOM",
] as const;

export const channelConnectionSchema = z.object({
  source: z.enum(REVIEW_CHANNEL_SOURCES),
  isConnected: z.boolean(),
  externalAccountRef: z.string().max(500).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  /**
   * Provider tokens (API keys etc.) — stored in Supabase Vault, never on the
   * row. Empty values mean "keep the saved one".
   */
  credentials: z.record(z.string(), z.string().max(4000)).optional(),
});

export type ChannelConnectionInput = z.infer<typeof channelConnectionSchema>;
