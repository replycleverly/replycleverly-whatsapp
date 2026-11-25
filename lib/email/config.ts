import "server-only";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import { validateRequestedTeamId } from "@/lib/team/validation";
import {
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
  smtpSecretName,
} from "@/lib/integrations/vault";
import { smtpSaveSchema } from "@/lib/customer-service/schemas";
import type { CustomerServiceSaveResult } from "@/lib/customer-service/types";

import type { SmtpVerification } from "./types";

/**
 * Email delivery config lives in its own `teams.email_config` jsonb column,
 * separate from the Customer Service blob. The non-secret SMTP settings live
 * here; the SMTP PASSWORD lives in Supabase Vault under `smtp_<teamId>` (see
 * lib/integrations/vault.ts) and is resolved only at send time.
 *
 * A legacy fallback reads the old `customer_service_config.smtp` location while
 * the data migration (drizzle/email_config_vault_migration.sql) has not yet
 * moved a given team — so this code is safe to run before/after the migration.
 */

/** Non-secret SMTP settings (SmtpConfig minus the password). */
export type SmtpSettings = {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  fromName: string;
  fromEmail: string;
};

export type EmailConfig = { smtp: SmtpSettings };

function mergeVerification(raw: unknown): SmtpVerification | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.at !== "string" || typeof raw.ok !== "boolean") return null;
  return {
    at: raw.at,
    ok: raw.ok,
    to: typeof raw.to === "string" ? raw.to : "",
    ...(typeof raw.error === "string" && raw.error
      ? { error: raw.error }
      : {}),
  };
}

/** SMTP settings plus the password resolved from Vault — send-time only. */
export type ResolvedSmtp = SmtpSettings & { password: string };

