/**
 * WhatsApp alerts to the business owner: the wording of each alert, the checks on the settings, and the
 * message body for the "use a template when the 24-hour window is closed" fallback. PURE (no server
 * imports), tested under plain node.
 */
import { normalizePhone } from "./phone";

export type AlertEvent =
  | { kind: "template_approved"; name: string }
  | { kind: "template_rejected"; name: string; reason: string | null }
  | { kind: "campaign_sent"; name: string; sent: number; total: number }
  | { kind: "campaign_failed"; name: string }
  | { kind: "campaign_paused"; name: string; reason: string | null };

export type AlertGroup = "templates" | "campaigns";

export function alertGroup(e: AlertEvent): AlertGroup {
  return e.kind.startsWith("template") ? "templates" : "campaigns";
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** One plain sentence per event. Short, no line breaks, so it also fits a one-variable template. */
export function alertText(e: AlertEvent): string {
  switch (e.kind) {
    case "template_approved":
      return `ReplyCleverly: your WhatsApp template "${clip(one(e.name), 60)}" was approved by Meta. You can use it in campaigns now.`;
    case "template_rejected":
      return `ReplyCleverly: your WhatsApp template "${clip(one(e.name), 60)}" was rejected by Meta.${e.reason ? ` ${clip(one(e.reason), 300)}` : ""}`;
    case "campaign_sent":
      return `ReplyCleverly: your campaign "${clip(one(e.name), 60)}" finished. ${e.sent} of ${e.total} messages were sent.`;
    case "campaign_failed":
      return `ReplyCleverly: your campaign "${clip(one(e.name), 60)}" failed. No message could be sent. Open the campaign report to see why.`;
    case "campaign_paused":
      return `ReplyCleverly: your campaign "${clip(one(e.name), 60)}" was paused.${e.reason ? ` ${clip(one(e.reason), 300)}` : ""} Open it to continue.`;
  }
}

export type AlertSettingsInput = {
  recipientPhone: string;
  notifyTemplates: boolean;
  notifyCampaigns: boolean;
  fallbackTemplate: string;
  fallbackLanguage: string;
};

export type AlertSettingsCheck =
  | { ok: true; value: { recipientPhone: string | null; notifyTemplates: boolean; notifyCampaigns: boolean; fallbackTemplate: string | null; fallbackLanguage: string } }
  | { ok: false; error: string };

const TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/;
const LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;

export function checkAlertSettings(raw: AlertSettingsInput): AlertSettingsCheck {
  const phoneText = raw.recipientPhone.trim();
  let recipientPhone: string | null = null;
  if (phoneText) {
    const p = normalizePhone(phoneText);
    if (!p.ok) return { ok: false, error: p.error };
    recipientPhone = p.digits;
  }
  if ((raw.notifyTemplates || raw.notifyCampaigns) && !recipientPhone) {
    return { ok: false, error: "Enter the WhatsApp number that should get the alerts, with the country code." };
  }
  const tpl = raw.fallbackTemplate.trim();
  if (tpl && !TEMPLATE_NAME_RE.test(tpl)) {
    return { ok: false, error: "A template name uses only lowercase letters, numbers and underscores." };
  }
  const lang = raw.fallbackLanguage.trim() || "en";
  if (!LANG_RE.test(lang)) return { ok: false, error: "The template language looks like “en” or “en_US”." };
  return { ok: true, value: { recipientPhone, notifyTemplates: raw.notifyTemplates, notifyCampaigns: raw.notifyCampaigns, fallbackTemplate: tpl || null, fallbackLanguage: lang } };
}

/** The Cloud API body for the fallback template: its one body variable carries the alert sentence. */
export function fallbackTemplatePayload(to: string, template: string, language: string, text: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: template,
      language: { code: language },
      components: [{ type: "body", parameters: [{ type: "text", text: clip(one(text), 1000) }] }],
    },
  };
}

/** Meta's "outside the 24-hour window" family of refusals, where a template is the way through. */
export function needsTemplate(message: string): boolean {
  return /24|window|re-?engage|131047|131051|not allowed|outside/i.test(message);
}
