/* eslint-disable @typescript-eslint/no-explicit-any -- test inspects loosely-typed Meta JSON */
/**
 * WhatsApp template TYPES: offer, carousel, authentication, flows, catalog, multi-product, call
 * permission, location header. Validation, the exact Meta payloads (limited-time offer, carousel and
 * location header follow Meta's documentation, read 2026-11-25), reading them back, the values a
 * campaign must supply, and the formatting parser used by the live preview.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/template-types.test.ts
 */
import assert from "node:assert/strict";

import { formFromComponents } from "./template-status.ts";
import {
  buildCreateTemplateBody,
  buildTemplateSendPayload,
  emptyCarouselCard,
  emptyTemplateForm,
  summarizeComponents,
  validateTemplateForm,
  type WaTemplateForm,
} from "./template-schema.ts";
import { HIDDEN_TYPES, OFFERED_TYPES, TEMPLATE_TYPES, isBuildableType } from "./template-types.ts";
import { mappingSlots, parseProductSections, resolveSendValues, toSendParams } from "./variables.ts";
import { parseWhatsAppText, toggleMarker } from "./wa-format.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const comps = (f: WaTemplateForm) => buildCreateTemplateBody(f).components as any[];

function lto(): WaTemplateForm {
  const f = emptyTemplateForm("lto");
  f.name = "limited_offer";
  f.lto = { text: "Expiring offer!", hasExpiration: true };
  f.header = { type: "image", text: "", textSample: "", mediaHandle: "4::abc", mediaFileName: "a.jpg", mediaPreview: "" };
  f.body = "Good news, {{1}}! Use code {{2}} to get 25% off all packages this week.";
  f.bodySamples = ["Pablo", "CARIBE25"];
  f.buttons = [
    { type: "copy_code", text: "", code: "CARIBE25" },
    { type: "url", text: "Book now!", url: "https://example.com/book?ref={{1}}", urlSample: "n3mtql" },
  ];
  return f;
}

function carousel(): WaTemplateForm {
  const f = emptyTemplateForm("carousel");
  f.name = "succulents";
  f.body = "Rare succulents for sale! {{1}}, add these to your collection.";
  f.bodySamples = ["Pablo"];
  const card = () => ({
    ...emptyCarouselCard(),
    mediaHandle: "4::card",
    mediaFileName: "c.jpg",
    buttons: [
      { type: "quick_reply" as const, text: "Send me more" },
      { type: "url" as const, text: "Shop", url: "https://example.com/shop/{{1}}", urlSample: "blue-elf" },
    ],
  });
  f.carousel.cards = [card(), card()];
  return f;
}

console.log("limited time offer");
check("a complete offer is valid and builds Meta's documented components", () => {
  const f = lto();
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const c = comps(f);
  assert.deepEqual(c.map((x) => x.type), ["HEADER", "LIMITED_TIME_OFFER", "BODY", "BUTTONS"]);
  assert.deepEqual(c[1].limited_time_offer, { text: "Expiring offer!", has_expiration: true });
  assert.equal(buildCreateTemplateBody(f).category, "MARKETING");
  assert.deepEqual(c[3].buttons.map((b: any) => b.type), ["COPY_CODE", "URL"]);
});
check("offer rules: 16-character headline, no footer, only URL / copy code buttons, 600-character body", () => {
  const f = lto();
  f.lto.text = "This headline is far too long";
  f.footer = "Reply STOP";
  f.buttons.push({ type: "quick_reply", text: "Hi" });
  f.body = "x".repeat(601);
  const e = validateTemplateForm(f).errors;
  assert.ok(e["lto.text"] && e.footer && e.buttons && e.body);
  const g = lto();
  g.category = "UTILITY";
  assert.ok(validateTemplateForm(g).errors.category);
});
check("the send payload carries the expiry in Unix milliseconds, the coupon and the URL suffix", () => {
  const f = lto();
  const p = buildTemplateSendPayload({
    to: "1",
    name: "limited_offer",
    language: "en",
    summary: summarizeComponents(comps(f)),
    params: { body: ["Pablo", "CARIBE25"], headerMediaUrl: "https://x.com/a.jpg", ltoExpiresAtMs: 1698562800000, couponCode: "CARIBE25", urlSuffix: { 1: "n3mtql" } },
  }) as any;
  const c = p.template.components;
  assert.deepEqual(c.map((x: any) => x.type), ["header", "body", "limited_time_offer", "button", "button"]);
  assert.equal(c[2].parameters[0].limited_time_offer.expiration_time_ms, 1698562800000);
  assert.deepEqual(c[3].parameters[0], { type: "coupon_code", coupon_code: "CARIBE25" });
  assert.equal(c[4].sub_type, "url");
});
check("an offer without a countdown sends no expiry parameter", () => {
  const f = lto();
  f.lto.hasExpiration = false;
  const s = summarizeComponents(comps(f));
  const p = buildTemplateSendPayload({ to: "1", name: "n", language: "en", summary: s, params: { body: ["a", "b"], headerMediaUrl: "https://x.com/a.jpg", couponCode: "C", urlSuffix: { 1: "z" } } }) as any;
  assert.ok(!p.template.components.some((x: any) => x.type === "limited_time_offer"));
  assert.ok(!mappingSlots(s).some((x) => x.kind === "expiry"));
});

