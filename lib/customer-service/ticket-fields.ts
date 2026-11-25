import {
  STANDARD_TICKET_FIELDS,
  TICKET_FIELD_TYPES,
  type TicketFieldDefinition,
  type TicketFieldType,
  type TicketFieldsConfig,
  defaultTicketFields,
} from "@/lib/ai-setup/types";

/**
 * Ticket fields live in their own column, `teams.ticket_fields`
 * (drizzle/teams_ticket_fields_column.sql).
 *
 * A legacy fallback reads the old `customer_service_config.ticketFields`
 * location for any team the migration's strip step has not reached, so this
 * code is safe to run before/after that step — same arrangement as
 * `mergeEmailTemplates` in ./email-templates.
 *
 * Not `server-only`: pure normalizers shared with the wizard; only the callers
 * touch the DB.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFieldType(raw: unknown): TicketFieldType {
  return TICKET_FIELD_TYPES.includes(raw as TicketFieldType)
    ? (raw as TicketFieldType)
    : "text";
}

/**
 * Normalize one stored additional field. Anything missing or malformed is
 * replaced rather than dropped, so a bad row degrades to a usable field instead
 * of silently losing the business's configuration.
 */
function normalizeAdditionalField(raw: Record<string, unknown>): TicketFieldDefinition {
  return {
    key:
      typeof raw.key === "string" && raw.key.length > 0
        ? raw.key
        : crypto.randomUUID(),
    label: typeof raw.label === "string" ? raw.label : "",
    type: asFieldType(raw.type),
    required: typeof raw.required === "boolean" ? raw.required : false,
  };
}

/**
 * Normalize a stored ticket-fields object.
 *
 * `standard` is always rebuilt from STANDARD_TICKET_FIELDS and never read from
 * the row: those four are always collected and always required, so a stale or
 * hand-edited value must not be able to weaken them.
 */
function normalizeTicketFields(raw: unknown): TicketFieldsConfig {
  const stored = isRecord(raw) ? raw : {};

  // `additional` is the current key; `custom` is the pre-migration name.
  const rawAdditional = Array.isArray(stored.additional)
    ? stored.additional
    : Array.isArray(stored.custom)
      ? stored.custom
      : null;

  return {
    standard: defaultTicketFields().standard,
    additional: rawAdditional
      ? rawAdditional.filter(isRecord).map(normalizeAdditionalField)
      : [],
  };
}

/**
 * Resolve a team's ticket fields: the dedicated column wins, the legacy
 * `customer_service_config.ticketFields` key is the fallback, canonical
 * standard fields fill the rest.
 *
 * @param stored - raw `teams.ticket_fields`.
 * @param legacyCsConfig - raw `teams.customer_service_config` (pre-migration).
 */
export function mergeTicketFields(
  stored: unknown,
  legacyCsConfig?: unknown,
): TicketFieldsConfig {
  if (isRecord(stored)) {
    return normalizeTicketFields(stored);
  }
  const legacy = isRecord(legacyCsConfig) ? legacyCsConfig : {};
  return normalizeTicketFields(legacy.ticketFields);
}

/** Every field a ticket carries, standard first — the order the UI renders. */
export function allTicketFields(
  config: TicketFieldsConfig,
): TicketFieldDefinition[] {
  return [...config.standard, ...config.additional];
}

/** Human label for a field type, for dropdowns and ticket rendering. */
export function ticketFieldTypeLabel(type: TicketFieldType): string {
  switch (type) {
    case "email":
      return "Email";
    case "phone":
      return "Phone";
    case "number":
      return "Number";
    case "date":
      return "Date";
    default:
      return "Text";
  }
}

export { STANDARD_TICKET_FIELDS };
