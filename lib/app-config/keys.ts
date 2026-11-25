/**
 * The catalogue of app-level (platform-wide) config keys.
 *
 * A key exists in exactly two places: here, and — once an operator has changed
 * it — as a row in `public.app_config`. The row is optional by design: a MISSING
 * row means "use the default below", which is what makes adding a key a code
 * change with no migration and removing one a rollback rather than an outage.
 *
 * Keep this list short. A setting that varies per business belongs on `teams`
 * (e.g. `is_kb_upload_enabled`) and a per-tenant one on `organizations`; this is
 * only for values that are the same for every tenant and must be changeable
 * without a deploy.
 *
 * NEVER put a secret here or in the table — see lib/app-config/index.ts.
 */

import {
  DEFAULT_ALLOWED_FILE_TYPES,
  DEFAULT_ALLOWED_IMAGE_TYPES,
  DEFAULT_MAX_FILE_MB,
  DEFAULT_MAX_IMAGE_MB,
} from "@/lib/knowledge/upload-limits";

/** Dotted lowercase identifiers, matching the app_config_key_format CHECK. */
export const APP_CONFIG_KEYS = {
  /**
   * Platform-wide kill switch for adding knowledge base material. `false` stops
   * ingestion for EVERY business at once — the switch to reach for when the
   * extraction or embedding pipeline is degraded and new uploads would pile up
   * unprocessed. Retrieval is untouched: every business keeps answering from
   * what it has already indexed.
   *
   * The per-business equivalent is `teams.is_kb_upload_enabled`; both must be
   * true for an upload to proceed (see lib/knowledge/upload-gate.ts).
   */
  KNOWLEDGE_UPLOAD_ENABLED: "knowledge.upload_enabled",

  /**
   * Largest knowledge FILE a business may upload, in megabytes (a number > 0).
   * Applies to every business. A missing or malformed value is
   * DEFAULT_MAX_FILE_MB. The rules are in lib/knowledge/upload-limits.ts, the
   * reader in lib/knowledge/upload-limits-config.ts.
   */
  KNOWLEDGE_MAX_FILE_MB: "knowledge.max_file_mb",

  /** Largest knowledge IMAGE, in megabytes. Same rules as the file limit. */
  KNOWLEDGE_MAX_IMAGE_MB: "knowledge.max_image_mb",

  /**
   * MIME types a knowledge FILE upload may have — a JSON list of strings. An
   * empty or malformed list is the default list, never "allow nothing" (that is
   * what `knowledge.upload_enabled` is for).
   */
  KNOWLEDGE_ALLOWED_FILE_TYPES: "knowledge.allowed_file_types",

  /** MIME types a knowledge IMAGE upload may have. Same rules as the file list. */
  KNOWLEDGE_ALLOWED_IMAGE_TYPES: "knowledge.allowed_image_types",

  /**
   * Platform-wide kill switch for appointment booking. `false` stops EVERY
   * business from taking new bookings at once — the switch to reach for when a
   * calendar provider is degraded and confirmations would be written against
   * stale availability. Reading and cancelling existing appointments is
   * untouched: a customer who already has an appointment keeps it, and the
   * clinic can still see its day.
   *
   * The per-business equivalent is `teams.is_booking_enabled`; both must be
   * true for a booking to proceed (see lib/booking/eligibility.ts).
   */
  BOOKING_ENABLED: "booking.enabled",

  /**
   * Platform-wide kill switch for ticket creation. `false` stops EVERY business
   * from opening NEW tickets at once — agent-created and the AI/queue paths in
   * `workers/rc-widget-websocket` (which read this key too). Existing tickets
   * stay readable and manageable.
   *
   * The per-business equivalent is `teams.is_tickets_enabled`; both must be
   * true for a ticket to be opened (see lib/tickets/eligibility.ts).
   */
  TICKETS_ENABLED: "tickets.enabled",

  /**
   * Platform-wide kill switch for AI labelling. `false` stops the chat worker
   * from applying labels to conversations for EVERY business at once — the
   * switch to reach for if the model starts mislabelling. Labels already on
   * conversations, and manual labelling, are untouched.
   *
   * The per-label opt-in is `conversation_labels.ai_hint`: a label without a
   * hint is never offered to the AI. READ by `workers/rc-widget-websocket`
   * (utils/ai-labelling-runner.ts), not by the dashboard; declared here so it
   * has a default and a place in the catalogue.
   */
  AI_LABELLING_ENABLED: "labels.ai_enabled",

  /**
   * Staff addresses emailed when a customer requests WhatsApp setup — a JSON
   * list of emails, edited from the admin panel. Replaces the
   * ONBOARDING_NOTIFY_EMAILS env var, which is still honoured as a fallback
   * while this list is empty. See lib/channels/whatsapp/onboarding-request.ts.
   */
  WHATSAPP_ONBOARDING_NOTIFY_EMAILS: "whatsapp.onboarding_notify_emails",

  /**
   * Platform-wide kill switch for questionnaires. `false` stops EVERY business
   * from creating or publishing questionnaires and every public link from
   * taking new answers. Existing questionnaires and their responses stay
   * readable, editable and exportable.
   *
   * The per-business equivalent is `teams.is_questionnaires_enabled`; both
   * must be true (see lib/questionnaires/gate.ts).
   */
  QUESTIONNAIRES_ENABLED: "questionnaires.enabled",

  /**
   * Platform-wide kill switch for AI-initiated ACTIONS on businesses' external
   * APIs (operations with `interaction_type = 'action'`: creating a booking,
   * cancelling an order, opening a ticket…). `false` stops every business's AI
   * from changing anything in an external system at once; read-only lookups
   * keep working. READ by `workers/rc-widget-websocket`
   * (utils/external-api.ts), not by the dashboard; declared here so it has a
   * default and a place in the catalogue.
   */
  EXTERNAL_API_ACTIONS_ENABLED: "external_api.actions_enabled",

  /**
   * Platform default for how many consecutive failed renewal attempts (one per
   * day) an organization gets before its subscription is dropped to Free — a
   * whole number 1-30. A missing or malformed value is 5. The per-organization
   * override is `organizations.billing_grace_attempts`; see
   * lib/billing/grace-attempts.ts.
   */
  BILLING_GRACE_ATTEMPTS: "billing.grace_attempts",
} as const;

