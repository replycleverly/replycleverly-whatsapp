import "server-only";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { type AiAgentType, teams } from "@/lib/db/schema";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { aiAgentSaveSchema } from "./schemas";
import type { AiAgentSaveResult } from "./types";

/** Wizard agent-type values → teams.ai_agent_type column values. */
const AGENT_TYPE_TO_COLUMN: Record<"text" | "voice" | "hybrid", AiAgentType> = {
  text: "TEXT",
  voice: "VOICE",
  hybrid: "TEXTANDVOICE",
};

export async function saveAiAgentSettings(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = aiAgentSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      error: teamScope.error,
      denied: true,
    };
  }

  const db = getDb();

  // NOTES:
  //  * The company name lives in teams.name; the AI persona name and the
  //    temperature live in agentRuntimeConfig (botName / temperature), which
  //    the wizard saves through saveAgentRuntimeConfig — not here.
  //  * teams.custom_instructions is deliberately NOT written here. It is an
  //    admin-level prompt override (like extraction_prompt_override) with no
  //    wizard UI; the owner's editable instructions live in
  //    agentRuntimeConfig.aiAssist.
  // Business identity (name / industry / description) is editable only with the
  // Settings-menu permission; without it those columns are left untouched (the
  // client renders them read-only, and this mirrors the guard server-side so a
  // crafted request can't change them). The AI-setup fields below stay editable
  // under ai_setup.manage (enforced at the action layer).
  const canEditBusiness = await hasPermissionSlug("settings.manage");
  const updated = await db
    .update(teams)
    .set({
      ...(canEditBusiness
        ? {
            name: parsed.data.businessName,
            description: parsed.data.description || null,
            businessIndustry: parsed.data.industry,
          }
        : {}),
      aiAgentType: AGENT_TYPE_TO_COLUMN[parsed.data.agentType],
      fallbackResponse: parsed.data.fallbackResponse || null,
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
    return { error: "Failed to save AI Agent settings." };
  }

  revalidatePath("/dashboard/ai-agent");

  return { success: "AI Agent settings saved successfully." };
}
