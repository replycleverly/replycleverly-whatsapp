/**
 * The journey builder's rules: when a journey may run and send, and how cards are added, moved and removed.
 *
 * Run: node --experimental-strip-types --import ./scripts/test-support/register-ts.mjs lib/whatsapp-campaigns/journey-builder.test.ts
 */
import assert from "node:assert/strict";

import { cleanKeywords, flattenJourney, matchesKeyword, pathsOf, validateJourneyConfig, type JourneyStep } from "./journey-config.ts";
import { dripPicture, reminderPicture } from "./journey-picture.ts";
import { layoutJourney } from "./journey-layout.ts";
import { journeyPhase, journeyState, nextSendTime, zonedTime } from "./journey-schedule.ts";
import { buttonsBefore, reactionProblems, templateAbilities } from "./journey-reactions.ts";
import { fillBlanks } from "./template-fill.ts";
import { PRESETS, insertStep, itemStep, moveStep, presetJourney, removeStep, type Slot } from "./journey-tree.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const top = (index: number): Slot => ({ owner: null, side: null, index });
const send = (id: string): JourneyStep => ({ id, type: "send", templateId: "tpl", mapping: {} });
const ids = (steps: JourneyStep[]) => flattenJourney(steps).map((s) => s.id);
const ok = (r: ReturnType<typeof insertStep>) => {
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.steps;
};

check("times are read in the journey's own time zone", () => {
  assert.equal(zonedTime("2026-12-31T09:00", "Asia/Qatar")?.toISOString(), "2026-12-31T06:00:00.000Z");
  assert.equal(zonedTime("2026-07-01T09:00", "Europe/London")?.toISOString(), "2026-07-01T08:00:00.000Z");
  assert.equal(zonedTime("", "UTC"), null);
});

check("before, running and ended; the status people see", () => {
  const s = { startAt: "2026-12-02T09:00", endAt: "2026-12-10T09:00", timezone: "UTC" };
  assert.equal(journeyPhase(s, new Date("2026-12-01T00:00Z")), "before");
  assert.equal(journeyPhase(s, new Date("2026-12-05T00:00Z")), "running");
  assert.equal(journeyPhase(s, new Date("2026-12-10T09:00Z")), "ended");
  assert.equal(journeyState("active", s, new Date("2026-12-01T00:00Z")), "scheduled");
  assert.equal(journeyState("paused", s, new Date("2026-12-05T00:00Z")), "paused");
  assert.equal(journeyState("active", s, new Date("2027-01-01T00:00Z")), "ended");
  assert.equal(journeyState("draft", s, new Date("2027-01-01T00:00Z")), "draft");
});

check("sending hours: now inside them, otherwise the next opening", () => {
  const s = { sendFrom: "09:00", sendTo: "21:00", timezone: "UTC" };
  assert.equal(nextSendTime(s, new Date("2026-12-01T10:00Z")), null);
  assert.equal(nextSendTime(s, new Date("2026-12-01T07:00Z"))?.toISOString(), "2026-12-01T09:00:00.000Z");
  assert.equal(nextSendTime(s, new Date("2026-12-31T22:00Z"))?.toISOString(), "2027-01-01T09:00:00.000Z");
  assert.equal(nextSendTime({}, new Date()), null);
});

check("a split takes the cards after it onto its Yes path", () => {
  const steps = ok(insertStep([send("a"), send("b")], top(1), itemStep("wait_for")));
  assert.equal(steps.length, 2);
  const split = steps[1];
  assert.ok(split.type === "wait_for");
  assert.deepEqual(ids(split.yes), ["b"]);
  assert.deepEqual(split.no, []);
});

check("End only goes at the end, and nothing goes after it", () => {
  assert.equal(insertStep([send("a")], top(0), itemStep("end")).ok, false);
  const ended = ok(insertStep([send("a")], top(1), itemStep("end")));
  assert.equal(insertStep(ended, top(2), send("z")).ok, false);
});

