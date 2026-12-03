/**
 * WhatsApp settings: profile rules and logo checks.
 *
 * Run: node --experimental-strip-types lib/whatsapp-campaigns/profile-config.test.ts
 */
import assert from "node:assert/strict";

import { checkLogoFile, checkLogoSize, checkProfileInput, imageSize, normalizeWebsite, PROFILE_CATEGORIES, PROFILE_LIMITS } from "./profile-config.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const good = { about: "Open daily", description: "", address: "", email: "", websites: [], vertical: "RETAIL" };

check("a good profile passes and is trimmed", () => {
  const r = checkProfileInput({ ...good, about: "  Open daily  ", email: " hi@shop.com " });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual([r.value.about, r.value.email], ["Open daily", "hi@shop.com"]);
});

check("About is required and limited to 139 characters", () => {
  assert.ok(!checkProfileInput({ ...good, about: "  " }).ok);
  assert.ok(checkProfileInput({ ...good, about: "a".repeat(PROFILE_LIMITS.about) }).ok);
  const r = checkProfileInput({ ...good, about: "a".repeat(PROFILE_LIMITS.about + 1) });
  assert.ok(!r.ok && /139/.test(r.errors[0]));
});

check("description, address and email limits are enforced", () => {
  assert.ok(!checkProfileInput({ ...good, description: "d".repeat(513) }).ok);
  assert.ok(!checkProfileInput({ ...good, address: "d".repeat(257) }).ok);
  assert.ok(!checkProfileInput({ ...good, email: "not-an-email" }).ok);
  assert.ok(checkProfileInput({ ...good, email: "" }).ok, "email is optional");
});

check("websites get https:// added, blanks are dropped, at most two, bad ones refused", () => {
  assert.equal(normalizeWebsite("shop.com"), "https://shop.com");
  assert.equal(normalizeWebsite("http://shop.com"), "http://shop.com");
  assert.equal(normalizeWebsite("  "), "");
  const r = checkProfileInput({ ...good, websites: ["shop.com", "", "x.org"] });
  assert.ok(r.ok && r.value.websites.join() === "https://shop.com,https://x.org");
  assert.ok(!checkProfileInput({ ...good, websites: ["a.com", "b.com", "c.com"] }).ok);
  assert.ok(!checkProfileInput({ ...good, websites: ["javascript:alert(1)"] }).ok);
  assert.ok(!checkProfileInput({ ...good, websites: ["https://nodot"] }).ok);
});

check("the category must be one of Meta's values", () => {
  assert.ok(PROFILE_CATEGORIES.some((c) => c.value === "PROF_SERVICES"));
  assert.ok(!checkProfileInput({ ...good, vertical: "HACKING" }).ok);
});

check("logo: JPEG or PNG, up to 5 MB, not empty", () => {
  assert.equal(checkLogoFile({ type: "image/png", size: 1000 }), null);
  assert.ok(checkLogoFile({ type: "image/gif", size: 1000 }));
  assert.ok(checkLogoFile({ type: "image/png", size: 6 * 1024 * 1024 }));
  assert.ok(checkLogoFile({ type: "image/png", size: 0 }));
});

check("logo pixel size is read from PNG and JPEG headers and must be at least 192 square", () => {
  const png = (w: number, h: number) => {
    const b = new Uint8Array(33);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return b;
  };
  assert.deepEqual(imageSize(png(300, 300)), { width: 300, height: 300 });
  assert.equal(checkLogoSize(png(300, 300)), null);
  assert.ok(checkLogoSize(png(100, 300)));
  // JPEG: SOI, then a SOF0 segment (marker, length, precision, height, width)
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x01, 0x90, 0x01, 0x2c, 3, 1, 0x22, 0, 2, 0x11, 1]);
  assert.deepEqual(imageSize(jpg), { width: 300, height: 400 });
  assert.equal(imageSize(new Uint8Array([1, 2, 3])), null);
  assert.ok(checkLogoSize(new Uint8Array([1, 2, 3])));
});

console.log(`\n${passed} profile checks passed`);
