/**
 * Outbound webhook URL rules (SSRF guard). Run:
 *   node --experimental-strip-types lib/integrations/webhook-url.test.ts
 *
 * The same cases are mirrored against the queue consumer's copy
 * (workers/rc-webhook-consumer/src/url-safety.test.ts); the two must agree.
 */
import assert from "node:assert/strict";

import {
  webhookUrlErrorMessage,
  webhookUrlProblem,
} from "./external-api-validation.ts";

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

check("the message reads as a sentence for the person saving the URL", () => {
  assert.equal(webhookUrlErrorMessage("https://hooks.example.com/x"), null);
  assert.equal(
    webhookUrlErrorMessage("https://10.0.0.5/x"),
    "The webhook URL points at a private or reserved address.",
  );
  assert.equal(
    webhookUrlErrorMessage("http://example.com/x"),
    "The webhook URL must use https://.",
  );
});

console.log(`\n${passed} checks passed`);
