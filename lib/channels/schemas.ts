import { z } from "zod";

/**
 * Zod schemas for chat channel connection inputs (mirrors the reviews
 * pattern in lib/reviews/reviews-config-schemas.ts). Server actions are
 * network-callable, so limits are enforced here at runtime — the dialog's
 * input maxLength attributes are convenience only.
 */

export const CHANNEL_EXTERNAL_ID_MAX = 255;
export const CHANNEL_DISPLAY_NAME_MAX = 120;
export const CHANNEL_CREDENTIAL_VALUE_MAX = 4000;
const CREDENTIAL_KEY_MAX = 64;
const CREDENTIAL_MAX_KEYS = 20;

/** Provider tokens keyed per lib/channels/catalog.ts field specs. */
export const channelCredentialsSchema = z
  .record(
    z.string().min(1).max(CREDENTIAL_KEY_MAX),
    z
      .string()
      .max(
        CHANNEL_CREDENTIAL_VALUE_MAX,
        `Credential values must be ${CHANNEL_CREDENTIAL_VALUE_MAX} characters or fewer.`,
      ),
  )
  .refine((value) => Object.keys(value).length <= CREDENTIAL_MAX_KEYS, {
    message: "Too many credential fields.",
  });

export const createChannelConnectionSchema = z.object({
  channel: z.string().trim().min(1).max(40),
  externalId: z
    .string()
    .trim()
    .min(1, "Enter the provider account ID.")
    .max(
      CHANNEL_EXTERNAL_ID_MAX,
      `The account ID must be ${CHANNEL_EXTERNAL_ID_MAX} characters or fewer.`,
    ),
  displayName: z
    .string()
    .trim()
    .max(
      CHANNEL_DISPLAY_NAME_MAX,
      `The display name must be ${CHANNEL_DISPLAY_NAME_MAX} characters or fewer.`,
    )
    .optional(),
  credentials: channelCredentialsSchema.optional(),
});

/** Update: externalId may be omitted/empty to keep the saved one. */
export const updateChannelConnectionSchema = createChannelConnectionSchema
  .omit({ channel: true })
  .extend({
    externalId: z
      .string()
      .trim()
      .max(
        CHANNEL_EXTERNAL_ID_MAX,
        `The account ID must be ${CHANNEL_EXTERNAL_ID_MAX} characters or fewer.`,
      )
      .optional(),
  });

export type CreateChannelConnectionInput = z.infer<
  typeof createChannelConnectionSchema
>;
export type UpdateChannelConnectionInput = z.infer<
  typeof updateChannelConnectionSchema
>;

/** Nango connection ids are opaque; bound the length as a sanity guard. */
const NANGO_CONNECTION_ID_MAX = 255;

/**
 * Finalize a Nango-OAuth channel connection. The browser only ever sends the
 * Nango connection id plus the chosen target (externalId) — provider tokens are
 * fetched from Nango and derived server-side, never round-tripped through here.
 */
export const finalizeNangoChannelSchema = z.object({
  channel: z.string().trim().min(1).max(40),
  nangoConnectionId: z
    .string()
    .trim()
    .min(1, "Missing OAuth connection.")
    .max(NANGO_CONNECTION_ID_MAX),
  externalId: z
    .string()
    .trim()
    .min(1, "Choose an account to connect.")
    .max(CHANNEL_EXTERNAL_ID_MAX),
  displayName: z
    .string()
    .trim()
    .max(
      CHANNEL_DISPLAY_NAME_MAX,
      `The display name must be ${CHANNEL_DISPLAY_NAME_MAX} characters or fewer.`,
    )
    .optional(),
});

export type FinalizeNangoChannelInput = z.infer<
  typeof finalizeNangoChannelSchema
>;
