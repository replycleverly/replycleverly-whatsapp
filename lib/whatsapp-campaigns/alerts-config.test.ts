/**
 * WhatsApp owner alerts: wording, settings checks and the fallback template body.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/alerts-config.test.ts
 */
import assert from "node:assert/strict";

import { alertGroup, alertText, checkAlertSettings, fallbackTemplatePayload, needsTemplate } from "./alerts-config.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

check("every event has a one-line sentence and a group", () => {
  const events = [
    { kind: "template_approved", name: "welcome_offer" },
    { kind: "template_rejected", name: "promo", reason: "Template rejected by Meta: promotional." },
    { kind: "campaign_sent", name: "Eid sale", sent: 90, total: 100 },
    { kind: "campaign_failed", name: "Eid sale" },
    { kind: "campaign_paused", name: "Eid sale", reason: "Your WhatsApp access isn't allowed." },
  ] as const;
  for (const e of events) {
    const t = alertText(e);
    assert.ok(t.startsWith("ReplyCleverly:") && !/\n/.test(t), e.kind);
  }
  assert.equal(alertGroup(events[0]), "templates");
  assert.equal(alertGroup(events[2]), "campaigns");
  assert.match(alertText(events[2]), /90 of 100/);
  assert.match(alertText(events[1]), /promotional/);
});

check("long names and reasons are cut, and line breaks are removed", () => {
  const t = alertText({ kind: "template_rejected", name: "x".repeat(200), reason: "a\n\nb ".repeat(200) });
  assert.ok(t.length < 520 && !/\n/.test(t));
});

check("settings: alerts on need a valid number; the number is stored as digits", () => {
  const base = { recipientPhone: "", notifyTemplates: true, notifyCampaigns: false, fallbackTemplate: "", fallbackLanguage: "" };
  assert.equal(checkAlertSettings(base).ok, false);
  const r = checkAlertSettings({ ...base, recipientPhone: "+974 5512 3456" });
  assert.ok(r.ok && r.value.recipientPhone === "97455123456" && r.value.fallbackLanguage === "en");
  assert.equal(checkAlertSettings({ ...base, recipientPhone: "12" }).ok, false);
  assert.ok(checkAlertSettings({ ...base, notifyTemplates: false }).ok, "all off with no number is fine");
});

check("settings: the fallback template name and language are checked", () => {
  const base = { recipientPhone: "+97455123456", notifyTemplates: true, notifyCampaigns: true, fallbackTemplate: "", fallbackLanguage: "en" };
  assert.ok(checkAlertSettings({ ...base, fallbackTemplate: "owner_alert" }).ok);
  assert.equal(checkAlertSettings({ ...base, fallbackTemplate: "Owner Alert!" }).ok, false);
  assert.equal(checkAlertSettings({ ...base, fallbackLanguage: "english" }).ok, false);
  assert.ok(checkAlertSettings({ ...base, fallbackLanguage: "en_US" }).ok);
});

check("the fallback template carries the sentence in its one body variable", () => {
  const p = fallbackTemplatePayload("97455123456", "owner_alert", "en", "Hello\nthere");
  assert.equal(p.type, "template");
  assert.equal(p.template.components[0].parameters[0].text, "Hello there");
  assert.equal(p.to, "97455123456");
});

check("a closed 24-hour window is recognised, an unrelated failure is not", () => {
  assert.ok(needsTemplate("Message failed to send because more than 24 hours have passed (131047)"));
  assert.ok(!needsTemplate("Your access token has expired"));
});

console.log(`\n${passed} alert checks passed`);
