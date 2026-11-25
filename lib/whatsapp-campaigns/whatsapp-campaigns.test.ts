/* eslint-disable @typescript-eslint/no-explicit-any -- test inspects loosely-typed Meta JSON */
/**
 * WhatsApp Campaigns - pure logic: template validation + Meta payloads, phone
 * normalisation, STOP detection (English + Arabic), CSV import, variable mapping.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/whatsapp-campaigns.test.ts
 */
import assert from "node:assert/strict";

import { parseContactsCsv, parseCsv } from "./csv.ts";
import { classifyOptOut, isOptOutMessage } from "./opt-out.ts";
import { normalizePhone, phoneKey } from "./phone.ts";
import {
  buildCreateTemplateBody,
  buildTemplateSendPayload,
  emptyTemplateForm,
  extractVariables,
  isRtlText,
  isValidTemplateName,
  renderWithValues,
  suggestTemplateName,
  summarizeComponents,
  syncBodySamples,
  validateTemplateForm,
  type WaTemplateForm,
} from "./template-schema.ts";
import { resolveVariables, unmappedVariables } from "./variables.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function goodForm(): WaTemplateForm {
  const f = emptyTemplateForm();
  f.name = "summer_sale_2026";
  f.body = "Hi {{1}}, enjoy {{2}} off your next order with us this week.";
  f.bodySamples = ["Sara", "20%"];
  return f;
}

console.log("template validation");
check("a complete form has no errors", () => {
  assert.deepEqual(validateTemplateForm(goodForm()).errors, {});
});
check("name must be lowercase/underscore", () => {
  assert.ok(isValidTemplateName("a_b_1"));
  assert.ok(!isValidTemplateName("Summer Sale"));
  assert.ok(!isValidTemplateName(""));
  const f = goodForm();
  f.name = "Summer-Sale";
  assert.ok(validateTemplateForm(f).errors.name);
  assert.equal(suggestTemplateName("Summer Sale 2026!"), "summer_sale_2026_");
});
check("variables must be sequential and need samples", () => {
  const f = goodForm();
  f.body = "Hi {{1}} and {{3}} welcome to the shop today friends";
  assert.match(validateTemplateForm(f).errors.body, /in order/);
  const g = goodForm();
  g.bodySamples = ["Sara", ""];
  assert.ok(validateTemplateForm(g).errors["bodySamples.2"]);
});
check("limits: body 1024, footer 60, header 60", () => {
  const f = goodForm();
  f.body = "x".repeat(1025);
  assert.match(validateTemplateForm(f).errors.body, /1024/);
  const g = goodForm();
  g.footer = "y".repeat(61);
  assert.ok(validateTemplateForm(g).errors.footer);
  const h = goodForm();
  h.header = { ...h.header, type: "text", text: "z".repeat(61) };
  assert.ok(validateTemplateForm(h).errors["header.text"]);
});
check("header: one variable max, media needs a handle", () => {
  const f = goodForm();
  f.header = { ...f.header, type: "text", text: "Hello {{1}} {{2}}" };
  assert.ok(validateTemplateForm(f).errors["header.text"]);
  const g = goodForm();
  g.header = { ...g.header, type: "image" };
  assert.ok(validateTemplateForm(g).errors["header.media"]);
});
check("button limits per Meta: 2 url, 1 phone, 1 copy, 10 total", () => {
  const f = goodForm();
  f.buttons = [1, 2, 3].map(() => ({ type: "url" as const, text: "Go", url: "https://a.com/x" }));
  assert.match(validateTemplateForm(f).errors.buttons, /2 Visit website/);
  const g = goodForm();
  g.buttons = [1, 2].map(() => ({ type: "phone" as const, text: "Call", phone: "+97455123456" }));
  assert.ok(validateTemplateForm(g).errors.buttons);
  const h = goodForm();
  h.buttons = Array.from({ length: 11 }, () => ({ type: "quick_reply" as const, text: "ok" }));
  assert.ok(validateTemplateForm(h).errors.buttons);
});
check("button fields: url must be https and {{1}} only at the end", () => {
  const f = goodForm();
  f.buttons = [{ type: "url", text: "Shop", url: "shop.com" }];
  assert.ok(validateTemplateForm(f).errors["buttons.0.url"]);
  f.buttons = [{ type: "url", text: "Shop", url: "https://shop.com/{{1}}/x" }];
  assert.match(validateTemplateForm(f).errors["buttons.0.url"], /very end/);
  f.buttons = [{ type: "url", text: "Shop", url: "https://shop.com/p?c={{1}}" }];
  assert.ok(validateTemplateForm(f).errors["buttons.0.urlSample"]);
  f.buttons = [{ type: "url", text: "Shop", url: "https://shop.com/p?c={{1}}", urlSample: "abc" }];
  assert.deepEqual(validateTemplateForm(f).errors, {});
  f.buttons = [{ type: "quick_reply", text: "x".repeat(26) }];
  assert.ok(validateTemplateForm(f).errors["buttons.0.text"]);
  f.buttons = [{ type: "copy_code", text: "", code: "A".repeat(21) }];
  assert.ok(validateTemplateForm(f).errors["buttons.0.code"]);
  f.buttons = [{ type: "phone", text: "Call", phone: "123" }];
  assert.ok(validateTemplateForm(f).errors["buttons.0.phone"]);
});
check("warns (does not error) on variable at start/end", () => {
  const f = goodForm();
  f.body = "{{1}} is on sale now at our store, come visit us today {{2}}";
  const v = validateTemplateForm(f);
  assert.deepEqual(v.errors, {});
  assert.ok(v.warnings.length > 0);
});

