/* eslint-disable @typescript-eslint/no-explicit-any -- test inspects loosely-typed Flow JSON */
/**
 * WhatsApp Flows: the form a business builds, the Flow JSON it becomes (shape per Meta's documentation,
 * read 2026-11-25), and the answers coming back.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/flow-schema.test.ts
 */
import assert from "node:assert/strict";

import {
  buildFlowJson,
  emptyField,
  emptyFlowForm,
  fieldKeys,
  parseFlowResponse,
  validateFlowForm,
  type WaFlowForm,
} from "./flow-schema.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function sample(): WaFlowForm {
  const f = emptyFlowForm();
  f.name = "Sign up form";
  f.heading = "Join our studio";
  f.intro = "Tell us a little about you.";
  f.fields = [
    { ...emptyField("text"), label: "Full name" },
    { ...emptyField("email"), label: "Email" },
    { ...emptyField("dropdown"), label: "Class", options: ["Yoga", "Pilates", "Spin"] },
    { ...emptyField("checkbox"), label: "Days", options: ["Mon", "Tue"], required: false },
    { ...emptyField("date"), label: "Start date" },
    { ...emptyField("textarea"), label: "Notes", required: false, helper: "Anything we should know" },
  ];
  return f;
}

console.log("building the form");
check("a new form is valid once it has a name", () => {
  const f = emptyFlowForm();
  assert.ok(validateFlowForm(f).errors.name);
  f.name = "Contact form";
  assert.deepEqual(validateFlowForm(f).errors, {});
});

check("validation: questions, options and lengths", () => {
  const f = sample();
  assert.deepEqual(validateFlowForm(f).errors, {});
  f.fields[0].label = "";
  f.fields[2].options = ["Yoga", ""];
  f.fields[3].options = ["Mon"];
  f.fields[1].label = "x".repeat(21);
  f.submitLabel = "";
  const e = validateFlowForm(f).errors;
  assert.ok(e["field.0.label"] && e["field.1.label"] && e["field.2.options"] && e["field.3.options"] && e.submitLabel);
  f.fields = [];
  assert.ok(validateFlowForm(f).errors.fields);
  f.fields = Array.from({ length: 13 }, () => ({ ...emptyField("text"), label: "q" }));
  assert.match(validateFlowForm(f).errors.fields, /at most 12/);
  const dup = sample();
  dup.fields[2].options = ["Yoga", "yoga"];
  assert.match(validateFlowForm(dup).errors["field.2.options"], /different/);
});

console.log("Flow JSON");
check("one terminal screen, a Form with the questions, and a Footer that completes with the answers", () => {
  const j: any = buildFlowJson(sample());
  assert.equal(j.version, "5.0");
  assert.equal(j.screens.length, 1);
  const s = j.screens[0];
  assert.equal(s.id, "FORM");
  assert.equal(s.terminal, true);
  assert.equal(s.success, true);
  assert.equal(s.layout.type, "SingleColumnLayout");
  assert.equal(s.layout.children[0].type, "TextHeading");
  assert.equal(s.layout.children[1].type, "TextBody");
  const form = s.layout.children[2];
  assert.equal(form.type, "Form");
  assert.equal(form.name, "form");
  const footer = form.children[form.children.length - 1];
  assert.equal(footer.type, "Footer");
  assert.equal(footer.label, "Submit");
  assert.equal(footer["on-click-action"].name, "complete");
  assert.deepEqual(footer["on-click-action"].payload, {
    full_name: "${form.full_name}",
    email: "${form.email}",
    class: "${form.class}",
    days: "${form.days}",
    start_date: "${form.start_date}",
    notes: "${form.notes}",
  });
});

check("each question becomes Meta's component with the documented properties", () => {
  const form = (buildFlowJson(sample()) as any).screens[0].layout.children[2].children;
  assert.deepEqual(form[0], { type: "TextInput", "input-type": "text", label: "Full name", name: "full_name", required: true });
  assert.equal(form[1]["input-type"], "email");
  assert.equal(form[2].type, "Dropdown");
  assert.deepEqual(form[2]["data-source"], [
    { id: "yoga", title: "Yoga" },
    { id: "pilates", title: "Pilates" },
    { id: "spin", title: "Spin" },
  ]);
  assert.equal(form[3].type, "CheckboxGroup");
  assert.equal(form[3].required, false);
  assert.equal(form[4].type, "DatePicker");
  assert.deepEqual(form[5], { type: "TextArea", label: "Notes", name: "notes", required: false, "helper-text": "Anything we should know" });
});

check("without heading or introduction the form is the only thing on the screen; the JSON round-trips as a string", () => {
  const f = sample();
  f.heading = "";
  f.intro = "";
  const j: any = buildFlowJson(f);
  assert.equal(j.screens[0].layout.children.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(j)), j);
});

check("answer keys are readable, unique and start with a letter", () => {
  const keys = fieldKeys([
    { ...emptyField("text"), label: "Name" },
    { ...emptyField("text"), label: "Name" },
    { ...emptyField("text"), label: "2nd choice" },
    { ...emptyField("text"), label: "اسم" },
  ]);
  assert.deepEqual(keys, ["name", "name_2", "field_3_2nd_choice", "field_4"]);
});

console.log("answers coming back");
check("response_json becomes readable answers with the question text and option titles", () => {
  const r = parseFlowResponse(
    JSON.stringify({ flow_token: "abc-123", full_name: "Emma Johnson", email: "emma@example.com", class: "pilates", days: ["mon", "tue"], start_date: "2026-12-01" }),
    sample(),
  );
  assert.equal(r.flowToken, "abc-123");
  assert.deepEqual(r.answers.map((a) => [a.label, a.value]), [
    ["Full name", "Emma Johnson"],
    ["Email", "emma@example.com"],
    ["Class", "Pilates"],
    ["Days", "Mon, Tue"],
    ["Start date", "2026-12-01"],
  ]);
});

check("without the form we built, raw keys are shown; bad input never throws", () => {
  const r = parseFlowResponse({ flow_token: "t", favourite_colour: "green" }, null);
  assert.deepEqual(r.answers, [{ key: "favourite_colour", label: "favourite colour", value: "green" }]);
  assert.deepEqual(parseFlowResponse("not json", null), { flowToken: null, answers: [] });
  assert.deepEqual(parseFlowResponse(null, null), { flowToken: null, answers: [] });
  assert.deepEqual(parseFlowResponse("[1,2]", null), { flowToken: null, answers: [] });
});

console.log(`\n${passed} checks passed`);