export type AppConfigKey =
  (typeof APP_CONFIG_KEYS)[keyof typeof APP_CONFIG_KEYS];

/**
 * What each key means when its row is absent. These are the values the product
 * shipped with, so an empty `app_config` table behaves exactly like the code did
 * before the table existed.
 */
export const APP_CONFIG_DEFAULTS: Record<AppConfigKey, unknown> = {
  [APP_CONFIG_KEYS.KNOWLEDGE_UPLOAD_ENABLED]: true,
  [APP_CONFIG_KEYS.KNOWLEDGE_MAX_FILE_MB]: DEFAULT_MAX_FILE_MB,
  [APP_CONFIG_KEYS.KNOWLEDGE_MAX_IMAGE_MB]: DEFAULT_MAX_IMAGE_MB,
  [APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_FILE_TYPES]: [...DEFAULT_ALLOWED_FILE_TYPES],
  [APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_IMAGE_TYPES]: [
    ...DEFAULT_ALLOWED_IMAGE_TYPES,
  ],
  [APP_CONFIG_KEYS.BOOKING_ENABLED]: true,
  [APP_CONFIG_KEYS.TICKETS_ENABLED]: true,
  [APP_CONFIG_KEYS.AI_LABELLING_ENABLED]: true,
  [APP_CONFIG_KEYS.WHATSAPP_ONBOARDING_NOTIFY_EMAILS]: [],
  [APP_CONFIG_KEYS.QUESTIONNAIRES_ENABLED]: true,
  [APP_CONFIG_KEYS.EXTERNAL_API_ACTIONS_ENABLED]: true,
  [APP_CONFIG_KEYS.BILLING_GRACE_ATTEMPTS]: 5,
};
