/**
 * Knowledge upload limits — resolving app_config values and applying them.
 *
 * Run: node --experimental-strip-types lib/knowledge/upload-limits.test.ts
 *
 * What is worth pinning is the FALLBACK behaviour. These values are edited by
 * hand in the admin console, so a mistyped one is a when, not an if — and the
 * two ways it can go wrong are both bad: a bad number that becomes 0 refuses
 * every upload, and one that becomes Infinity accepts anything. A malformed
 * value must always be the shipped default.
 */
import assert from "node:assert/strict";

import {
  checkFileMeta,
  checkImageMeta,
  DEFAULT_KNOWLEDGE_UPLOAD_LIMITS,
  describeTypes,
  formatLimitMb,
  resolveKnowledgeUploadLimits,
} from "./upload-limits.ts";

const MB = 1024 * 1024;
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check("no rows at all is exactly the shipped defaults", () => {
  assert.deepEqual(
    resolveKnowledgeUploadLimits({}),
    DEFAULT_KNOWLEDGE_UPLOAD_LIMITS,
  );
  assert.equal(DEFAULT_KNOWLEDGE_UPLOAD_LIMITS.maxFileBytes, 20 * MB);
  assert.equal(DEFAULT_KNOWLEDGE_UPLOAD_LIMITS.maxImageBytes, 20 * MB);
});

check("a valid size is used, and may be fractional", () => {
  const l = resolveKnowledgeUploadLimits({ maxFileMb: 50, maxImageMb: 2.5 });
  assert.equal(l.maxFileBytes, 50 * MB);
  assert.equal(l.maxImageBytes, 2.5 * MB);
});

check("a malformed size is the default, never 0 or Infinity", () => {
  for (const bad of ["20", 0, -5, Infinity, NaN, null, {}, [], true]) {
    const l = resolveKnowledgeUploadLimits({ maxFileMb: bad, maxImageMb: bad });
    assert.equal(l.maxFileBytes, 20 * MB, `maxFileMb=${String(bad)}`);
    assert.equal(l.maxImageBytes, 20 * MB, `maxImageMb=${String(bad)}`);
  }
});

check("each field falls back on its own", () => {
  const l = resolveKnowledgeUploadLimits({
    maxFileMb: 5,
    maxImageMb: "bad",
    allowedFileTypes: ["application/pdf"],
    allowedImageTypes: 7,
  });
  assert.equal(l.maxFileBytes, 5 * MB);
  assert.equal(l.maxImageBytes, 20 * MB);
  assert.deepEqual(l.allowedFileTypes, ["application/pdf"]);
  assert.deepEqual(
    l.allowedImageTypes,
    DEFAULT_KNOWLEDGE_UPLOAD_LIMITS.allowedImageTypes,
  );
});

check("type lists are trimmed, lower-cased and de-duplicated", () => {
  const l = resolveKnowledgeUploadLimits({
    allowedFileTypes: [" Application/PDF ", "application/pdf", "text/plain"],
  });
  assert.deepEqual(l.allowedFileTypes, ["application/pdf", "text/plain"]);
});

check("a comma/space separated string is accepted as a list", () => {
  const l = resolveKnowledgeUploadLimits({
    allowedImageTypes: "image/png, image/webp",
  });
  assert.deepEqual(l.allowedImageTypes, ["image/png", "image/webp"]);
});

check("an EMPTY or junk list is the default, not 'allow nothing'", () => {
  for (const bad of [[], "", "  ,; ", [1, 2], [null], {}]) {
    const l = resolveKnowledgeUploadLimits({ allowedFileTypes: bad });
    assert.deepEqual(
      l.allowedFileTypes,
      DEFAULT_KNOWLEDGE_UPLOAD_LIMITS.allowedFileTypes,
      JSON.stringify(bad),
    );
  }
});

check("files: empty, oversized and wrong-type are refused; a fit passes", () => {
  const l = resolveKnowledgeUploadLimits({
    maxFileMb: 1,
    allowedFileTypes: ["application/pdf"],
  });
  assert.equal(checkFileMeta({ size: 0, type: "application/pdf" }, l), "The selected file is empty.");
  assert.match(checkFileMeta({ size: 2 * MB, type: "application/pdf" }, l)!, /1 MB or smaller/);
  assert.match(checkFileMeta({ size: 100, type: "text/plain" }, l)!, /must be PDF\./);
  assert.equal(checkFileMeta({ size: 100, type: "application/pdf" }, l), null);
  assert.equal(checkFileMeta({ size: MB, type: "application/pdf" }, l), null, "exactly at the cap passes");
});

check("a file with no reported type is judged on size alone", () => {
  assert.equal(checkFileMeta({ size: 100, type: "" }, DEFAULT_KNOWLEDGE_UPLOAD_LIMITS), null);
  assert.equal(checkFileMeta({ size: 100, type: null }, DEFAULT_KNOWLEDGE_UPLOAD_LIMITS), null);
});

check("images use the image cap and image types, not the file ones", () => {
  const l = resolveKnowledgeUploadLimits({
    maxFileMb: 50,
    maxImageMb: 1,
    allowedImageTypes: ["image/png"],
  });
  assert.match(checkImageMeta({ size: 2 * MB, type: "image/png" }, l)!, /Images must be 1 MB or smaller/);
  assert.match(checkImageMeta({ size: 100, type: "image/gif" }, l)!, /Images must be PNG\./);
  assert.equal(checkImageMeta({ size: 100, type: "image/png" }, l), null);
});

check("the type message names every allowed type, and a custom one by its MIME", () => {
  const l = resolveKnowledgeUploadLimits({
    allowedFileTypes: ["application/pdf", "image/png", "application/x-custom"],
  });
  assert.equal(
    checkFileMeta({ size: 1, type: "text/plain" }, l),
    "Files must be PDF, PNG, or application/x-custom.",
  );
});

check("describeTypes de-duplicates aliases (jpeg + jpg)", () => {
  assert.deepEqual(describeTypes(["image/jpeg", "image/jpg", "image/png"]), ["JPEG", "PNG"]);
});

check("formatLimitMb prints whole and fractional sizes", () => {
  assert.equal(formatLimitMb(20 * MB), "20 MB");
  assert.equal(formatLimitMb(2.5 * MB), "2.5 MB");
});

console.log(`\n${passed} passed`);