console.log("meta payload");
check("create body: header text + body samples + footer + buttons", () => {
  const f = goodForm();
  f.header = { ...f.header, type: "text", text: "Sale for {{1}}", textSample: "Sara" };
  f.footer = "Reply STOP to opt out";
  f.buttons = [
    { type: "url", text: "Shop", url: "https://shop.com/p?c={{1}}", urlSample: "abc" },
    { type: "quick_reply", text: "Stop promotions" },
    { type: "phone", text: "Call us", phone: "+974 5512 3456" },
    { type: "copy_code", text: "", code: "SAVE20" },
  ];
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const body = buildCreateTemplateBody(f);
  assert.equal(body.category, "MARKETING");
  const [header, bodyC, footer, buttons] = body.components as Record<string, any>[];
  assert.deepEqual(header, {
    type: "HEADER", format: "TEXT", text: "Sale for {{1}}", example: { header_text: ["Sara"] },
  });
  assert.deepEqual(bodyC.example, { body_text: [["Sara", "20%"]] });
  assert.equal(footer.text, "Reply STOP to opt out");
  // quick reply is moved first; phone digits only
  assert.deepEqual(buttons.buttons.map((b: any) => b.type), ["QUICK_REPLY", "URL", "PHONE_NUMBER", "COPY_CODE"]);
  assert.equal(buttons.buttons[2].phone_number, "97455123456");
  assert.deepEqual(buttons.buttons[1].example, ["abc"]);
  assert.deepEqual(buttons.buttons[3], { type: "COPY_CODE", example: "SAVE20" });
});
check("media header uses header_handle; no variables => no example", () => {
  const f = goodForm();
  f.body = "Plain message without any variables at all.";
  f.bodySamples = [];
  f.header = { ...f.header, type: "image", mediaHandle: "4::abc" };
  const [h, b] = buildCreateTemplateBody(f).components as Record<string, any>[];
  assert.deepEqual(h, { type: "HEADER", format: "IMAGE", example: { header_handle: ["4::abc"] } });
  assert.equal(b.example, undefined);
});
check("summarizeComponents reads what a campaign needs", () => {
  const f = goodForm();
  f.header = { ...f.header, type: "image", mediaHandle: "h" };
  f.buttons = [
    { type: "url", text: "Shop", url: "https://s.com/{{1}}", urlSample: "a" },
    { type: "copy_code", text: "", code: "X" },
  ];
  const s = summarizeComponents(buildCreateTemplateBody(f).components);
  assert.equal(s.headerFormat, "IMAGE");
  assert.equal(s.bodyVariableCount, 2);
  assert.equal(s.buttons[0].dynamicUrl, true);
  assert.equal(s.buttons[1].type, "COPY_CODE");
  assert.equal(summarizeComponents(undefined).headerFormat, "NONE");
});
check("send payload: body params, url suffix, copy code, language object", () => {
  const f = goodForm();
  f.buttons = [
    { type: "url", text: "Shop", url: "https://s.com/{{1}}", urlSample: "a" },
    { type: "copy_code", text: "", code: "X" },
  ];
  const summary = summarizeComponents(buildCreateTemplateBody(f).components);
  const p = buildTemplateSendPayload({
    to: "97455123456", name: "summer_sale_2026", language: "en", summary,
    params: { body: ["Sara", "20%"], urlSuffix: { 0: "abc" }, couponCode: "SAVE20" },
  });
  assert.equal(p.messaging_product, "whatsapp");
  assert.equal(p.type, "template");
  assert.deepEqual(p.template.language, { code: "en" });
  const c = p.template.components as Record<string, any>[];
  assert.deepEqual(c[0], { type: "body", parameters: [{ type: "text", text: "Sara" }, { type: "text", text: "20%" }] });
  assert.deepEqual(c[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "abc" }] });
  assert.equal(c[2].sub_type, "copy_code");
});
check("send payload without parameters omits components", () => {
  const summary = summarizeComponents([{ type: "BODY", text: "Hello" }]);
  const p = buildTemplateSendPayload({ to: "1", name: "n", language: "ar", summary, params: { body: [] } });
  assert.equal("components" in p.template, false);
});

console.log("text helpers");
check("variables, rendering, samples, RTL", () => {
  assert.deepEqual(extractVariables("a {{1}} b {{ 2 }} {{1}}"), [1, 2, 1]);
  assert.equal(renderWithValues("Hi {{1}}, {{2}}", ["Sara", ""]), "Hi Sara, {{2}}");
  assert.deepEqual(syncBodySamples("{{1}} {{2}}", ["a"]), ["a", ""]);
  assert.deepEqual(syncBodySamples("none", ["a"]), []);
  assert.ok(isRtlText("مرحبا بكم في متجرنا"));
  assert.ok(!isRtlText("Hello world"));
});

