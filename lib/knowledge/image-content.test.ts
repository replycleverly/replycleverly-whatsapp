/**
 * Composing a knowledge image's searchable text.
 *
 * Run: node --experimental-strip-types lib/knowledge/image-content.test.ts
 *
 * What is worth pinning here is the ORDER and the fallbacks. The composed
 * string is what gets embedded and what Postgres generates content_tsv from,
 * so a regression here is silent: the image stays in the KB, keeps rendering
 * in the dashboard, and simply stops being findable — exactly the failure that
 * left a product-overview image unreachable while the bot answered from text.
 */
import assert from "node:assert/strict";

import {
  composeImageContent,
  MAX_DESCRIPTION_CHARS,
  readStoredExtraction,
  truncateAtBoundary,
  withEditedExtraction,
} from "./image-content.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("knowledge image content");

/* ── composeImageContent ─────────────────────────────────────────────────── */

check("the owner's words lead, the extraction follows", () => {
  const content = composeImageContent({
    title: "Products and Services",
    description: "Our full range",
    extracted: "Four Products. One AI Platform. Omnichannel Inbox…",
  });
  assert.equal(
    content,
    "Products and Services — Our full range\nFour Products. One AI Platform. Omnichannel Inbox…",
  );
  // The title must come first: it is the owner's own summary of why the image
  // is in the KB, and it should dominate the vector.
  assert.ok(content.startsWith("Products and Services"));
});

check("no extraction leaves exactly the pre-existing title-only content", () => {
  assert.equal(
    composeImageContent({ title: "Products and Services" }),
    "Products and Services",
  );
  assert.equal(
    composeImageContent({ title: "Products and Services", extracted: null }),
    "Products and Services",
  );
  assert.equal(
    composeImageContent({ title: "Products and Services", extracted: "   " }),
    "Products and Services",
  );
});

check("a price/link trailer sits between the owner's line and the extraction", () => {
  assert.equal(
    composeImageContent({
      title: "Chicken Burger",
      description: "Juicy grilled chicken",
      trailer: "Price: USD 25. Link: https://example.com",
      extracted: "A burger on a wooden board.",
    }),
    "Chicken Burger — Juicy grilled chicken\nPrice: USD 25. Link: https://example.com\nA burger on a wooden board.",
  );
});

check("an extraction alone still gets the title in front of it", () => {
  const content = composeImageContent({
    title: "S5.png",
    description: null,
    extracted: "Four Products. One AI Platform.",
  });
  assert.equal(content, "S5.png\nFour Products. One AI Platform.");
});

check("a blank title never yields empty content when there is an extraction", () => {
  assert.equal(
    composeImageContent({ title: "  ", extracted: "Visible text." }),
    "Visible text.",
  );
});

/* ── truncateAtBoundary ──────────────────────────────────────────────────── */

check("text within the cap is returned untouched", () => {
  const text = "Short description.";
  assert.equal(truncateAtBoundary(text, MAX_DESCRIPTION_CHARS), text);
  // The real infographic transcribes to ~1350 chars — comfortably inside.
  assert.ok(1350 < MAX_DESCRIPTION_CHARS);
});

check("an over-long text is cut at a sentence end, never mid-word", () => {
  const text = "First sentence here. Second sentence here. Third runs on and on";
  const out = truncateAtBoundary(text, 45);
  assert.ok(out.endsWith("."), `expected a sentence end, got: ${out}`);
  assert.ok(out.length <= 45);
  assert.ok(!text.slice(out.length).startsWith("ce"), "cut mid-word");
});

check("with no usable sentence end it falls back to a word boundary", () => {
  const out = truncateAtBoundary("alpha beta gamma delta epsilon", 20);
  assert.ok(out.length <= 20);
  assert.ok(!out.endsWith(" "));
  // Every retained token must be whole.
  for (const word of out.split(" ")) {
    assert.ok(
      "alpha beta gamma delta epsilon".split(" ").includes(word),
      `truncated word: ${word}`,
    );
  }
});