export function defaultSmtpSettings(): SmtpSettings {
  return {
    enabled: false,
    host: "",
    port: 587,
    secure: false,
    username: "",
    fromName: "",
    fromEmail: "",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeSmtpSettings(raw: unknown): SmtpSettings {
  const r = isRecord(raw) ? raw : {};
  const d = defaultSmtpSettings();
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : d.enabled,
    host: typeof r.host === "string" ? r.host : d.host,
    port: typeof r.port === "number" ? r.port : d.port,
    secure: typeof r.secure === "boolean" ? r.secure : d.secure,
    username: typeof r.username === "string" ? r.username : d.username,
    fromName: typeof r.fromName === "string" ? r.fromName : d.fromName,
    fromEmail: typeof r.fromEmail === "string" ? r.fromEmail : d.fromEmail,
  };
}

/**
 * Merge the stored `email_config` over defaults. When it has no `smtp` (i.e. a
 * team not yet migrated), fall back to the legacy `customer_service_config.smtp`.
 */
export function mergeEmailConfig(
  stored: unknown,
  legacyCsConfig?: unknown,
): EmailConfig {
  const s = isRecord(stored) ? stored : {};
  if (isRecord(s.smtp)) {
    return { smtp: mergeSmtpSettings(s.smtp) };
  }
  const legacy = isRecord(legacyCsConfig) ? legacyCsConfig : {};
  return { smtp: mergeSmtpSettings(legacy.smtp) };
}

/** Legacy plaintext password from customer_service_config.smtp (pre-migration). */
function legacySmtpPassword(csConfig: unknown): string {
  if (
    isRecord(csConfig) &&
    isRecord(csConfig.smtp) &&
    typeof csConfig.smtp.password === "string"
  ) {
    return csConfig.smtp.password;
  }
  return "";
}

type TeamEmailRow = {
  emailConfig: unknown;
  customerServiceConfig: unknown;
};

async function readTeamEmailRow(teamId: string): Promise<TeamEmailRow | null> {
  const [row] = await getDb()
    .select({
      emailConfig: teams.emailConfig,
      customerServiceConfig: teams.customerServiceConfig,
    })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  return row ?? null;
}

/**
 * Non-secret SMTP settings for a team. Non-auth-scoped raw read (trusted server
 * contexts — send/escalation/cron/settings-form loader gate before calling).
 */
export async function loadTeamSmtpSettings(
  teamId: string,
): Promise<SmtpSettings> {
  const row = await readTeamEmailRow(teamId);
  return mergeEmailConfig(row?.emailConfig, row?.customerServiceConfig).smtp;
}

/** SMTP settings + password (Vault, falling back to legacy plaintext) for sending. */
export async function resolveTeamSmtp(teamId: string): Promise<ResolvedSmtp> {
  const row = await readTeamEmailRow(teamId);
  const settings = mergeEmailConfig(
    row?.emailConfig,
    row?.customerServiceConfig,
  ).smtp;
  const vaultPassword = await getVaultSecretByName(smtpSecretName(teamId));
  const password = vaultPassword ?? legacySmtpPassword(row?.customerServiceConfig);
  return { ...settings, password };
}

/** Whether a password is stored (Vault, or legacy plaintext pre-migration). */
export async function hasSmtpPassword(teamId: string): Promise<boolean> {
  const vaultPassword = await getVaultSecretByName(smtpSecretName(teamId));
  if (vaultPassword && vaultPassword.length > 0) return true;
  const row = await readTeamEmailRow(teamId);
  return legacySmtpPassword(row?.customerServiceConfig).length > 0;
}

/** Result of the team's last test send, or null if it was never run. */
export async function loadSmtpVerification(
  teamId: string,
): Promise<SmtpVerification | null> {
  const row = await readTeamEmailRow(teamId);
  return mergeVerification(
    isRecord(row?.emailConfig) ? row.emailConfig.smtpVerification : null,
  );
}

/**
 * Record the outcome of a test send into `email_config.smtpVerification`.
 * Best-effort: a write failure must never turn a successful test into a
 * reported failure, so the caller ignores the result.
 */
export async function recordSmtpVerification(
  teamId: string,
  verification: SmtpVerification,
): Promise<void> {
  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return;

  const db = getDb();
  const [existing] = await db
    .select({ emailConfig: teams.emailConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamScope.teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);
  if (!existing) return;

  await db
    .update(teams)
    .set({
      emailConfig: {
        ...(isRecord(existing.emailConfig) ? existing.emailConfig : {}),
        smtpVerification: verification,
      },
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, teamScope.teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    );
}

/**
 * Persist a team's SMTP settings: non-secret fields into `email_config.smtp`,
 * password into Vault. An empty submitted password keeps the existing one
 * (the settings form never sends the stored password back).
 *
 * NOTE: the jsonb update and the Vault write are not one transaction — a crash
 * between them could leave settings saved with a stale password. Same accepted
 * trade-off as lib/reviews/credentials.ts.
 */
export async function saveSmtpConfig(
  teamId: string,
  input: unknown,
): Promise<CustomerServiceSaveResult> {
  const parsed = smtpSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const settings: SmtpSettings = {
    enabled: parsed.data.enabled,
    host: parsed.data.host,
    port: parsed.data.port,
    secure: parsed.data.secure,
    username: parsed.data.username,
    fromName: parsed.data.fromName,
    fromEmail: parsed.data.fromEmail,
  };

  const db = getDb();
  const [existing] = await db
    .select({ emailConfig: teams.emailConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamScope.teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);
  if (!existing) {
    return { error: "Business not found." };
  }

  // A stored "Verified" result only vouches for the credentials it was tested
  // with. Any change to a connection field — or a new password — invalidates it,
  // so the UI falls back to "Not verified" instead of vouching for untested
  // settings. Cosmetic-only edits (fromName, the enable toggle) keep it.
  const previous = mergeEmailConfig(existing.emailConfig).smtp;
  const connectionChanged =
    previous.host !== settings.host ||
    previous.port !== settings.port ||
    previous.secure !== settings.secure ||
    previous.username !== settings.username ||
    previous.fromEmail !== settings.fromEmail ||
    (parsed.data.password ?? "").length > 0;

  const nextEmailConfig = {
    ...(isRecord(existing.emailConfig) ? existing.emailConfig : {}),
    smtp: settings,
    ...(connectionChanged ? { smtpVerification: null } : {}),
  };

  const updated = await db
    .update(teams)
    .set({ emailConfig: nextEmailConfig, updatedAt: new Date() })
    .where(
      and(
        eq(teams.id, teamScope.teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });
  if (updated.length === 0) {
    return { error: "Failed to save SMTP settings." };
  }

  // Only replace the stored password when a new non-empty one is submitted.
  const submittedPassword = parsed.data.password ?? "";
  if (submittedPassword.length > 0) {
    const name = smtpSecretName(teamScope.teamId);
    await deleteVaultSecretByName(name); // create_secret rejects existing names
    await createVaultSecret(
      name,
      submittedPassword,
      `SMTP password for team ${teamScope.teamId}`,
    );
  }

  revalidatePath("/dashboard/settings/integrations");
  return { success: "SMTP settings saved successfully." };
}