check("move and remove", () => {
  const list = [send("a"), send("b"), send("c")];
  assert.deepEqual(ids(ok(moveStep(list, "c", top(0)))), ["c", "a", "b"]);
  assert.deepEqual(ids(ok(moveStep(list, "a", top(3)))), ["b", "c", "a"]);
  assert.deepEqual(ids(ok(moveStep(list, "b", top(1)))), ["a", "b", "c"]);
  assert.deepEqual(ids(removeStep(list, "b")), ["a", "c"]);
  const split = ok(insertStep(list, top(3), { id: "s", type: "branch", condition: { kind: "reply" }, yes: [send("y")], no: [] }));
  assert.equal(moveStep(split, "s", { owner: "s", side: "no", index: 0 }).ok, false, "not into itself");
  assert.deepEqual(ids(removeStep(split, "s")), ["a", "b", "c"]);
});

check("a new journey is a blank sheet", () => {
  assert.deepEqual(presetJourney("blank").config.steps, []);
});

check("the ready-made journeys include the usual dates", () => {
  const fields = PRESETS.map((p) => presetJourney(p.key).config.start).flatMap((s) => (s?.type === "date" ? [s.dateField] : []));
  assert.deepEqual([...new Set(fields)].sort(), ["anniversary", "appointment_date", "birthday", "due_date", "expiry_date", "renewal_date", "service_date"]);
});

check("every ready-made journey only needs its message and list filled in", () => {
  for (const p of PRESETS) {
    const { config } = presetJourney(p.key);
    const problems = validateJourneyConfig(config).filter((m) => !/list that starts|approved template|tag name/.test(m));
    assert.deepEqual(problems, [], p.key);
    assert.equal(new Set(ids(config.steps)).size, ids(config.steps).length, `${p.key}: ids are unique`);
  }
});

const split: JourneyStep[] = [send("a"), { id: "s", type: "branch", condition: { kind: "reply" }, yes: [send("y")], no: [send("n")] }];

check("the picture: Start sits in the middle, 'If yes' above and 'Else' below", () => {
  const l = layoutJourney(split, {}, { x: 32, y: 40 });
  const y = (id: string) => l.cards.get(id)!.y;
  assert.equal(y("start"), y("a"));
  assert.ok(y("y") < y("s") && y("s") < y("n"));
  assert.equal(y("s") - y("y"), y("n") - y("s"), "evenly either side");
  assert.deepEqual(l.links.filter((x) => x.label).map((x) => x.label), ["If yes", "Else"]);
});

check("a card pulled down takes the rest of its path with it, and columns never change", () => {
  const before = layoutJourney(split, {}, { x: 32, y: 40 });
  const after = layoutJourney(split, { s: 90 }, { x: 32, y: 40 });
  for (const id of ["s", "y", "n"]) {
    assert.equal(after.cards.get(id)!.y, before.cards.get(id)!.y + 90, id);
    assert.equal(after.cards.get(id)!.x, before.cards.get(id)!.x, `${id} stays in its column`);
  }
  assert.deepEqual(after.cards.get("a"), before.cards.get("a"), "cards before it stay");
  assert.equal(after.links.find((x) => x.to === "s")!.y2, before.links.find((x) => x.to === "s")!.y2 + 90);
  assert.equal(after.stubs.find((x) => x.from === "n")!.y, before.stubs.find((x) => x.from === "n")!.y + 90);
  for (const l of after.links) assert.ok(l.x2 > l.x1, "lines always run forwards");
});

