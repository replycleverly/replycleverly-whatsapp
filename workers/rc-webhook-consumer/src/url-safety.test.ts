/**
 * The consumer's copy of the outbound webhook URL rules (SSRF guard). Run:
 *   node --experimental-strip-types src/url-safety.test.ts
 *
 * Mirrors lib/integrations/webhook-url.test.ts in the dashboard — same cases,
 * because the two copies must agree: the dashboard checks the URL when it is
 * saved, this worker checks it again on every delivery.
 */
import assert from "node:assert/strict";

import { webhookUrlProblem } from "./url-safety.ts";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const ALLOWED = [
  "https://hooks.example.com/webhooks/replycleverly",
  "https://8.8.8.8/x",
  "https://example.com/path?routing_key=abc&x=1",
  "https://example.com/path#frag",
  "https://example.com:443/hook",
  "https://example.com:8443/hook",
];

const BLOCKED = [
  "http://example.com/hook",
  "https://localhost/hook",
  "https://printer.local/hook",
  "https://db.internal/hook",
  "https://intranet/hook",
  "https://127.0.0.1/hook",
  "https://10.0.0.5/hook",
  "https://172.16.0.1/hook",
  "https://192.168.1.1/hook",
  "https://169.254.169.254/latest/meta-data/",
  "https://100.64.0.1/hook",
  "https://0.0.0.0/hook",
  "https://2130706433/hook",
  "https://0x7f000001/hook",
  "https://[::1]/hook",
  "https://user:pass@example.com/hook",
  "https://example.com:22/hook",
  "not a url",
  "",
];

check("public https URLs are allowed, with or without a query string", () => {
  for (const url of ALLOWED) {
    assert.equal(webhookUrlProblem(url), null, url);
  }
});

check("private, internal, non-https and malformed URLs are refused", () => {
  for (const url of BLOCKED) {
    assert.notEqual(webhookUrlProblem(url), null, url);
  }
});

check("a query string does not hide a private host", () => {
  assert.notEqual(webhookUrlProblem("https://169.254.169.254/?a=b"), null);
  assert.notEqual(webhookUrlProblem("https://localhost/?a=b#c"), null);
});

console.log(`\n${passed} checks passed`);
