/**
 * Run with
 * `node --experimental-strip-types lib/integrations/external-api-import.test.ts`.
 */

import assert from "node:assert/strict";

import { parseCurl, parseOpenApi, shellWords } from "./external-api-import.ts";

const BASE = "https://api.example.com/v1";

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  assert.equal(r.ok, true, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
}
const err = (r: { ok: boolean }) => (r as unknown as { error: string }).error;

// ─── shellWords
assert.deepEqual(shellWords(`curl -X POST 'https://a.b/c d' \\\n -H "X: y \\"z\\""`), [
  "curl", "-X", "POST", "https://a.b/c d", "-H", 'X: y "z"',
]);

// ─── cURL: a lookup with an id in the path and a query value
{
  const { operation } = ok(
    parseCurl(`curl https://api.example.com/v1/orders/10234?expand=items -H 'Authorization: Bearer abc' -H 'Accept: application/json' -H 'X-Store: main'`, BASE),
  );
  assert.equal(operation.method, "GET");
  assert.equal(operation.path, "/orders/{id}");
  assert.equal(operation.name, "Get order");
  assert.equal(operation.interactionType, "read");
  assert.deepEqual(operation.parameters.map((p) => [p.name, p.location, p.required, p.type]), [
    ["id", "path", true, "integer"],
    ["expand", "query", false, "string"],
  ]);
  // The credential is dropped and reported; harmless headers are kept.
  assert.deepEqual(operation.headers, [{ name: "X-Store", value: "main" }]);
  assert.ok(operation.notes.some((n) => n.includes("Authorization")));
  assert.ok(!JSON.stringify(operation).includes("Bearer abc"));
}

// ─── cURL: a JSON POST becomes typed body inputs, nested names dotted
{
  const { operation } = ok(
    parseCurl(
      `curl -X POST ${BASE}/bookings -H "Content-Type: application/json" -d '{"date":"2026-11-02","guests":4,"vip":true,"contact":{"email":"a@b.co"},"tags":["x"]}'`,
      BASE,
    ),
  );
  assert.equal(operation.bodyType, "json");
  assert.equal(operation.interactionType, "action");
  assert.equal(operation.name, "Create booking");
  assert.deepEqual(operation.parameters.map((p) => [p.name, p.type]), [
    ["date", "date"], ["guests", "integer"], ["vip", "boolean"], ["contact.email", "email"],
  ]);
  assert.ok(operation.notes.some((n) => n.includes('"tags"')));
  assert.equal(operation.bodyTemplate, null);
}

// ─── cURL: -d without -X is a POST; a form body stays a form
{
  const { operation } = ok(parseCurl(`curl ${BASE}/leads -d 'name=Sam&plan=pro'`, BASE));
  assert.equal(operation.method, "POST");
  assert.equal(operation.bodyType, "form");
  assert.deepEqual(operation.parameters.map((p) => p.name), ["name", "plan"]);
}

// ─── cURL: refusals say why
assert.match(err(parseCurl(`curl https://other.com/x`, BASE)), /api\.example\.com/);
assert.match(err(parseCurl(`curl https://api.example.com/other/x`, BASE)), /base path/);
assert.match(err(parseCurl(`curl -F file=@a.png ${BASE}/up`, BASE)), /multipart/);
assert.match(err(parseCurl(`curl -X POST ${BASE}/x -H 'Content-Type: application/json' -d '{bad'`, BASE)), /valid JSON/);
assert.match(err(parseCurl(``, BASE)), /Paste/);

// ─── OpenAPI
const spec = {
  openapi: "3.0.3",
  info: { title: "Shop API" },
  servers: [{ url: "https://api.example.com/v1" }],
  paths: {
    "/orders/{orderId}": {
      parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" }, description: "The order reference" }],
      get: {
        summary: "Get an order",
        description: "Returns an order and its delivery status.",
        parameters: [
          { name: "expand", in: "query", schema: { type: "string", enum: ["items", "events"] } },
          { name: "X-Trace", in: "header", schema: { type: "string" } },
        ],
      },
      delete: { summary: "Cancel an order", deprecated: true },
    },
    "/bookings": {
      post: {
        operationId: "createBooking",
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Booking" },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Booking: {
        type: "object",
        required: ["date"],
        properties: {
          date: { type: "string", format: "date", description: "Day of the booking" },
          size: { type: "integer" },
          contact: { type: "object", required: ["email"], properties: { email: { type: "string", format: "email" } } },
          items: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};
{
  const r = ok(parseOpenApi(JSON.stringify(spec), BASE));
  assert.equal(r.title, "Shop API");
  assert.equal(r.operations.length, 2);
  assert.ok(r.skipped.some((s) => s.includes("deprecated")));

  const [get, post] = r.operations;
  assert.equal(get.path, "/orders/{orderId}"); // server path already in the base URL: no double /v1
  assert.equal(get.name, "Get an order");
  assert.equal(get.interactionType, "read");
  assert.deepEqual(get.parameters.map((p) => [p.name, p.location, p.required, p.options.join("|")]), [
    ["orderId", "path", true, ""],
    ["expand", "query", false, "items|events"],
  ]);
  assert.equal(get.parameters[0].description, "The order reference");

  assert.equal(post.name, "Create booking");
  assert.equal(post.bodyType, "json");
  assert.deepEqual(post.parameters.map((p) => [p.name, p.type, p.required]), [
    ["date", "date", true], ["size", "integer", false], ["contact.email", "email", false],
  ]);
  assert.ok(post.notes.some((n) => n.includes('"items"')));
  assert.ok(post.description.length >= 15); // generated when the document has none
}
// A server path the connection base lacks is added.
{
  const r = ok(parseOpenApi(JSON.stringify(spec), "https://api.example.com"));
  assert.equal(r.operations[0].path, "/v1/orders/{orderId}");
}
// Refusals
assert.match(err(parseOpenApi("openapi: 3.0.0", BASE)), /JSON/);
assert.match(err(parseOpenApi(JSON.stringify({ swagger: "2.0", paths: {} }), BASE)), /Swagger 2/);
assert.match(err(parseOpenApi(JSON.stringify({ openapi: "3.0.0", paths: {} }), BASE)), /No usable/);

console.log("external-api-import: ok");
