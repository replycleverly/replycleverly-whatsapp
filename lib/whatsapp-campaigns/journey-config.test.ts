/**
 * Journeys: the tree of steps, how the engine finds its way through it, and the yes/no conditions.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/journey-config.test.ts
 */
import assert from "node:assert/strict";

import {
  describeCondition,
  emptyJourneyConfig,
  evalCondition,
  flattenJourney,
  indexJourney,
  newStep,
  validateJourneyConfig,
  type JourneyConfig,
  type JourneyStep,
} from "./journey-config.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const send = (id: string): JourneyStep => ({ id, type: "send", templateId: "tpl", mapping: {} });
const cfg = (steps: JourneyStep[], over: Partial<JourneyConfig> = {}): JourneyConfig => ({ tag: "Leads", enrolExisting: false, steps, ...over });

const tree: JourneyStep[] = [
  send("a"),
  { id: "w", type: "wait", hours: 48 },
  {
    id: "wf", type: "wait_for", condition: { kind: "button", label: "Yes please" }, hours: 72,
    yes: [send("b")],
    no: [send("c"), { id: "t", type: "tag", action: "add", tag: "cold" }],
  },
];

check("indexJourney: every step knows what follows it and where its branches lead", () => {
  const ix = indexJourney(tree);
  assert.equal(ix.size, 6);
  assert.equal(ix.get("a")!.next, "w");
  assert.equal(ix.get("w")!.next, "wf");
  assert.equal(ix.get("wf")!.next, null, "a branch finishes its list");
  assert.equal(ix.get("wf")!.yesFirst, "b");
  assert.equal(ix.get("wf")!.noFirst, "c");
  assert.equal(ix.get("c")!.next, "t");
  assert.equal(ix.get("t")!.next, null, "end of the 'no' list");
  assert.equal(ix.get("b")!.depth, 1);
});

check("flattenJourney lists steps in reading order", () => {
  assert.deepEqual(flattenJourney(tree).map((s) => s.id), ["a", "w", "wf", "b", "c", "t"]);
});

check("a good journey has no problems", () => {
  assert.deepEqual(validateJourneyConfig(cfg(tree)), []);
});

check("validation: list, steps, a message and a template are required", () => {
  assert.match(validateJourneyConfig(cfg(tree, { tag: " " }))[0], /list that starts/);
  assert.ok(validateJourneyConfig(cfg([])).some((m) => /at least one step/.test(m)));
  assert.ok(validateJourneyConfig(cfg([{ id: "w", type: "wait", hours: 5 }])).some((m) => /at least one message/.test(m)));
  assert.ok(validateJourneyConfig(cfg([{ id: "a", type: "send", templateId: "", mapping: {} }])).some((m) => /choose an approved template/.test(m)));
});

check("validation: waits, tags and branch rules", () => {
  assert.ok(validateJourneyConfig(cfg([send("a"), { id: "w", type: "wait", hours: 0 }])).some((m) => /between 1 hour/.test(m)));
  assert.ok(validateJourneyConfig(cfg([send("a"), { id: "w", type: "wait", hours: 24 * 91 }])).some((m) => /between 1 hour/.test(m)));
  assert.ok(validateJourneyConfig(cfg([send("a"), { id: "t", type: "tag", action: "add", tag: " " }])).some((m) => /needs a tag name/.test(m)));
  assert.ok(validateJourneyConfig(cfg([send("a"), { id: "b", type: "branch", condition: { kind: "tag", tag: "" }, yes: [], no: [] }])).some((m) => /choose the tag/.test(m)));
  // nothing may follow a branch or an End
  const after = validateJourneyConfig(cfg([send("a"), { id: "e", type: "end" }, send("z")]));
  assert.ok(after.some((m) => /nothing can come after/.test(m)), after.join("|"));
  const afterBranch = validateJourneyConfig(cfg([send("a"), { id: "b", type: "branch", condition: { kind: "reply" }, yes: [], no: [] }, send("z")]));
  assert.ok(afterBranch.some((m) => /nothing can come after/.test(m)));
});

check("validation: duplicated ids, too many steps, too deep", () => {
  assert.ok(validateJourneyConfig(cfg([send("a"), send("a")])).some((m) => /duplicated/.test(m)));
  const many = Array.from({ length: 31 }, (_, i) => send(`s${i}`));
  assert.ok(validateJourneyConfig(cfg(many)).some((m) => /at most 30 steps/.test(m)));
  assert.ok(validateJourneyConfig(cfg(many.slice(0, 16))).some((m) => /at most 15 messages/.test(m)));
  let deep: JourneyStep[] = [send("leaf")];
  for (let i = 0; i < 6; i++) deep = [{ id: `b${i}`, type: "branch", condition: { kind: "reply" }, yes: deep, no: [] }];
  assert.ok(validateJourneyConfig(cfg(deep)).some((m) => /levels deep/.test(m)));
  assert.ok(!validateJourneyConfig(cfg(tree)).some((m) => /levels deep/.test(m)), "a normal journey is not too deep");
});

check("evalCondition: reply, button (any / named, case and spaces ignored), link, form, cart, tag", () => {
  const f = { events: [{ kind: "reply", detail: "hello" }, { kind: "button", detail: "  Yes Please " }], tags: ["VIP"] };
  assert.equal(evalCondition({ kind: "reply" }, f), true);
  assert.equal(evalCondition({ kind: "button", label: "" }, f), true, "any button");
  assert.equal(evalCondition({ kind: "button", label: "yes please" }, f), true);
  assert.equal(evalCondition({ kind: "button", label: "No thanks" }, f), false);
  assert.equal(evalCondition({ kind: "link" }, f), false);
  assert.equal(evalCondition({ kind: "form" }, f), false);
  assert.equal(evalCondition({ kind: "cart" }, { events: [{ kind: "order", detail: "2 items" }], tags: [] }), true, "a cart is an 'order' event");
  assert.equal(evalCondition({ kind: "tag", tag: "vip" }, f), true);
  assert.equal(evalCondition({ kind: "tag", tag: "gold" }, f), false);
  assert.equal(evalCondition({ kind: "reply" }, { events: [], tags: [] }), false);
});

check("newStep / emptyJourneyConfig give valid starting points", () => {
  const e = emptyJourneyConfig();
  assert.equal(e.steps.length, 1);
  assert.equal(e.steps[0].type, "send");
  for (const t of ["send", "wait", "wait_for", "branch", "tag", "end"] as const) assert.equal(newStep(t).type, t);
  assert.notEqual(newStep("wait").id, newStep("wait").id);
});

check("describeCondition reads naturally", () => {
  assert.equal(describeCondition({ kind: "button", label: "Book now" }), "taps “Book now”");
  assert.equal(describeCondition({ kind: "button", label: "" }), "taps a button");
  assert.equal(describeCondition({ kind: "tag", tag: "VIP" }), "has the tag “VIP”");
});

console.log(`\n${passed} journey checks passed`);