console.log("carousel");
check("2 to 10 cards, same shape on every card, builds Meta's carousel component", () => {
  const f = carousel();
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const c = comps(f);
  assert.deepEqual(c.map((x) => x.type), ["BODY", "CAROUSEL"]);
  assert.equal(c[1].cards.length, 2);
  assert.deepEqual(c[1].cards[0].components.map((x: any) => x.type), ["HEADER", "BUTTONS"]);
  assert.equal(c[1].cards[0].components[0].format, "IMAGE");
  assert.deepEqual(c[1].cards[0].components[0].example, { header_handle: ["4::card"] });
});
check("carousel rules are enforced", () => {
  const one = carousel();
  one.carousel.cards = [one.carousel.cards[0]];
  assert.ok(validateTemplateForm(one).errors.cards);
  const eleven = carousel();
  eleven.carousel.cards = Array.from({ length: 11 }, () => eleven.carousel.cards[0]);
  assert.ok(validateTemplateForm(eleven).errors.cards);
  const mismatch = carousel();
  mismatch.carousel.cards[1].buttons = [{ type: "quick_reply", text: "Only one" }];
  assert.ok(validateTemplateForm(mismatch).errors["cards.1.buttons"]);
  const noMedia = carousel();
  noMedia.carousel.cards[0].mediaHandle = "";
  assert.ok(validateTemplateForm(noMedia).errors["cards.0.media"]);
  const partialText = carousel();
  partialText.carousel.cards[0].body = "Only card one has text";
  assert.ok(validateTemplateForm(partialText).errors["cards.1.body"]);
  const threeBtn = carousel();
  threeBtn.carousel.cards.forEach((c) => c.buttons.push({ type: "phone", text: "Call", phone: "+97455123456" }));
  assert.ok(validateTemplateForm(threeBtn).errors["cards.0.buttons"]);
});
check("sending a carousel produces card_index entries with media, quick-reply payload and URL suffix", () => {
  const f = carousel();
  const s = summarizeComponents(comps(f));
  assert.equal(s.carousel?.cards.length, 2);
  const slots = mappingSlots(s).map((x) => x.key);
  assert.deepEqual(slots, ["1", "card_0_media", "card_0_u1", "card_1_media", "card_1_u1"]);
  const mapping = {
    "1": { type: "text" as const, value: "Sara" },
    card_0_media: { type: "text" as const, value: "https://x.com/0.jpg" },
    card_0_u1: { type: "text" as const, value: "blue elf" },
    card_1_media: { type: "text" as const, value: "https://x.com/1.jpg" },
    card_1_u1: { type: "text" as const, value: "red-fern" },
  };
  const r = resolveSendValues(mapping, s, { name: "Sara", phone: null, email: null, country: null });
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = buildTemplateSendPayload({ to: "1", name: "succulents", language: "en", summary: s, params: toSendParams(r.values) }) as any;
  const carouselComp = p.template.components.find((c: any) => c.type === "carousel");
  assert.equal(carouselComp.cards.length, 2);
  assert.equal(carouselComp.cards[1].card_index, 1);
  assert.deepEqual(carouselComp.cards[0].components[0].parameters[0], { type: "image", image: { link: "https://x.com/0.jpg" } });
  assert.equal(carouselComp.cards[0].components[1].sub_type, "quick_reply");
  assert.equal(carouselComp.cards[0].components[2].parameters[0].text, "blue%20elf");
});

