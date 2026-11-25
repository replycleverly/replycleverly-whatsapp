import {
  type CustomerServiceEmailTemplates,
  defaultEmailTemplates,
} from "@/lib/ai-setup/types";

/**
 * Customer Service email templates now live in their own column,
 * `teams.email_templates` (drizzle/teams_email_templates_column.sql).
 *
 * A legacy fallback reads the old `customer_service_config.emailTemplates`
 * location for any team the migration's final strip step has not reached, so
 * this code is safe to run before/after that step — same arrangement as
 * `lib/email/config.ts` for SMTP.
 *
 * Not `server-only`: the rendering helpers are pure and shared with client
 * previews; only the callers touch the DB.
 */

export type EmailTemplateVars = {
  ticketId: string;
  customerName: string;
  supportTeamName: string;
  resolutionNote: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeTemplate(
  raw: unknown,
  fallback: { enabled: boolean; subject: string; body: string },
): { enabled: boolean; subject: string; body: string } {
  if (!isRecord(raw)) return { ...fallback };
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
    subject: typeof raw.subject === "string" ? raw.subject : fallback.subject,
    body: typeof raw.body === "string" ? raw.body : fallback.body,
  };
}

/** Normalize one stored templates object over the canonical defaults. */
function mergeTemplatesObject(raw: unknown): CustomerServiceEmailTemplates {
  const defaults = defaultEmailTemplates();
  const stored = isRecord(raw) ? raw : {};

  const customTemplates = Array.isArray(stored.customTemplates)
    ? stored.customTemplates.filter(isRecord).map((tpl) => ({
        name: typeof tpl.name === "string" ? tpl.name : "",
        subject: typeof tpl.subject === "string" ? tpl.subject : "",
        body: typeof tpl.body === "string" ? tpl.body : "",
        enabled: typeof tpl.enabled === "boolean" ? tpl.enabled : true,
      }))
    : defaults.customTemplates;

  return {
    ticketCreated: mergeTemplate(stored.ticketCreated, defaults.ticketCreated),
    ticketResolved: mergeTemplate(
      stored.ticketResolved,
      defaults.ticketResolved,
    ),
    couldNotReach: mergeTemplate(stored.couldNotReach, defaults.couldNotReach),
    customTemplates,
  };
}

/**
 * Resolve a team's templates: the dedicated column wins, the legacy
 * `customer_service_config.emailTemplates` key is the fallback, defaults fill
 * whatever is still missing.
 *
 * @param stored - raw `teams.email_templates`.
 * @param legacyCsConfig - raw `teams.customer_service_config` (pre-migration).
 */
export function mergeEmailTemplates(
  stored: unknown,
  legacyCsConfig?: unknown,
): CustomerServiceEmailTemplates {
  if (isRecord(stored)) {
    return mergeTemplatesObject(stored);
  }
  const legacy = isRecord(legacyCsConfig) ? legacyCsConfig : {};
  return mergeTemplatesObject(legacy.emailTemplates);
}

/**
 * Replace the `{snake_case}` variables every template supports. Single
 * implementation — lib/tickets/actions.ts and the no-response cron both used to
 * carry their own copy.
 */
export function renderEmailTemplate(
  text: string,
  vars: EmailTemplateVars,
): string {
  return text
    .split("{ticket_id}")
    .join(vars.ticketId)
    .split("{customer_name}")
    .join(vars.customerName)
    .split("{support_team_name}")
    .join(vars.supportTeamName)
    .split("{resolution_note}")
    .join(vars.resolutionNote)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plain-text template body → minimal safe HTML. */
export function templateBodyToHtml(body: string): string {
  const escaped = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<p>${escaped.replace(/\n/g, "<br>")}</p>`;
}

/** First name for `{customer_name}`, with the shared "there" fallback. */
export function templateFirstName(name: string | null | undefined): string {
  return (name ?? "").split(" ")[0]?.trim() || "there";
}
