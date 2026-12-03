"use server";

import { eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAlertSettings } from "@/lib/db/schema";

import { checkAlertSettings, type AlertSettingsInput } from "./alerts-config";
import { deliverAlertText, getAlertSettings } from "./alerts";
import { requireWaAccess, type ActionResult } from "./guard";

export type AlertSettingsView = AlertSettingsInput;

export async function getAlertSettingsView(teamId: string): Promise<AlertSettingsView> {
  const s = await getAlertSettings(teamId);
  return {
    recipientPhone: s?.recipientPhone ? `+${s.recipientPhone}` : "",
    notifyTemplates: s?.notifyTemplates ?? false,
    notifyCampaigns: s?.notifyCampaigns ?? false,
    fallbackTemplate: s?.fallbackTemplate ?? "",
    fallbackLanguage: s?.fallbackLanguage ?? "en",
  };
}

export async function saveAlertSettingsAction(input: AlertSettingsInput): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c = checkAlertSettings(input);
  if (!c.ok) return { error: c.error };
  const v = c.value;
  await getDb()
    .insert(waAlertSettings)
    .values({ teamId: g.ctx.teamId, recipientPhone: v.recipientPhone, notifyTemplates: v.notifyTemplates, notifyCampaigns: v.notifyCampaigns, fallbackTemplate: v.fallbackTemplate, fallbackLanguage: v.fallbackLanguage })
    .onConflictDoUpdate({
      target: waAlertSettings.teamId,
      set: { recipientPhone: v.recipientPhone, notifyTemplates: v.notifyTemplates, notifyCampaigns: v.notifyCampaigns, fallbackTemplate: v.fallbackTemplate, fallbackLanguage: v.fallbackLanguage, updatedAt: sql`now()` },
    });
  return { success: true };
}

/** Sends one sample alert to the saved number so the owner can see it arrive. */
export async function sendTestAlertAction(): Promise<ActionResult<{ via: "text" | "template" }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const [s] = await getDb().select().from(waAlertSettings).where(eq(waAlertSettings.teamId, g.ctx.teamId)).limit(1);
  if (!s?.recipientPhone) return { error: "Save a number first, then send the test." };
  const r = await deliverAlertText(g.ctx.teamId, "ReplyCleverly: this is a test alert. If you can read this, WhatsApp alerts are working.", s);
  if (!r.ok) {
    return { error: `${r.error}${s.fallbackTemplate ? "" : " If the number hasn't messaged your business in the last 24 hours, add an approved template under “When WhatsApp's 24-hour window is closed”."}` };
  }
  return { success: true, via: r.via };
}
