/**
 * Campaign engine rules: delivery-status ordering, error classification and
 * retry safety, time-zone scheduling, funnel maths, template status wording.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/engine.test.ts
 */
import assert from "node:assert/strict";

import { decideStatus, funnelRates, isRetargetSegment, isValidTimeZone, pct, RETARGET_SEGMENTS, timestampColumns, zonedTimeToUtc } from "./engine.ts";
import { formatCsv, parseContactsCsv } from "./csv.ts";
import { COUNTRY_DIAL_CODES, normalizePhone } from "./phone.ts";
import { buildLibraryButtonInputs, buildLibraryCreateBody, libraryNeeds, normalizeLibraryResponse } from "./library.ts";
import { STARTERS, STARTER_LANGUAGES, starterForm, starterLanguages } from "./starters.ts";
import { addDays, isLeap, localNow, occursOn, parseContactDate, reminderDue, ymdKey } from "./dates.ts";
import { guessReplyLanguage, pickUnsubscribeReply, UNSUBSCRIBE_REPLIES } from "./unsubscribe.ts";
import { describeDelay, emptyDripConfig, emptyReminderConfig, validateDripConfig, validateReminderConfig } from "./automation-config.ts";
import { TEMPLATE_LANGUAGES, validateTemplateForm } from "./template-schema.ts";
import { backoffSeconds, classifySendError, describeTemplateError, MAX_SEND_ATTEMPTS, RETRYABLE_ERROR_CODES } from "./send-errors.ts";
import { displayStatus, formFromComponents, humanizeRejection, isEditableOnMeta, normalizeLanguageCode } from "./template-status.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("delivery status");
check("moves forward only", () => {
  assert.deepEqual(decideStatus("sent", "delivered"), { apply: true, status: "delivered" });
  assert.deepEqual(decideStatus("delivered", "read"), { apply: true, status: "read" });
  assert.deepEqual(decideStatus("read", "delivered"), { apply: false });
  assert.deepEqual(decideStatus("read", "sent"), { apply: false });
  assert.deepEqual(decideStatus("delivered", "delivered"), { apply: false });
});
check("read can arrive before delivered", () => {
  assert.deepEqual(decideStatus("sent", "read"), { apply: true, status: "read" });
  assert.deepEqual(timestampColumns("read"), ["sentAt", "deliveredAt", "readAt"]);
  assert.deepEqual(timestampColumns("failed"), []);
});
check("stale failed after delivered is ignored; real failure applies", () => {
  assert.deepEqual(decideStatus("delivered", "failed"), { apply: false });
  assert.deepEqual(decideStatus("read", "failed"), { apply: false });
  assert.deepEqual(decideStatus("sent", "failed"), { apply: true, status: "failed" });
  assert.deepEqual(decideStatus("failed", "failed"), { apply: false });
});
check("an unknown send is resolved by the first status; skipped/failed never revive", () => {
  assert.deepEqual(decideStatus("unknown", "sent"), { apply: true, status: "sent" });
  assert.deepEqual(decideStatus("unknown", "delivered"), { apply: true, status: "delivered" });
  assert.deepEqual(decideStatus("skipped", "delivered"), { apply: false });
  assert.deepEqual(decideStatus("failed", "delivered"), { apply: false });
  assert.deepEqual(decideStatus("sent", "played"), { apply: false });
});

