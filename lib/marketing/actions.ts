"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaigns } from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { requireActionPermission } from "@/lib/access/route-guard";

export type ActionResult = { success: true; id?: string } | { error: string };

type CampaignChannel = "SMS" | "WHATSAPP" | "EMAIL";

function clean(v?: string | null): string | null {
  const t = (v ?? "").trim();
  return t.length ? t : null;
}

export async function createCampaignAction(input: {
  name: string;
  channel: CampaignChannel;
  subject?: string | null;
  body: string;
  audienceFilter?: Record<string, unknown>;
  scheduledAt?: string | null; // ISO string
}): Promise<ActionResult> {
  const denied = await requireActionPermission("marketing.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!clean(input.name)) return { error: "Campaign name is required." };
  if (!clean(input.body)) return { error: "Message body is required." };
  if (input.channel === "EMAIL" && !clean(input.subject)) {
    return { error: "Email subject is required." };
  }

  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;

  const db = getDb();
  const [row] = await db
    .insert(campaigns)
    .values({
      teamId: ctx.teamId,
      name: input.name.trim(),
      channel: input.channel,
      subject: clean(input.subject),
      body: input.body.trim(),
      audienceFilter: input.audienceFilter ?? {},
      status: scheduledAt ? "SCHEDULED" : "DRAFT",
      scheduledAt,
      createdBy: ctx.agentId,
    })
    .returning({ id: campaigns.id });

  revalidatePath("/dashboard/marketing");
  return { success: true, id: row?.id };
}

export async function updateCampaignAction(
  campaignId: string,
  input: {
    name?: string;
    subject?: string | null;
    body?: string;
    audienceFilter?: Record<string, unknown>;
    scheduledAt?: string | null;
  },
): Promise<ActionResult> {
  const denied = await requireActionPermission("marketing.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const db = getDb();
  await db
    .update(campaigns)
    .set({
      ...(input.name ? { name: input.name.trim() } : {}),
      ...(input.subject !== undefined ? { subject: clean(input.subject) } : {}),
      ...(input.body ? { body: input.body.trim() } : {}),
      ...(input.audienceFilter ? { audienceFilter: input.audienceFilter } : {}),
      ...(input.scheduledAt !== undefined
        ? {
            scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.teamId, ctx.teamId)));

  revalidatePath("/dashboard/marketing");
  return { success: true };
}

/**
 * Mark a campaign scheduled/sending. Actual delivery (Twilio for SMS,
 * WhatsApp Cloud API, SMTP for email) is a provider integration added later;
 * this transitions status and stamps the schedule.
 */
export async function setCampaignStatusAction(
  campaignId: string,
  status: "DRAFT" | "SCHEDULED" | "PAUSED",
): Promise<ActionResult> {
  const denied = await requireActionPermission("marketing.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  await db
    .update(campaigns)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.teamId, ctx.teamId)));
  revalidatePath("/dashboard/marketing");
  return { success: true };
}

export async function deleteCampaignAction(
  campaignId: string,
): Promise<ActionResult> {
  const denied = await requireActionPermission("marketing.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  await db
    .update(campaigns)
    .set({ isDeleted: true, deletedAt: new Date() })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.teamId, ctx.teamId)));
  revalidatePath("/dashboard/marketing");
  return { success: true };
}
