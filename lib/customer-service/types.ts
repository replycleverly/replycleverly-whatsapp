import type { CustomerServiceConfig } from "@/lib/ai-setup/types";

/** Steps in the Customer Service setup wizard. */
export type CustomerServiceWizardStep = {
  id: number;
  label: string;
};

export const CUSTOMER_SERVICE_WIZARD_STEPS: CustomerServiceWizardStep[] = [
  { id: 1, label: "Triggers & Alerts" },
  { id: 2, label: "General" },
  { id: 3, label: "Tickets" },
  { id: 4, label: "Email Templates" },
];

/** Email address alerts are always sent from. */
export const ALERT_FROM_ADDRESS = "alert@replycleverly.com";

/** Template variables available across all email templates. */
export const EMAIL_TEMPLATE_VARIABLES = [
  "{ticket_id}",
  "{customer_name}",
  "{support_team_name}",
  "{resolution_note}",
] as const;

/**
 * Cap on escalation trigger words per business (Triggers & Alerts). Every
 * customer message is matched against the whole list in the chat worker before
 * any AI runs, so the list is kept short deliberately: a handful of decisive
 * words beats a long one that escalates everything. Enforced on save
 * (`customerServiceSaveSchema`), in the UI (TagInput `maxItems`), and clamped
 * on read so a legacy over-long list can still be saved after trimming.
 */
export const MAX_TRIGGER_WORDS = 20;

export const TICKET_PRIORITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
] as const;

/**
 * State of the team's ticket numbering counter (team_ticket_counters).
 * `initiated` becomes true when the first ticket number is issued — from that
 * point the configured start number is locked (the prefix stays editable).
 */
export type TicketCounterState = {
  initiated: boolean;
  /** The number the next ticket will receive (null until initiated). */
  nextNumber: number | null;
};

/** Successful load of the per-team Customer Service config. */
export type CustomerServiceConfigData = {
  teamId: string;
  teamName: string;
  config: CustomerServiceConfig;
  /**
   * Whether the business has working SMTP (enabled + host + fromEmail). Team
   * alert emails go out over the business's OWN SMTP, so the Triggers & Alerts
   * step disables that section until this is true — otherwise the toggle would
   * promise emails that can never be delivered.
   */
  smtpConfigured: boolean;
};

/**
 * Whether the AI Agent's "Create a ticket" fallback would actually reach
 * anyone. The ticket itself is always written (and always visible on the
 * Tickets page); what the owner can silently get wrong is the notification
 * side — the bell alert and the team email both come from Customer Service →
 * Triggers & Alerts, and the email additionally needs the business's SMTP.
 * Mirrors the runtime gates in `dispatchTicketRaisedNotifications` and the
 * worker's alert insert.
 */
export type TicketFallbackReadiness = {
  /** Someone finds out: the bell alert is on, or the team email can go out. */
  teamNotified: boolean;
  dashboardAlertsEnabled: boolean;
  emailAlertsEnabled: boolean;
  /** At least one non-empty address in the alert recipient list. */
  hasAlertRecipients: boolean;
  /** Same test as the Triggers & Alerts step: enabled + host + fromEmail. */
  smtpConfigured: boolean;
};

/** Failure loading the config (or scope denial). */
export type CustomerServiceConfigError = {
  message: string;
  denied?: boolean;
};

/** Result of a save mutation. */
export type CustomerServiceSaveResult =
  | { success: string; denied?: never; error?: never }
  | { error: string; denied?: boolean; success?: never };

export function isCustomerServiceConfigError(
  data: CustomerServiceConfigData | CustomerServiceConfigError,
): data is CustomerServiceConfigError {
  return "message" in data && !("config" in data);
}
