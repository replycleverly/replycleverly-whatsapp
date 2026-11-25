"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { chatbotScripts, organizations, teams } from "@/lib/db/schema";
import { getBusinessAccessForMutation } from "@/lib/business/queries";

const BUSINESS_NAME_MIN = 1;
const BUSINESS_NAME_MAX = 120;

function validateBusinessName(value: string): string | null {
  const trimmed = value.trim();

  if (trimmed.length < BUSINESS_NAME_MIN) {
    return "Business name is required.";
  }
  if (trimmed.length > BUSINESS_NAME_MAX) {
    return `Business name must be ${BUSINESS_NAME_MAX} characters or fewer.`;
  }
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return "Business name contains invalid characters.";
  }

  return null;
}

export type CreateFirstTeamResult = { error?: string; success?: string };

/**
 * Creates the org's first (master) team from the name the user enters in the
 * "Create your business" dialog shown when an org-level owner has no team yet
 * — signup deliberately provisions only the org + profile, not a team (see
 * lib/onboarding/provision.ts). Never lets a second master team through: the
 * dialog only ever renders while the org has zero teams, and this re-checks
 * that under the same conditions a retry/double-submit would hit.
 */
export async function createFirstTeam(
  name: string,
): Promise<CreateFirstTeamResult> {
  const validationError = validateBusinessName(name);
  if (validationError) {
    return { error: validationError };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!access.isOrgOwner) {
    return {
      error: "Only the account owner can set up the first business.",
    };
  }

  const db = getDb();
  const trimmedName = name.trim();

  const [existingTeam] = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.orgId, orgId), eq(teams.isDeleted, false)))
    .limit(1);
  if (existingTeam) {
    // Already set up (e.g. a double-submit) — treat as success, not an error.
    revalidatePath("/dashboard", "layout");
    return { success: "Business already created." };
  }

  try {
    await db.transaction(async (tx) => {
      const [team] = await tx
        .insert(teams)
        .values({
          name: trimmedName,
          orgId,
          isMaster: true,
          isActive: true,
        })
        .returning({ id: teams.id });

      if (!team) {
        throw new Error("Failed to create the business team.");
      }

      await tx.insert(chatbotScripts).values({
        teamId: team.id,
        name: "Default",
        widgetToken: `widget_${crypto.randomUUID().replace(/-/g, "")}`,
      });

      await tx
        .update(organizations)
        .set({ name: trimmedName, updatedAt: new Date() })
        .where(eq(organizations.id, orgId));
    });
  } catch {
    return { error: "Failed to create your business. Please try again." };
  }

  revalidatePath("/dashboard", "layout");
  return { success: "Business created successfully." };
}
