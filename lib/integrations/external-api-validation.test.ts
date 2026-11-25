/**
 * Save-time validation of External API connections and operations.
 *
 * Run: node --experimental-strip-types lib/integrations/external-api-validation.test.ts
 *
 * The worker re-validates on every call; these checks are what turn a broken
 * configuration into a message the person saving it can act on.
 */
import assert from "node:assert/strict";

import {
  headerProblem,
  urlSafetyProblem,
  validateBaseUrl,
  validateHeaders,
  validateOperation,
  type OperationInput,
  type ParameterInput,
} from "./external-api-validation.ts";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const param = (
  over: Partial<ParameterInput> & { name: string },
): ParameterInput => ({
  label: null,
  location: "query",
  type: "string",
  required: false,
  description: null,
  source: "customer",
  value: null,
  options: [],
  pattern: null,
  ...over,
});

const base = (over: Partial<OperationInput> = {}): OperationInput => ({
  name: "Order status",
  description: "Look up an order's status and tracking by its order number.",
  method: "GET",
  path: "/orders/{orderId}",
  interactionType: "read",
  parameters: [param({ name: "orderId", location: "path" })],
  headers: [],
  bodyType: "none",
  bodyTemplate: null,
  responseFields: [],
  responseInstructions: null,
  requiresConfirmation: true,
  sendIdempotencyKey: true,
  timeoutMs: 10_000,
  ...over,
});

const error = (input: OperationInput): string => {
  const result = validateOperation(input, { authHeaderName: "X-Api-Key" });
  assert.equal(result.ok, false);
  return (result as { error: string }).error;
};

check(
  "a simple GET with a path input is valid; path inputs become required; reads never confirm",
  () => {
    const result = validateOperation(base());
    assert.ok(result.ok);
    assert.equal(result.operation.parameters[0].required, true);
    assert.equal(result.operation.requiresConfirmation, false);
  },
);

check("path placeholders and path inputs must match", () => {
  assert.match(error(base({ parameters: [] })), /add an input named "orderId"/);
  assert.match(
    error(base({ parameters: [param({ name: "orderId" })] })),
    /set it to go in the path/,
  );
  assert.match(
    error(
      base({
        path: "/orders",
        parameters: [param({ name: "orderId", location: "path" })],
      }),
    ),
    /add \{orderId\} to the path/,
  );
});

check("unsafe or malformed paths are refused", () => {
  for (const path of [
    "orders",
    "/a/../b",
    "/a?x=1",
    "//evil.com",
    "/a/{b",
    "/a b",
  ]) {
    assert.equal(
      validateOperation(base({ path, parameters: [] })).ok,
      false,
      path,
    );
  }
});

check("GET cannot have a body; body inputs need a body type", () => {
  assert.match(error(base({ bodyType: "json" })), /can't have a body/);
  assert.match(
    error(
      base({
        method: "POST",
        path: "/x",
        parameters: [param({ name: "a", location: "body" })],
      }),
    ),
    /choose a JSON or form body/,
  );
});

check(
  "POST body template: valid JSON, placeholders must be body inputs",
  () => {
    const ok = validateOperation(
      base({
        name: "Create reservation",
        method: "POST",
        path: "/reservations",
        interactionType: "action",
        bodyType: "json",
        bodyTemplate: '{"guests":"{{guests}}","name":"{{guest_name}}"}',
        parameters: [
          param({
            name: "guests",
            location: "body",
            type: "integer",
            required: true,
          }),
          param({
            name: "guest_name",
            location: "body",
            source: "contact_name",
            required: true,
          }),
        ],
      }),
    );
    assert.ok(ok.ok);
    assert.equal(
      ok.operation.requiresConfirmation,
      true,
      "actions confirm by default",
    );
    assert.match(
      error(
        base({
          method: "POST",
          path: "/r",
          bodyType: "json",
          bodyTemplate: '{"g": {{guests}} }',
          parameters: [],
        }),
      ),
      /not valid JSON/,
    );
    assert.match(
      error(
        base({
          method: "POST",
          path: "/r",
          bodyType: "json",
          bodyTemplate: '{"g":"{{guests}}"}',
          parameters: [],
        }),
      ),
      /add an input named "guests"/,
    );
  },
);

check(
  "fixed inputs need a value of the right type; options and patterns are checked",
  () => {
    assert.match(
      error(
        base({
          path: "/x",
          parameters: [param({ name: "store", source: "fixed" })],
        }),
      ),
      /enter its value/,
    );
    assert.match(
      error(
        base({
          path: "/x",
          parameters: [
            param({
              name: "n",
              type: "integer",
              source: "fixed",
              value: "abc",
            }),
          ],
        }),
      ),
      /whole number/,
    );
    assert.match(
      error(
        base({ path: "/x", parameters: [param({ name: "p", pattern: "(" })] }),
      ),
      /not a valid regular expression/,
    );
    assert.match(
      error(base({ path: "/x", parameters: [param({ name: "bad name" })] })),
      /invalid name/,
    );
    assert.match(
      error(
        base({
          path: "/x",
          parameters: [param({ name: "a" }), param({ name: "a" })],
        }),
      ),
      /listed twice/,
    );
  },
);

check("headers: auth, reserved and injected headers are refused", () => {
  assert.notEqual(headerProblem("Authorization", "x"), null);
  assert.notEqual(headerProblem("X-Api-Key", "x", "x-api-key"), null);
  assert.notEqual(headerProblem("X-A", "v\r\nX-B: 1"), null);
  assert.equal(headerProblem("X-Store", "eu"), null);
  const result = validateHeaders(
    [
      { name: "X-Store", value: "eu" },
      { name: "", value: "" },
    ],
    null,
  );
  assert.deepEqual(result, {
    ok: true,
    headers: [{ name: "X-Store", value: "eu" }],
  });
  assert.match(
    error(base({ headers: [{ name: "Cookie", value: "a" }] })),
    /set automatically/,
  );
});

check("base URLs: https, public hosts only", () => {
  assert.deepEqual(validateBaseUrl("https://api.example.com/v1/"), {
    ok: true,
    url: "https://api.example.com/v1",
  });
  for (const bad of [
    "http://api.example.com",
    "https://localhost:3000",
    "https://127.0.0.1",
    "https://169.254.169.254",
    "https://10.0.0.5",
    "https://[::1]",
    "https://db.internal",
    "https://me:pw@api.example.com",
    "https://api.example.com/?key=1",
    "not a url",
  ]) {
    assert.equal(validateBaseUrl(bad).ok, false, bad);
  }
  assert.equal(urlSafetyProblem("https://8.8.8.8"), null);
});

check("response fields and timeout bounds", () => {
  assert.match(
    error(base({ responseFields: ["order status"] })),
    /not a valid path/,
  );
  assert.match(error(base({ timeoutMs: 60_000 })), /between 1 and 20 seconds/);
  const ok = validateOperation(
    base({ responseFields: ["status", "status", "items[].name"] }),
  );
  assert.ok(ok.ok);
  assert.deepEqual(ok.operation.responseFields, ["status", "items[].name"]);
});

check("the description must actually describe when to use it", () => {
  assert.match(
    error(base({ description: "orders" })),
    /when the AI should use it/,
  );
});

console.log(`\n${passed} external-api-validation checks passed`);