console.log("send errors");
check("transient codes retry; others do not", () => {
  for (const c of [130429, 131056, 131016, 133004, 2, 4, 80007, 131000, 131057, 1]) {
    assert.equal(classifySendError(c, 400).retry, true, String(c));
  }
  assert.equal(classifySendError(null, 503).retry, true);
  assert.equal(classifySendError(null, 429).retry, true);
  for (const c of [131026, 131050, 131049, 130403, 132001, 132000, 190, 131047, 131048]) {
    assert.equal(classifySendError(c, 400).retry, false, String(c));
  }
});
check("opt-out and campaign-stopping codes are flagged", () => {
  assert.equal(classifySendError(131050, 400).optOut, true);
  assert.equal(classifySendError(131026, 400).optOut, undefined);
  for (const c of [132001, 132015, 132016, 131042, 190, 131048]) {
    assert.equal(classifySendError(c, 400).haltCampaign, true, String(c));
  }
  assert.notEqual(classifySendError(131026, 400).haltCampaign, true);
});
check("messages are plain English", () => {
  assert.match(classifySendError(131026, 400).message, /can't receive/);
  assert.match(classifySendError(131049, 400).message, /24 hours/);
  assert.match(classifySendError(132001, 400).message, /approved/);
  assert.match(classifySendError(999999, 400, "weird").message, /999999/);
});
check("backoff grows and is capped; attempts bounded", () => {
  assert.equal(backoffSeconds(1), 30);
  assert.equal(backoffSeconds(2), 120);
  assert.equal(backoffSeconds(3), 480);
  assert.equal(backoffSeconds(9), 1800);
  assert.ok(backoffSeconds(1, 600) >= 600);
  assert.ok(MAX_SEND_ATTEMPTS >= 2 && MAX_SEND_ATTEMPTS <= 6);
});
check("template errors: duplicate name, permissions, plain fallbacks", () => {
  assert.match(describeTemplateError(100, 2388024, "x"), /already have a template/);
  assert.match(describeTemplateError(190, null), /expired/);
  assert.match(describeTemplateError(100, null, "Invalid parameter"), /Meta says: Invalid parameter/);
  assert.match(describeTemplateError(4, null), /100 per hour/);
});

console.log("scheduling");
check("time zones convert to the right UTC instant", () => {
  assert.equal(zonedTimeToUtc("2026-12-01", "10:00", "Asia/Qatar")?.toISOString(), "2026-12-01T07:00:00.000Z");
  assert.equal(zonedTimeToUtc("2026-12-01", "10:00", "UTC")?.toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(zonedTimeToUtc("2026-12-01", "10:00", "America/New_York")?.toISOString(), "2026-12-01T15:00:00.000Z");
});
check("DST is respected", () => {
  assert.equal(zonedTimeToUtc("2026-07-01", "10:00", "Europe/London")?.toISOString(), "2026-07-01T09:00:00.000Z");
  assert.equal(zonedTimeToUtc("2026-01-15", "10:00", "Europe/London")?.toISOString(), "2026-01-15T10:00:00.000Z");
});
check("invalid input returns null", () => {
  assert.equal(zonedTimeToUtc("2026-02-31", "10:00", "UTC"), null);
  assert.equal(zonedTimeToUtc("2026-12-01", "25:00", "UTC"), null);
  assert.equal(zonedTimeToUtc("2026-12-01", "10:00", "Not/AZone"), null);
  assert.equal(zonedTimeToUtc("bad", "10:00", "UTC"), null);
  assert.ok(isValidTimeZone("Asia/Qatar"));
  assert.ok(!isValidTimeZone("Mars/Base"));
});

console.log("report maths");
check("rates are measured against messages Meta accepted", () => {
  const c = { total: 120, skipped: 10, queued: 0, sent: 100, delivered: 90, read: 45, failed: 10, unknown: 0, replied: 5, clicked: 8, optedOut: 2 };
  const r = funnelRates(c);
  assert.equal(r.deliveredRate, 90);
  assert.equal(r.readRate, 45);
  assert.equal(r.replyRate, 5);
  assert.equal(r.clickRate, 8);
  assert.equal(r.failedRate, 9.1);
  assert.equal(r.optOutRate, 2);
  assert.equal(pct(1, 0), 0);
});

console.log("template status wording");
check("status labels, editability, language codes", () => {
  assert.equal(displayStatus("APPROVED"), "Approved");
  assert.equal(displayStatus("in_appeal"), "Pending");
  assert.equal(displayStatus("LIMIT_EXCEEDED"), "Disabled");
  assert.equal(displayStatus("DRAFT"), "Draft");
  assert.ok(isEditableOnMeta("approved"));
  assert.ok(!isEditableOnMeta("PENDING"));
  assert.equal(normalizeLanguageCode("en-US"), "en_US");
});
check("rejection reasons are readable and keep Meta's recommendation", () => {
  assert.match(humanizeRejection("INCORRECT_CATEGORY") ?? "", /Template rejected by Meta: .*category/);
  assert.equal(humanizeRejection("NONE"), null);
  assert.match(humanizeRejection("INVALID_FORMAT", "Remove the leading variable") ?? "", /Remove the leading variable/);
  assert.match(humanizeRejection("SOMETHING_NEW") ?? "", /SOMETHING_NEW/);
});
check("form is rebuilt from Meta components", () => {
  const f = formFromComponents({
    name: "promo", language: "en-US", category: "marketing",
    components: [
      { type: "HEADER", format: "TEXT", text: "Hi {{1}}", example: { header_text: ["Sara"] } },
      { type: "BODY", text: "Offer {{1}}", example: { body_text: [["20%"]] } },
      { type: "FOOTER", text: "Bye" },
      { type: "BUTTONS", buttons: [
        { type: "URL", text: "Shop", url: "https://s.com/{{1}}", example: ["abc"] },
        { type: "PHONE_NUMBER", text: "Call", phone_number: "97455123456" },
        { type: "COPY_CODE", example: "X1" },
        { type: "QUICK_REPLY", text: "Stop" },
      ] },
    ],
  });
  assert.equal(f.language, "en_US");
  assert.equal(f.category, "MARKETING");
  assert.equal(f.header.type, "text");
  assert.equal(f.header.textSample, "Sara");
  assert.deepEqual(f.bodySamples, ["20%"]);
  assert.equal(f.buttons.length, 4);
  assert.equal(f.buttons[0].urlSample, "abc");
  assert.equal(f.buttons[1].phone, "+97455123456");
});

console.log("country code on import");
check("numbers without a country code get the chosen country's code", () => {
  const q = (raw: string, dial?: string) => { const r = normalizePhone(raw, dial); return r.ok ? r.e164 : r.error; };
  assert.equal(q("55123456", "974"), "+97455123456");
  assert.equal(q("0551 2345 67", "971"), "+971551234567", "leading national 0 is dropped");
  assert.equal(q("97455123456", "974"), "+97455123456", "already has the code: left as written");
  assert.equal(q("+97455123456", "971"), "+97455123456", "an explicit + always wins");
  assert.equal(q("0097455123456", "971"), "+97455123456");
  assert.equal(q("٥٥١٢٣٤٥٦", "974"), "+97455123456", "Arabic-Indic digits");
  assert.match(q("55123456"), /country these numbers are from/);
  assert.match(q("123", "974"), /8 and 15 digits/);
  assert.match(q("5512abcd", "974"), /not digits/);
  assert.ok(COUNTRY_DIAL_CODES.some((c) => c.name === "Qatar" && c.dial === "974"));
  assert.equal(new Set(COUNTRY_DIAL_CODES.map((c) => c.name)).size, COUNTRY_DIAL_CODES.length);
});

console.log("csv export");
check("exports are valid CSV and defuse spreadsheet formulas", () => {
  const csv = formatCsv(["name", "phone", "note"], [["Sara, Ali", "+97455123456", 'He said "hi"'], ["=HYPERLINK(\"x\")", "+97455000000", "@cmd"]], ["phone"]);
  const rows = parseContactsCsv(csv.replace(/^\uFEFF/, "").replace("note", "tags")).rows;
  assert.ok(csv.startsWith("\uFEFF"), "BOM so Excel reads UTF-8 (Arabic names)");
  assert.equal(rows[0].name, "Sara, Ali");
  assert.equal(rows[0].phone, "+97455123456");
  assert.ok(csv.includes("'=HYPERLINK"), "formula prefixed");
  assert.ok(csv.includes("'@cmd"));
  assert.ok(csv.includes("+97455123456") && !csv.includes("'+97455123456"), "phone numbers stay importable");
  assert.ok(csv.includes('"He said ""hi"""'));
});

console.log("retarget + retry");
check("retarget segments are a closed, labelled list", () => {
  assert.ok(RETARGET_SEGMENTS.length >= 6);
  assert.ok(isRetargetSegment("not_read") && isRetargetSegment("clicked"));
  assert.ok(!isRetargetSegment("1; drop table contacts") && !isRetargetSegment(undefined));
  assert.ok(RETARGET_SEGMENTS.every((x) => x.label && x.hint));
});
check("only failures a retry can fix are retried", () => {
  for (const c of [130429, 131016, 131056, 80007]) assert.ok(RETRYABLE_ERROR_CODES.includes(c), String(c));
  for (const c of [131026, 131050, 130403, 131049, 132001]) assert.ok(!RETRYABLE_ERROR_CODES.includes(c), String(c));
});

console.log("global: languages, countries, starters");
check("all 111 of Meta's template languages, unique, with the ones we rely on", () => {
  assert.equal(TEMPLATE_LANGUAGES.length, 111);
  assert.equal(new Set(TEMPLATE_LANGUAGES.map((l) => l.code)).size, 111);
  for (const c of ["en", "en_US", "ar", "ar_QA", "es_MX", "pt_BR", "zh_CN", "hi", "ur", "fil", "he", "fa", "prs_AF"]) {
    assert.ok(TEMPLATE_LANGUAGES.some((l) => l.code === c), c);
  }
});
check("country calling codes: worldwide, unique, numeric", () => {
  assert.ok(COUNTRY_DIAL_CODES.length >= 170);
  assert.equal(new Set(COUNTRY_DIAL_CODES.map((c) => c.name)).size, COUNTRY_DIAL_CODES.length);
  assert.ok(COUNTRY_DIAL_CODES.every((c) => /^[1-9]\d{0,3}$/.test(c.dial)));
  for (const [n, d] of [["Qatar", "974"], ["India", "91"], ["Brazil", "55"], ["Japan", "81"], ["Nigeria", "234"], ["United Kingdom", "44"]]) {
    assert.equal(COUNTRY_DIAL_CODES.find((c) => c.name === n)?.dial, d, n);
  }
  const jp = normalizePhone("090 1234 5678", "81");
  assert.equal(jp.ok && jp.e164, "+819012345678");
});
check("every marketing starter passes the wizard's own validation in every language", () => {
  assert.equal(STARTER_LANGUAGES.length, 10);
  for (const s of STARTERS) {
    for (const l of starterLanguages(s)) {
      const form = starterForm(s.id, l.code);
      assert.ok(form, `${s.id}/${l.code}`);
      const v = validateTemplateForm(form!);
      if (s.carousel) {
        // A carousel starter is complete except for the pictures, which are uploaded in the builder.
        const keys = Object.keys(v.errors).sort();
        assert.deepEqual(keys, s.carousel.cards.map((_, i) => `cards.${i}.media`).sort(), `${s.id}/${l.code}: only the pictures are missing`);
        assert.equal(form!.type, "carousel");
        assert.equal(form!.footer, "", "carousel templates have no footer");
        assert.ok(form!.carousel.cards.every((c) => c.buttons.length === 1 && c.buttons[0].type === "url" && c.buttons[0].text), `${s.id}/${l.code}: every card has a button`);
        assert.equal(v.warnings.length, 1, "only the 'number of cards is fixed' note");
      } else {
        assert.deepEqual(v.errors, {}, `${s.id}/${l.code}`);
        assert.deepEqual(v.warnings, [], `${s.id}/${l.code}: no edge-variable warnings`);
      }
      assert.equal(form!.category, "MARKETING");
      assert.ok(TEMPLATE_LANGUAGES.some((t) => t.code === form!.language), l.code);
      // the same variables in every language, so the samples always fit
      const vars = (form!.body.match(/\{\{\d+\}\}/g) ?? []).length;
      assert.equal(vars, s.samples.length, `${s.id}/${l.code}`);
    }
  }
  assert.equal(starterForm("nope", "en"), null);
  assert.equal(starterForm("win_back", "xx"), null);
});

console.log("meta template library");
check("accepts the response shapes Meta may use", () => {
  const one = { name: "order_update_1", language: "en_US", category: "UTILITY", topic: "ORDER_MANAGEMENT", usecase: "ORDER_CONFIRMATION", industry: ["E_COMMERCE"], header: "Hi", body: "Your order {{1}} is confirmed.", body_params: ["12345"], body_param_types: ["TEXT"], buttons: [{ type: "URL", text: "Track", url: "https://x.com/{{1}}" }], id: "1" };
  for (const shape of [one, [one], { data: [one] }, { templates: [one] }]) {
    const r = normalizeLibraryResponse(shape);
    assert.equal(r.length, 1);
    assert.equal(r[0].name, "order_update_1");
    assert.deepEqual(r[0].bodyParams, ["12345"]);
    assert.equal(r[0].buttons[0].type, "URL");
  }
  assert.deepEqual(normalizeLibraryResponse(null), []);
  assert.deepEqual(normalizeLibraryResponse({ data: [{}] }), []);
});
check("create request: utility only, buttons need their details", () => {
  const t = normalizeLibraryResponse({ name: "delivery_update_1", language: "en_US", category: "UTILITY", body: "Out for delivery {{1}}", buttons: [{ type: "URL", text: "Track" }, { type: "PHONE_NUMBER", text: "Call us" }] })[0];
  const n = libraryNeeds(t);
  assert.deepEqual([n.supported, n.urlButtons, n.phoneButtons], [true, [0], [1]]);
  const bad = buildLibraryButtonInputs(t, { urls: { 0: "shop.com" }, phones: {} });
  assert.ok(!bad.ok && /https/.test(bad.error));
  const noPhone = buildLibraryButtonInputs(t, { urls: { 0: "https://shop.com/track" }, phones: { 1: "12" } });
  assert.ok(!noPhone.ok && /phone/i.test(noPhone.error));
  const ok = buildLibraryButtonInputs(t, { urls: { 0: "https://shop.com/track" }, phones: { 1: "+974 5512 3456" } });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.deepEqual(ok.buttonInputs, [
      { type: "URL", url: { base_url: "https://shop.com/track/{{1}}", url_suffix_example: "https://shop.com/track/order_update" } },
      { type: "PHONE_NUMBER", phone_number: "+97455123456" },
    ]);
    assert.deepEqual(buildLibraryCreateBody({ name: "my_delivery", language: "en_US", libraryName: t.name, buttonInputs: ok.buttonInputs }), {
      name: "my_delivery", category: "UTILITY", language: "en_US", library_template_name: "delivery_update_1", library_template_button_inputs: ok.buttonInputs,
    });
  }
  const flow = normalizeLibraryResponse({ name: "f", body: "b", category: "UTILITY", buttons: [{ type: "FLOW", text: "Open" }] })[0];
  assert.equal(libraryNeeds(flow).supported, false);
  const mk = normalizeLibraryResponse({ name: "m", body: "b", category: "MARKETING" })[0];
  assert.match(libraryNeeds(mk).reason ?? "", /utility/i);
  assert.equal(buildLibraryButtonInputs(normalizeLibraryResponse({ name: "p", body: "b", category: "UTILITY" })[0], { urls: {}, phones: {} }).ok, true);
});

console.log("automations: dates, unsubscribe reply, rules");
check("contact dates are parsed leniently but never accepted when not a real date", () => {
  assert.deepEqual(parseContactDate("2026-12-31"), { y: 2026, m: 12, d: 31 });
  assert.deepEqual(parseContactDate("2026/1/5"), { y: 2026, m: 1, d: 5 });
  assert.deepEqual(parseContactDate("1990-05-17T00:00:00Z"), { y: 1990, m: 5, d: 17 });
  assert.deepEqual(parseContactDate("17/05/1990", "DMY"), { y: 1990, m: 5, d: 17 });
  assert.deepEqual(parseContactDate("05/17/1990", "MDY"), { y: 1990, m: 5, d: 17 });
  assert.deepEqual(parseContactDate("17-05", "DMY"), { y: null, m: 5, d: 17 });
  assert.deepEqual(parseContactDate("29/02", "DMY"), { y: null, m: 2, d: 29 });
  for (const bad of ["", "soon", "31/02/2026", "2026-13-01", "1990-02-29", "00/05/1990", "17/05/90", null, undefined, "05/17/1990"]) {
    assert.equal(parseContactDate(bad as string, "DMY"), null, String(bad));
  }
});
check("date arithmetic and leap years", () => {
  assert.equal(isLeap(2028) && !isLeap(2100) && isLeap(2000), true);
  assert.deepEqual(addDays({ y: 2026, m: 12, d: 30 }, 5), { y: 2027, m: 1, d: 4 });
  assert.deepEqual(addDays({ y: 2028, m: 3, d: 1 }, -1), { y: 2028, m: 2, d: 29 });
  assert.equal(ymdKey({ y: 2026, m: 1, d: 5 }), "2026-01-05");
});
check("yearly reminders match month and day; 29 Feb is celebrated on 28 Feb in common years; 'once' needs the exact date", () => {
  const b = { y: 1990, m: 5, d: 17 };
  assert.ok(occursOn(b, { y: 2031, m: 5, d: 17 }, "yearly"));
  assert.ok(!occursOn(b, { y: 2031, m: 5, d: 18 }, "yearly"));
  const leapling = { y: 2000, m: 2, d: 29 };
  assert.ok(occursOn(leapling, { y: 2027, m: 2, d: 28 }, "yearly"));
  assert.ok(!occursOn(leapling, { y: 2027, m: 3, d: 1 }, "yearly"));
  assert.ok(occursOn(leapling, { y: 2028, m: 2, d: 29 }, "yearly"));
  assert.ok(!occursOn(leapling, { y: 2028, m: 2, d: 28 }, "yearly"));
  assert.ok(occursOn({ y: 2026, m: 12, d: 1 }, { y: 2026, m: 12, d: 1 }, "once"));
  assert.ok(!occursOn({ y: 2025, m: 12, d: 1 }, { y: 2026, m: 12, d: 1 }, "once"));
  assert.ok(!occursOn({ y: null, m: 12, d: 1 }, { y: 2026, m: 12, d: 1 }, "once"));
});
check("a reminder is due once the local time reaches the send time, in the business's time zone", () => {
  const t = { sendTime: "09:00", timezone: "Asia/Qatar", daysBefore: 3 };
  // 05:59 UTC = 08:59 in Qatar (UTC+3): not yet
  const early = reminderDue(t, new Date("2026-12-01T05:59:00Z"));
  assert.equal(early.due, false);
  const on = reminderDue(t, new Date("2026-12-01T06:00:00Z"));
  assert.equal(on.due, true);
  assert.equal(on.occurrence, "2026-12-01");
  assert.deepEqual(on.eventDate, { y: 2026, m: 12, d: 4 });
  // 22:30 UTC on 30 Nov is already 1 Dec 01:30 in Qatar
  assert.equal(localNow(new Date("2026-11-30T22:30:00Z"), "Asia/Qatar").d, 1);
  assert.equal(reminderDue({ ...t, daysBefore: 0 }, new Date("2026-11-30T22:30:00Z")).due, false);
  assert.equal(reminderDue({ ...t, daysBefore: 0 }, new Date("2026-11-30T22:30:00Z")).occurrence, "2026-12-01");
});
check("the STOP confirmation speaks the customer's language unless the business set its own", () => {
  assert.equal(guessReplyLanguage("STOP"), "en");
  assert.equal(guessReplyLanguage("إلغاء الاشتراك"), "ar");
  assert.equal(guessReplyLanguage("बंद करें"), "hi");
  assert.equal(guessReplyLanguage(undefined), "en");
  assert.equal(pickUnsubscribeReply("توقف"), UNSUBSCRIBE_REPLIES.ar);
  assert.equal(pickUnsubscribeReply("stop", "  Done - you're off our list.  "), "Done - you're off our list.");
  assert.equal(pickUnsubscribeReply("stop", "   "), UNSUBSCRIBE_REPLIES.en);
  assert.equal(pickUnsubscribeReply("stop", "x".repeat(900)).length, 400);
  assert.ok(Object.values(UNSUBSCRIBE_REPLIES).every((t) => /START/.test(t)), "says how to come back");
});
check("rules are validated with plain messages", () => {
  const r = emptyReminderConfig();
  assert.equal(validateReminderConfig(r).length, 2);
  assert.deepEqual(validateReminderConfig({ ...r, templateId: "t", dateField: "birthday", timezone: "Asia/Qatar" }), []);
  assert.ok(validateReminderConfig({ ...r, templateId: "t", dateField: "b", timezone: "Mars/X" }).some((m) => /time zone/.test(m)));
  assert.ok(validateReminderConfig({ ...r, templateId: "t", dateField: "b", timezone: "UTC", sendTime: "9am" }).some((m) => /09:00/.test(m)));
  assert.ok(validateReminderConfig({ ...r, templateId: "t", dateField: "b", timezone: "UTC", daysBefore: 99 }).some((m) => /between 0 and 60/.test(m)));
  const d = emptyDripConfig();
  assert.equal(validateDripConfig(d).length, 2);
  const ok = { ...d, tag: "Leads", steps: [{ templateId: "a", mapping: {}, delayHours: 0 }, { templateId: "b", mapping: {}, delayHours: 48 }] };
  assert.deepEqual(validateDripConfig(ok), []);
  assert.ok(validateDripConfig({ ...ok, steps: [] }).some((m) => /at least one/.test(m)));
  assert.ok(validateDripConfig({ ...ok, steps: Array.from({ length: 11 }, () => ok.steps[0]) }).some((m) => /at most 10/.test(m)));
  assert.ok(validateDripConfig({ ...ok, steps: [{ templateId: "a", mapping: {}, delayHours: -1 }] }).some((m) => /wait/.test(m)));
  assert.equal(describeDelay(0), "right away");
  assert.equal(describeDelay(48), "2 days");
  assert.equal(describeDelay(24), "1 day");
  assert.equal(describeDelay(6), "6 hours");
});

console.log(`\n${passed} checks passed`);
