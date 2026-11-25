import "server-only";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import {
  type CustomerServiceConfig,
  defaultTicketFields,
} from "@/lib/ai-setup/types";
import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { mergeCustomerServiceConfig } from "./queries";
import { customerServiceSaveSchema } from "./schemas";
import type { CustomerServiceSaveResult } from "./types";

/** Persist the whole Customer Service config for the active business (team). */
export async function saveCustomerServiceConfig(
  teamId: string,
  input: unknown,
): Promise<CustomerServiceSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = customerServiceSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const db = getDb();
  const [existingTeam] = await db
    .select({
      id: teams.id,
      customerServiceConfig: teams.customerServiceConfig,
      emailTemplates: teams.emailTemplates,
      ticketFields: teams.ticketFields,
      ticketConfig: teams.ticketConfig,
    })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!existingTeam) {
    return { error: "Business not found." };
  }

  // Merge stored config with defaults, then overlay the validated input so the
  // persisted value is always a complete, canonical CustomerServiceConfig.
  // Ticket numbering (prefix/start) is managed by the standalone numbering
  // section, not this wizard save, so it is deliberately absent from the schema
  // and preserved here via `base.general`.
  const base = mergeCustomerServiceConfig(
    existingTeam.customerServiceConfig,
    existingTeam.emailTemplates,
    existingTeam.ticketFields,
    existingTeam.ticketConfig,
  );

  const nextConfig: CustomerServiceConfig = {
    ...base,
    triggersAlerts: { ...base.triggersAlerts, ...parsed.data.triggersAlerts },
    general: {
      ...base.general,
      ...parsed.data.general,
      slaTargets: { ...base.general.slaTargets, ...parsed.data.general.slaTargets },
    },
    // Standard fields are server-owned: rebuilt from the canonical list rather
    // than accepted from the client, so they can never be weakened or renamed.
    ticketFields: {
      standard: defaultTicketFields().standard,
      additional: parsed.data.ticketFields.additional,
    },
    ticketConfig: {
      csat: { ...base.ticketConfig.csat, ...parsed.data.ticketConfig.csat },
    },
    emailTemplates: {
      ticketCreated: { ...parsed.data.emailTemplates.ticketCreated },
      ticketResolved: { ...parsed.data.emailTemplates.ticketResolved },
      couldNotReach: { ...parsed.data.emailTemplates.couldNotReach },
      customTemplates: parsed.data.emailTemplates.customTemplates,
    },
    csat: { ...base.csat, ...parsed.data.csat },
  };

  // Templates, ticket fields and ticket config are persisted in their own
  // columns; keep them out of the blob and drop any legacy keys still sitting
  // there, so saving a team also completes that team's migration.
  const { emailTemplates, ticketFields, ticketConfig, ...configWithoutOwnColumns } =
    nextConfig;

  const updated = await db
    .update(teams)
    .set({
      customerServiceConfig: configWithoutOwnColumns,
      emailTemplates,
      ticketFields,
      ticketConfig,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save Customer Service settings." };
  }

  revalidatePath("/dashboard/customer-service");

  return { success: "Customer Service settings saved successfully." };
}