check("a card added later lands next to its neighbour, and old saved positions are ignored", () => {
  const longer = ok(insertStep(split, { owner: "s", side: "no", index: 1 }, send("more")));
  const l = layoutJourney(longer, { n: 120 }, { x: 32, y: 40 });
  assert.equal(l.cards.get("more")!.y, l.cards.get("n")!.y);
  assert.equal(l.cards.get("more")!.x - l.cards.get("n")!.x, l.cards.get("n")!.x - l.cards.get("s")!.x);
  const old = { n: { x: 900, y: 400 } } as unknown as Record<string, number>;
  assert.deepEqual(layoutJourney(split, old, { x: 32, y: 40 }).cards, layoutJourney(split, {}, { x: 32, y: 40 }).cards);
  assert.ok(layoutJourney(split, { a: -9999 }, { x: 32, y: 40 }).cards.get("a")!.y >= 0, "never off the page");
});

check("waiting for a tap needs an earlier message with a button", () => {
  const steps: JourneyStep[] = [send("a"), { id: "w", type: "wait_for", condition: { kind: "button", label: "" }, hours: 24, yes: [], no: [] }];
  assert.ok(reactionProblems(steps, () => [], () => []).has("w"));
  assert.equal(reactionProblems(steps, () => ["button"], () => []).size, 0);
  assert.equal(reactionProblems(steps, () => null, () => []).size, 0, "not judged before a template is chosen");
  assert.deepEqual(templateAbilities([{ type: "BODY", text: "Hi" }, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes" }] }]), ["button"]);
});

check("reminders arrive when their names say", () => {
  const timing = (key: Parameters<typeof presetJourney>[0]) => {
    const c = presetJourney(key).config;
    const waited = c.steps.reduce((h, s) => h + (s.type === "wait" ? s.hours : 0), 0) / 24;
    return c.start?.type === "date" ? [c.start.daysBefore, c.start.daysBefore - waited] : [];
  };
  assert.deepEqual(timing("payment"), [3, 1], "3 days before, then the day before");
  assert.deepEqual(timing("expiry"), [30, 7], "30 days before, then a week before");
  assert.deepEqual(timing("birthdayoffer"), [3, 0], "3 days early, then on the day");
});

check("blanks in a message are shown as the customer will read them", () => {
  const mapping = { "1": { type: "field" as const, value: "first_name" }, "2": { type: "text" as const, value: "20%" } };
  assert.equal(fillBlanks("Hi {{1}}, enjoy {{2}} off {{3}}", mapping), "Hi [first name], enjoy 20% off {{3}}");
});

check("old drips and reminders can be shown as a picture", () => {
  const drip = dripPicture({ tag: "VIP", enrolExisting: false, exitOnReply: true, exitOnClick: false, steps: [{ templateId: "t", mapping: {}, delayHours: 0 }, { templateId: "t", mapping: {}, delayHours: 48 }] });
  assert.deepEqual(drip.steps.map((s) => s.type), ["send", "wait", "send"]);
  assert.equal(drip.stopOnReply, true);
  const reminder = reminderPicture({ templateId: "t", mapping: {}, tags: [], dateField: "birthday", dateFormat: "DMY", repeat: "yearly", daysBefore: 1, sendTime: "09:00", timezone: "UTC" });
  assert.equal(reminder.start?.type, "date");
  assert.equal(reminder.steps.length, 1);
});

const buttons = (id: string, labels: string[], inside: JourneyStep[][] = []): JourneyStep => ({
  id, type: "buttons", hours: 24, paths: labels.map((label, i) => ({ id: `${id}${i}`, label, steps: inside[i] ?? [] })), no: [],
});
const journey = (steps: JourneyStep[]) => ({ tag: "x", enrolExisting: false, steps });

check("button paths: what is saved must have one name per path", () => {
  const problems = (labels: string[]) => validateJourneyConfig(journey([send("a"), buttons("b", labels)]));
  assert.deepEqual(problems(["Book", "Call me", "Not now"]), []);
  assert.deepEqual(problems(["Book"]), []);
  assert.match(problems(["Book", ""]).join(), /button's text/);
  assert.match(problems(["Book", "book "]).join(), /same button/);
  assert.match(problems(["1", "2", "3", "4", "5", "6"]).join(), /1 to 5/);
  assert.match(validateJourneyConfig(journey([send("a"), buttons("b", ["Yes"]), send("c")])).join(), /nothing can come after/);
});

check("button paths: cards are added, moved and removed inside any path", () => {
  // Added in the middle: what followed goes onto the first path.
  const placed = ok(insertStep([send("a"), send("z")], top(1), buttons("b", ["Book", "Call me"])));
  assert.deepEqual(pathsOf(placed[1]).map((p) => [p.label, p.steps.map((s) => s.id)]), [["Book", ["z"]], ["Call me", []], ["Else", []]]);
  const second = ok(insertStep(placed, { owner: "b", side: "b1", index: 0 }, send("call")));
  assert.deepEqual(ids(second), ["a", "b", "z", "call"]);
  const moved = ok(moveStep(second, "call", { owner: "b", side: "no", index: 0 }));
  assert.deepEqual(pathsOf(moved[1])[2].steps.map((s) => s.id), ["call"]);
  assert.deepEqual(ids(removeStep(moved, "z")), ["a", "b", "call"]);
  assert.deepEqual(ids(removeStep(moved, "b")), ["a"], "the paths go with it");
});

check("button paths: one row per path, 'Else' lowest, the split in the middle", () => {
  const steps = [send("a"), buttons("b", ["One", "Two"], [[send("p")], [send("q")]])];
  steps[1] = { ...(steps[1] as Extract<JourneyStep, { type: "buttons" }>), no: [send("n")] };
  const l = layoutJourney(steps, {}, { x: 32, y: 40 });
  const y = (id: string) => l.cards.get(id)!.y;
  assert.ok(y("p") < y("q") && y("q") < y("n"));
  assert.equal(y("b"), y("q"), "three paths: level with the middle one");
  assert.deepEqual(l.links.filter((x) => x.label).map((x) => x.label), ["One", "Two", "Else"]);
});

check("button paths need a message that really has those buttons", () => {
  const steps = [send("a"), buttons("b", ["Book", "Call me"])];
  const run = (texts: string[]) => reactionProblems(steps, () => (texts.length ? ["button"] : []), () => texts);
  assert.equal(run(["book", "Call me", "Not now"]).size, 0);
  assert.match(run(["Book"]).get("b") ?? "", /“Call me”/);
  assert.match(run([]).get("b") ?? "", /no message before it has a reply button/);
  assert.deepEqual(buttonsBefore(steps, { owner: null, side: null, index: 1 }, () => ["Book"]), ["Book"]);
  assert.deepEqual(buttonsBefore(steps, { owner: "b", side: "b0", index: 0 }, () => ["Book"]), ["Book"]);
  assert.deepEqual(buttonsBefore(steps, { owner: null, side: null, index: 0 }, () => ["Book"]), []);
});

check("a typed word starts a journey only as a whole word", () => {
  assert.ok(matchesKeyword("PRICE", ["price"]));
  assert.ok(matchesKeyword("what is the price?", ["price"]));
  assert.ok(matchesKeyword("send the  Price List please", ["price list"]));
  assert.ok(matchesKeyword("السعر من فضلك", ["السعر"]));
  assert.ok(matchesKeyword("c++ course", ["c++"]));
  assert.ok(!matchesKeyword("priceless", ["price"]));
  assert.ok(!matchesKeyword("hello", []));
  assert.deepEqual(cleanKeywords([" Price ", "price", "", "menu"]), ["price", "menu"]);
});

check("a message start needs a word, and never an unsubscribe word", () => {
  const problems = (keywords: string[]) => validateJourneyConfig({ tag: "", enrolExisting: false, steps: [send("a")], start: { type: "message", keywords } });
  assert.deepEqual(problems(["price"]), []);
  assert.match(problems([]).join(), /Type the word/);
  assert.match(problems(["STOP"]).join(), /unsubscribe/);
});

console.log(`journey builder: ${passed} checks passed`);
