import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAlertSettings, type WaAlertSettingsRow } from "@/lib/db/schema";

import { alertGroup, alertText, fallbackTemplatePayload, needsTemplate, type AlertEvent } from "./alerts-config";
import { resolveWhatsAppConnection } from "./connection";
import { sendTemplateMessage, sendTextMessage } from "./meta-client";

/**
 * WhatsApp alerts to the business owner. Called from the template-status webhook and the campaign sender.
 *
 * It NEVER throws: an alert is a courtesy and must not break a webhook or a campaign run. It sends a plain
 * message first (free inside WhatsApp's 24-hour window); when WhatsApp refuses because the window is closed
 * and the business named an approved template, it sends that template with the sentence in its one variable.
 */

export async function getAlertSettings(teamId: string): Promise<WaAlertSettingsRow | null> {
  const [row] = await getDb().select().from(waAlertSettings).where(eq(waAlertSettings.teamId, teamId)).limit(1);
  return row ?? null;
}

export type DeliverResult = { ok: true; via: "text" | "template" } | { ok: false; error: string };

/** Send one sentence to the saved number. Shared by real alerts and the "Send a test" button. */
export async function deliverAlertText(teamId: string, text: string, settings: WaAlertSettingsRow): Promise<DeliverResult> {
  if (!settings.recipientPhone) return { ok: false, error: "No number is saved for alerts." };
  const resolved = await resolveWhatsAppConnection(teamId);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const { auth, phoneNumberId } = resolved.connection;

  const plain = await sendTextMessage(auth, phoneNumberId, settings.recipientPhone, text);
  if (plain.ok) return { ok: true, via: "text" };

  if (!settings.fallbackTemplate || !needsTemplate(plain.message)) return { ok: false, error: plain.message };
  const out = await sendTemplateMessage(
    auth,
    phoneNumberId,
    fallbackTemplatePayload(settings.recipientPhone, settings.fallbackTemplate, settings.fallbackLanguage, text),
  );
  if (out.kind === "accepted") return { ok: true, via: "template" };
  return { ok: false, error: out.message };
}

export async function sendOwnerAlert(teamId: string, event: AlertEvent): Promise<void> {
  try {
    const s = await getAlertSettings(teamId);
    if (!s?.recipientPhone) return;
    const wanted = alertGroup(event) === "templates" ? s.notifyTemplates : s.notifyCampaigns;
    if (!wanted) return;
    const r = await deliverAlertText(teamId, alertText(event), s);
    if (!r.ok) console.warn("[wa-alerts] not delivered:", r.error.slice(0, 200));
  } catch (e) {
    console.warn("[wa-alerts] failed:", e instanceof Error ? e.message : "unknown error");
  }
}