console.log("phone");
check("international formats normalise; national formats are rejected", () => {
  assert.deepEqual(normalizePhone("+974 5512-3456"), { ok: true, e164: "+97455123456", digits: "97455123456" });
  assert.equal((normalizePhone("0097455123456") as any).e164, "+97455123456");
  assert.equal((normalizePhone("97455123456") as any).e164, "+97455123456");
  assert.equal((normalizePhone("+٩٧٤٥٥١٢٣٤٥٦") as any).e164, "+97455123456");
  assert.equal(normalizePhone("0551234567").ok, false);
  assert.equal(normalizePhone("").ok, false);
  assert.equal(normalizePhone("+12").ok, false);
  assert.equal(normalizePhone("+1234567890123456").ok, false);
  assert.equal(normalizePhone("+97455abc456").ok, false);
  assert.equal(phoneKey("+974 5512 3456"), "97455123456");
  assert.equal(phoneKey("nope"), null);
});

console.log("opt-out");
check("English and Arabic STOP replies", () => {
  for (const t of ["STOP", " stop. ", "Unsubscribe", "opt-out", "Stop all", "توقف", "إلغاء الاشتراك", "الغاء", "قف!", "إيقاف"]) {
    assert.ok(isOptOutMessage(t), t);
  }
});
check("ordinary messages never opt out", () => {
  for (const t of ["please don't stop the delivery", "when does the sale end?", "thanks", "", "ok توقف السيارة عند الباب", "stopping by tomorrow"]) {
    assert.ok(!isOptOutMessage(t), t);
  }
  assert.ok(!isOptOutMessage(null));
});

console.log("opt-out strength");
check("clear phrases vs ordinary words that only count when answering a campaign", () => {
  for (const t of ["STOP", "unsubscribe", "Opt out", "stop all", "توقف", "إلغاء الاشتراك", "cancel subscription"]) assert.equal(classifyOptOut(t), "clear", t);
  for (const t of ["cancel", "Cancel.", "end", "quit", "إلغاء", "قف", "وقف"]) assert.equal(classifyOptOut(t), "ambiguous", t);
  for (const t of ["cancel my booking", "thanks", "", "stop calling me at work please", null]) assert.equal(classifyOptOut(t as string), null, String(t));
});

console.log("csv");
check("quotes, CRLF, BOM, delimiter detection", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","he said ""hi"""\r\n'), [["a", "b"], ["x, y", 'he said "hi"']]);
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});
check("contacts import: columns, tags, opt-in, custom fields", () => {
  const csv = [
    "Name,Mobile,Email,Tags,Opted In,Opt In Source,Plan",
    'Sara Ali,+974 5512 3456,s@x.com,"vip;doha",yes,Website form,Gold',
    "Omar,0551234567,,,no,,",
    ",+971501234567,,,,,",
  ].join("\n");
  const r = parseContactsCsv(csv);
  assert.equal(r.fileError, null);
  assert.equal(r.hasOptInColumn, true);
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.rows[0].tags, ["vip", "doha"]);
  assert.equal(r.rows[0].optedIn, true);
  assert.equal(r.rows[0].optInSource, "Website form");
  assert.deepEqual(r.rows[0].custom, { Plan: "Gold" });
  assert.equal(r.rows[1].optedIn, false);
  assert.equal(r.rows[2].optedIn, null);
  assert.equal(r.rows[0].line, 2);
});
check("contacts import: first/last name merge; missing phone column is a file error", () => {
  const r = parseContactsCsv("first name,last name,phone\nSara,Ali,+97455123456");
  assert.equal(r.rows[0].name, "Sara Ali");
  assert.match(parseContactsCsv("name,email\nA,a@x.com").fileError ?? "", /phone column/);
  assert.match(parseContactsCsv("").fileError ?? "", /empty/);
});

console.log("variable mapping");
check("fields, fixed text, fallback and missing values", () => {
  const contact = { name: "Sara Ali", phone: "+97455123456", email: null, country: null, metadata: { wa_custom: { Plan: "Gold" } } };
  const ok = resolveVariables(
    { "1": { type: "field", value: "first_name" }, "2": { type: "text", value: "20%" }, "3": { type: "field", value: "Plan" } },
    3,
    contact,
  );
  assert.deepEqual(ok, { ok: true, values: ["Sara", "20%", "Gold"] });
  const miss = resolveVariables({ "1": { type: "field", value: "country" } }, 2, contact);
  assert.deepEqual(miss, { ok: false, missing: [1, 2] });
  const fb = resolveVariables({ "1": { type: "field", value: "country", fallback: "there" } }, 1, contact);
  assert.deepEqual(fb, { ok: true, values: ["there"] });
  assert.deepEqual(unmappedVariables({ "1": { type: "text", value: "x" } }, 3), [2, 3]);
});

console.log(`\n${passed} checks passed`);