check("an early full stop does not truncate the text to almost nothing", () => {
  // Without the 60% floor this would cut at char 3.
  const text = "Hi. " + "word ".repeat(40);
  const out = truncateAtBoundary(text, 100);
  assert.ok(out.length > 60, `cut far too short: ${out.length}`);
});

/* ── readStoredExtraction ────────────────────────────────────────────────── */

check("a stored extraction is read back", () => {
  assert.equal(
    readStoredExtraction({ vision: { description: "  Four Products.  " } }),
    "Four Products.",
  );
});

check("anything that is not a well-formed extraction reads as none", () => {
  // summary_ai_metadata is untyped jsonb that predates this feature, so the
  // caller must be able to tell "no extraction" from "some other shape" and
  // fall back to running vision again.
  for (const value of [
    null,
    undefined,
    {},
    "a string",
    42,
    { vision: null },
    { vision: {} },
    { vision: { description: "" } },
    { vision: { description: "   " } },
    { vision: { description: 123 } },
    { other: { description: "not ours" } },
  ]) {
    assert.equal(readStoredExtraction(value), null, `leaked: ${JSON.stringify(value)}`);
  }
});

check("recomposing from a stored extraction reproduces the upload's content", () => {
  // The metadata-edit path must land on the same string the upload path wrote,
  // or a title edit would silently change what the row is findable by.
  const extracted = "Four Products. One AI Platform.";
  const fromUpload = composeImageContent({
    title: "Products and Services",
    description: "Overview",
    extracted,
  });
  const stored = readStoredExtraction({ vision: { description: extracted } });
  const fromEdit = composeImageContent({
    title: "Products and Services — Overview",
    extracted: stored,
  });
  assert.equal(fromEdit, fromUpload);
});

/* ── withEditedExtraction ────────────────────────────────────────────────── */

check("an owner edit replaces the description the recomposition reads back", () => {
  const stored = {
    vision: {
      model: "gemini-x",
      provider: "gemini",
      extracted_at: "2026-09-01T00:00:00.000Z",
      description: "Four Prodcts. One AI Platfrm.",
      input_tokens: 700,
      output_tokens: 120,
    },
  };
  const next = withEditedExtraction(stored, "Four Products. One AI Platform.", "user-1");
  // The correction must land on the very key readStoredExtraction reads, or a
  // later title edit would silently restore the model's wording.
  assert.equal(readStoredExtraction(next), "Four Products. One AI Platform.");
  const vision = (next as { vision: Record<string, unknown> }).vision;
  // The run that produced the original text stays for the audit …
  assert.equal(vision.model, "gemini-x");
  assert.equal(vision.provider, "gemini");
  assert.equal(vision.input_tokens, 700);
  assert.equal(vision.extracted_at, "2026-09-01T00:00:00.000Z");
  // … and the edit is attributed.
  assert.equal(vision.edited_by, "user-1");
  assert.ok(typeof vision.edited_at === "string" && vision.edited_at.length > 0);
});

check("text can be written by hand when no read ever produced any", () => {
  for (const stored of [null, undefined, {}, "junk", 42, { other: 1 }]) {
    const next = withEditedExtraction(stored, "Menu board: espresso 12, latte 15.", null);
    assert.equal(readStoredExtraction(next), "Menu board: espresso 12, latte 15.");
    const vision = (next as { vision: Record<string, unknown> }).vision;
    assert.equal(vision.provider, "manual");
    assert.equal(vision.edited_by, null);
  }
  // Unrelated keys on the metadata are not collateral damage.
  const next = withEditedExtraction({ other: { keep: true } }, "Text.", null);
  assert.deepEqual((next as { other: unknown }).other, { keep: true });
});

check("clearing the text leaves the row with its title-only content", () => {
  const next = withEditedExtraction({ vision: { description: "Old text." } }, "", "user-1");
  assert.equal(readStoredExtraction(next), null);
  assert.equal(
    composeImageContent({ title: "Products", extracted: readStoredExtraction(next) }),
    "Products",
  );
});

console.log(`\n${passed} image-content checks passed`);