console.log("location header, call permission");
check("a location header needs no sample and the send carries the coordinates", () => {
  const f = emptyTemplateForm("custom");
  f.name = "grand_opening";
  f.body = "Visit us on opening day for a special welcome gift.";
  f.header.type = "location";
  assert.deepEqual(validateTemplateForm(f).errors, {});
  assert.deepEqual(comps(f)[0], { type: "HEADER", format: "LOCATION" });
  const s = summarizeComponents(comps(f));
  assert.deepEqual(mappingSlots(s).map((x) => [x.key, !!x.optional]), [["loc_lat", false], ["loc_lng", false], ["loc_name", true], ["loc_address", true]]);
  const r = resolveSendValues(
    { loc_lat: { type: "text", value: "25.2854" }, loc_lng: { type: "text", value: "51.5310" }, loc_name: { type: "text", value: "Cafe" } },
    s,
    { name: null, phone: null, email: null, country: null },
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = buildTemplateSendPayload({ to: "1", name: "n", language: "en", summary: s, params: toSendParams(r.values) }) as any;
  assert.deepEqual(p.template.components[0].parameters[0].location, { latitude: "25.2854", longitude: "51.5310", name: "Cafe" });
});
check("a call-permission request is a body plus the call_permission_request component", () => {
  const f = emptyTemplateForm("call_permission");
  f.name = "call_me";
  f.body = "Hi {{1}}, can we call you about your booking today";
  f.bodySamples = ["Sara"];
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const c = comps(f);
  assert.deepEqual(c.map((x) => x.type), ["BODY", "call_permission_request"]);
  assert.equal(summarizeComponents(c).callPermission, true);
  const empty = emptyTemplateForm("call_permission");
  empty.name = "call_me2";
  assert.deepEqual(validateTemplateForm(empty).errors, {}); // body is optional
  f.buttons = [{ type: "quick_reply", text: "x" }];
  assert.ok(validateTemplateForm(f).errors.buttons);
});

console.log("authentication, flows, catalog, multi-product");
check("authentication: fixed category, button label and expiry validated, OTP button built", () => {
  const f = emptyTemplateForm("auth");
  f.name = "login_code";
  assert.equal(f.category, "AUTHENTICATION");
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const c = comps(f);
  assert.deepEqual(c[0], { type: "BODY", add_security_recommendation: true });
  assert.deepEqual(c[1], { type: "FOOTER", code_expiration_minutes: 10 });
  assert.deepEqual(c[2].buttons[0], { type: "OTP", otp_type: "COPY_CODE", text: "Copy code" });
  f.auth.expiryMinutes = 0;
  assert.ok(validateTemplateForm(f).errors["auth.expiryMinutes"]);
  f.auth.expiryMinutes = 91;
  assert.ok(validateTemplateForm(f).errors["auth.expiryMinutes"]);
  f.auth.expiryMinutes = 10;
  f.category = "MARKETING";
  assert.ok(validateTemplateForm(f).errors.category);
});
check("flows: needs a numeric Flow ID and a label; builds a FLOW button", () => {
  const f = emptyTemplateForm("flows");
  f.name = "signup_form";
  f.body = "Reserve your table in thirty seconds with our short form.";
  assert.ok(validateTemplateForm(f).errors["flow.flowId"]);
  f.flow.flowId = "123456789012345";
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const b = comps(f)[1].buttons[0];
  assert.deepEqual(b, { type: "FLOW", text: "Open form", flow_id: "123456789012345", flow_action: "navigate" });
  f.flow.screen = "WELCOME";
  assert.equal(comps(f)[1].buttons[0].navigate_screen, "WELCOME");
});
check("catalog and multi-product build their fixed buttons; custom buttons are refused", () => {
  const cat = emptyTemplateForm("catalog");
  cat.name = "see_catalog";
  cat.body = "Browse our whole range right here in WhatsApp today.";
  assert.deepEqual(validateTemplateForm(cat).errors, {});
  assert.deepEqual(comps(cat)[1].buttons, [{ type: "CATALOG", text: "View catalog" }]);
  const mpm = emptyTemplateForm("mpm");
  mpm.name = "see_items";
  mpm.body = "Pick your favourites from today's menu with one tap.";
  assert.ok(validateTemplateForm(mpm).errors["header.text"], "a multi-product template needs a text header");
  mpm.header.text = "Today's menu";
  assert.equal(validateTemplateForm(mpm).errors["header.text"], undefined);
  assert.deepEqual(comps(mpm)[2].buttons, [{ type: "MPM", text: "View items" }]);
  mpm.buttons = [{ type: "url", text: "x", url: "https://example.com/x" }];
  assert.ok(validateTemplateForm(mpm).errors.buttons);
  mpm.buttons = [];
  mpm.header.type = "image";
  assert.ok(validateTemplateForm(mpm).errors["header.type"]);
});

console.log("catalog and multi-product sends");
check("a catalog template is sendable: it needs a thumbnail product and sends Meta's documented CATALOG button", () => {
  const cat = emptyTemplateForm("catalog");
  cat.name = "see_catalog";
  cat.body = "Browse our whole range right here in WhatsApp today.";
  const summary = summarizeComponents(comps(cat));
  assert.equal(summary.unsupportedReason, null);
  assert.deepEqual(mappingSlots(summary).map((s) => [s.key, s.kind]), [["thumb", "thumb"]]);
  const r = resolveSendValues({ thumb: { type: "text", value: "sku_1042" } }, summary, { name: "Sara", phone: null, email: null, country: null });
  assert.equal(r.ok, true);
  const missing = resolveSendValues({}, summary, { name: "Sara", phone: null, email: null, country: null });
  assert.equal(missing.ok, false);
  const p = buildTemplateSendPayload({ to: "1", name: "see_catalog", language: "en", summary, params: toSendParams((r as any).values) }) as any;
  assert.deepEqual(p.template.components.find((c: any) => c.type === "button"), {
    type: "button", sub_type: "CATALOG", index: 0, parameters: [{ type: "action", action: { thumbnail_product_retailer_id: "sku_1042" } }],
  });
});

check("a multi-product template sends the thumbnail and the sections exactly as Meta documents (mpm, product_items)", () => {
  const mpm = emptyTemplateForm("mpm");
  mpm.name = "see_items";
  mpm.header.text = "Today's menu";
  mpm.body = "Pick your favourites from today's menu with one tap.";
  const summary = summarizeComponents(comps(mpm));
  assert.equal(summary.unsupportedReason, null);
  assert.deepEqual(mappingSlots(summary).map((s) => s.key), ["thumb", "sections"]);
  const sections = JSON.stringify([
    { title: "Burgers", productIds: ["b1", "b2"] },
    { title: "Rolls", productIds: ["r1"] },
  ]);
  const r = resolveSendValues({ thumb: { type: "text", value: "b1" }, sections: { type: "text", value: sections } }, summary, { name: null, phone: null, email: null, country: null });
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = buildTemplateSendPayload({ to: "1", name: "see_items", language: "en", summary, params: toSendParams((r as any).values) }) as any;
  assert.deepEqual(p.template.components.find((c: any) => c.type === "button"), {
    type: "button", sub_type: "mpm", index: 0,
    parameters: [{ type: "action", action: { thumbnail_product_retailer_id: "b1", sections: [
      { title: "Burgers", product_items: [{ product_retailer_id: "b1" }, { product_retailer_id: "b2" }] },
      { title: "Rolls", product_items: [{ product_retailer_id: "r1" }] },
    ] } }],
  });
  // sections that Meta would refuse are caught first
  const bad = resolveSendValues({ thumb: { type: "text", value: "b1" }, sections: { type: "text", value: "[]" } }, summary, { name: null, phone: null, email: null, country: null });
  assert.equal(bad.ok, false);
});

check("section rules: 10 sections, 30 products in all, titles required and at most 24 characters, no product twice", () => {
  const sec = (title: string, n: number, from = 0) => ({ title, productIds: Array.from({ length: n }, (_, i) => `p${from + i}`) });
  assert.equal(parseProductSections(JSON.stringify([sec("A", 2), sec("B", 3, 10)])).ok, true);
  const err = (v: unknown) => { const r = parseProductSections(JSON.stringify(v)); return r.ok ? "" : r.error; };
  assert.match(err([]), /at least one section/);
  assert.match(err([sec("", 1)]), /title/);
  assert.match(err([sec("x".repeat(25), 1)]), /24 characters/);
  assert.match(err([{ title: "A", productIds: [] }]), /at least one product/);
  assert.match(err([sec("A", 2), sec("B", 2)]), /twice/);
  assert.match(err([sec("A", 16), sec("B", 15, 100)]), /At most 30 products/);
  assert.match(err(Array.from({ length: 11 }, (_, i) => sec(`S${i}`, 1, i * 10))), /At most 10 sections/);
  assert.equal(parseProductSections("not json").ok, false);
});

console.log("order, checkout and payment types");
check("order status: utility sub-category, body and footer only", () => {
  const f = emptyTemplateForm("order_status");
  f.name = "order_update";
  f.body = "Hi {{1}}, here is an update on your order {{2}}. Thank you for shopping with us.";
  f.bodySamples = ["Emma", "1042"];
  f.footer = "Thank you";
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const body = buildCreateTemplateBody(f) as any;
  assert.equal(body.category, "UTILITY");
  assert.equal(body.sub_category, "ORDER_STATUS");
  assert.deepEqual(body.components.map((c: any) => c.type), ["BODY", "FOOTER"]);
  f.category = "MARKETING";
  assert.ok(validateTemplateForm(f).errors.category);
});
check("order details: Review and Pay button; marketing adds display_format", () => {
  const f = emptyTemplateForm("order_details");
  f.name = "order_invoice";
  f.body = "Hi {{1}}, your order {{2}} is ready. Tap below to review and pay.";
  f.bodySamples = ["Emma", "1042"];
  assert.equal(f.category, "UTILITY");
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const util = buildCreateTemplateBody(f) as any;
  assert.equal(util.display_format, undefined);
  assert.deepEqual(util.components.at(-1).buttons, [{ type: "ORDER_DETAILS", text: "Review and Pay" }]);
  f.category = "MARKETING";
  assert.equal((buildCreateTemplateBody(f) as any).display_format, "order_details");
  f.buttons = [{ type: "url", text: "x", url: "https://example.com/x" }];
  assert.ok(validateTemplateForm(f).errors.buttons);
});
check("checkout button: marketing, Buy now", () => {
  const f = emptyTemplateForm("checkout");
  f.name = "buy_now";
  f.body = "The new collection is here. Check out in one tap and it is yours today.";
  assert.deepEqual(validateTemplateForm(f).errors, {});
  const c = comps(f);
  assert.deepEqual(c.at(-1).buttons, [{ type: "order_details", text: "Buy now" }]);
  assert.equal(formFromComponents({ name: "x", language: "en", category: "MARKETING", components: c }).type, "checkout");
});
check("payment request: method and example are built into the PAYMENT_REQUEST button", () => {
  const f = emptyTemplateForm("payment_request");
  f.name = "pay_now";
  f.body = "Hi {{1}}, your payment is ready. Tap the button below to pay safely.";
  f.bodySamples = ["Emma"];
  assert.ok(validateTemplateForm(f).errors["payment.sample"]);
  f.payment = { method: "pix_dynamic_code", sample: "00020101021226700014br.gov.bcb.pix" };
  assert.deepEqual(validateTemplateForm(f).errors, {});
  assert.deepEqual(comps(f).at(-1).buttons[0], { type: "PAYMENT_REQUEST", text: "Copy Pix code", payment_setting: { type: "pix_dynamic_code", pix_dynamic_code: { code: "00020101021226700014br.gov.bcb.pix" } } });
  f.payment = { method: "boleto", sample: "03399026944140000002628346101018898510000008848" };
  assert.equal(comps(f).at(-1).buttons[0].payment_setting.boleto.digitable_line, "03399026944140000002628346101018898510000008848");
  f.payment = { method: "payment_link", sample: "not a link" };
  assert.ok(validateTemplateForm(f).errors["payment.sample"]);
  f.payment = { method: "payment_link", sample: "https://pay.example.com/i/1" };
  const back = formFromComponents({ name: "x", language: "en", category: "UTILITY", components: comps(f) });
  assert.equal(back.type, "payment_request");
  assert.deepEqual(back.payment, { method: "payment_link", sample: "https://pay.example.com/i/1" });
  assert.match(summarizeComponents(comps(f)).unsupportedReason ?? "", /payment/i);
});

console.log("reading templates back");
check("the type, fields and unsupported reasons are recovered from Meta components", () => {
  for (const [form, type] of [[lto(), "lto"], [carousel(), "carousel"]] as const) {
    const back = formFromComponents({ name: form.name, language: "en", category: "MARKETING", components: comps(form) });
    assert.equal(back.type, type);
  }
  const lt = formFromComponents({ name: "x", language: "en", category: "MARKETING", components: comps(lto()) });
  assert.deepEqual(lt.lto, { text: "Expiring offer!", hasExpiration: true });
  assert.equal(lt.buttons.length, 2);
  const car = formFromComponents({ name: "x", language: "en", category: "MARKETING", components: comps(carousel()) });
  assert.equal(car.carousel.cards.length, 2);
  assert.equal(car.carousel.cards[0].buttons.length, 2);

  const flow = emptyTemplateForm("flows");
  flow.name = "f";
  flow.body = "Reserve your table in thirty seconds with our short form.";
  flow.flow.flowId = "123456789012345";
  const fb = formFromComponents({ name: "f", language: "en", category: "MARKETING", components: comps(flow) });
  assert.equal(fb.type, "flows");
  assert.equal(fb.flow.flowId, "123456789012345");

  const auth = formFromComponents({ name: "a", language: "en", category: "AUTHENTICATION", components: comps({ ...emptyTemplateForm("auth"), name: "a" }) });
  assert.equal(auth.type, "auth");
  assert.equal(auth.category, "AUTHENTICATION");
  assert.equal(auth.auth.expiryMinutes, 10);

  // Flows templates can be sent by a campaign: the button carries the recipient's id as the flow token.
  const fs = summarizeComponents(comps(flow));
  assert.equal(fs.unsupportedReason, null);
  const fp = buildTemplateSendPayload({ to: "1", name: "f", language: "en", summary: fs, params: { body: [], flowToken: "rec-123" } }) as any;
  const fbtn = fp.template.components.find((c: any) => c.type === "button");
  assert.deepEqual(fbtn, { type: "button", sub_type: "flow", index: "0", parameters: [{ type: "action", action: { flow_token: "rec-123" } }] });
  const noToken = buildTemplateSendPayload({ to: "1", name: "f", language: "en", summary: fs, params: { body: [] } }) as any;
  assert.equal(noToken.template.components[0].parameters[0].action.flow_token, "unused", "Meta's documented default");
  assert.match(summarizeComponents(comps({ ...emptyTemplateForm("auth"), name: "a" })).unsupportedReason ?? "", /OTP/);
  const cat = emptyTemplateForm("catalog");
  cat.body = "Browse our whole range right here in WhatsApp today.";
  assert.equal(summarizeComponents(comps(cat)).unsupportedReason, null, "catalog templates can now be sent by a campaign");
  assert.equal(summarizeComponents(comps(lto())).unsupportedReason, null);
  assert.equal(summarizeComponents(comps(carousel())).unsupportedReason, null);
});
check("an old saved form without a type is a custom template", () => {
  const f = { ...emptyTemplateForm(), name: "old" } as any;
  delete f.type;
  f.body = "Hello there, welcome to our little shop today.";
  assert.deepEqual(validateTemplateForm(f as WaTemplateForm).errors, {});
});

console.log("the catalogue of types");
check("eight types are offered, every one has a category; the India/Brazil-only four are not offered", () => {
  assert.equal(TEMPLATE_TYPES.length, 12);
  assert.equal(OFFERED_TYPES.length, 8);
  for (const t of OFFERED_TYPES) assert.ok(isBuildableType(t.id) && t.categories.length > 0, t.id);
  for (const id of HIDDEN_TYPES) assert.equal(isBuildableType(id), false, id);
  assert.deepEqual(HIDDEN_TYPES.slice().sort(), ["checkout", "order_details", "order_status", "payment_request"]);
  assert.equal(isBuildableType("nope"), false);
});

console.log("WhatsApp text formatting");
check("bold, italic, strikethrough and monospace; markers inside words stay plain", () => {
  const plain = (s: string) => parseWhatsAppText(s).map((x) => x.text).join("");
  assert.equal(plain("Enjoy *20% off* now"), "Enjoy 20% off now");
  const segs = parseWhatsAppText("Enjoy *20% off* and _soon_ ~gone~ ```code```");
  assert.deepEqual(segs.filter((x) => x.bold).map((x) => x.text), ["20% off"]);
  assert.deepEqual(segs.filter((x) => x.italic).map((x) => x.text), ["soon"]);
  assert.deepEqual(segs.filter((x) => x.strike).map((x) => x.text), ["gone"]);
  assert.deepEqual(segs.filter((x) => x.mono).map((x) => x.text), ["code"]);
  assert.equal(parseWhatsAppText("summer_sale_2026").length, 1); // snake_case is not italic
  assert.equal(parseWhatsAppText("5 * 3 * 2").some((x) => x.bold), false); // spaces inside: not bold
  const nested = parseWhatsAppText("*bold _and italic_*");
  assert.ok(nested.some((x) => x.bold && x.italic));
});
check("toggling a marker wraps and unwraps the selection", () => {
  const a = toggleMarker("hello world", 6, 11, "*");
  assert.equal(a.value, "hello *world*");
  const b = toggleMarker(a.value, a.start, a.end, "*");
  assert.equal(b.value, "hello world");
  assert.equal(toggleMarker("hi ", 3, 3, "_").value, "hi __");
});

console.log(`\n${passed} checks passed`);
