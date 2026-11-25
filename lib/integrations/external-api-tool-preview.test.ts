/**
 * The form's "what the AI sees" preview must equal what the chat worker
 * declares. Run with
 * `node --experimental-strip-types lib/integrations/external-api-tool-preview.test.ts`.
 */

import assert from "node:assert/strict";

import { buildToolset } from "../../workers/rc-widget-websocket/utils/external-api-tools.ts";
import { previewDeclaration } from "./external-api-tool-preview.ts";

type Param = {
  name: string;
  label: string | null;
  location: "path" | "query" | "body";
  type: "string" | "number" | "integer" | "boolean" | "date" | "datetime" | "email";
  required: boolean;
  description: string | null;
  source: "customer" | "contact_name" | "contact_email" | "contact_phone" | "conversation_id" | "fixed";
  value: string | null;
  options: string[];
  pattern: string | null;
};

const param = (patch: Partial<Param> & { name: string }): Param => ({
  label: null,
  location: "query",
  type: "string",
  required: false,
  description: null,
  source: "customer",
  value: null,
  options: [],
  pattern: null,
  ...patch,
});

const base = {
  connectionId: "c1",
  method: "GET" as const,
  path: "/x",
  headers: [],
  bodyType: "none" as const,
  bodyTemplate: null,
  responseFields: [],
  responseInstructions: null,
  requiresConfirmation: true,
  sendIdempotencyKey: true,
  timeoutMs: 10_000,
};

const operations = [
  {
    ...base,
    id: "019f5fd8-71f2",
    name: "Check order status",
    description: "Returns the status of an order.",
    interactionType: "read" as const,
    parameters: [
      param({ name: "orderId", label: "Order number", location: "path", required: true, description: "Like #10234" }),
      param({ name: "fixed_key", source: "fixed", value: "k" }),
    ],
  },
  {
    ...base,
    id: "op2",
    name: "123 Book a table",
    description: "  Books a table. ",
    interactionType: "action" as const,
    parameters: [
      param({ name: "guest.email", type: "email", source: "contact_email", required: true }),
      param({ name: "guest_email", type: "integer" }),
      param({ name: "when", type: "datetime", required: true }),
      param({ name: "size", options: ["small", "large"] }),
      param({ name: "vip", type: "boolean" }),
      param({ name: "amount", type: "number" }),
      param({ name: "conversation", source: "conversation_id" }),
    ],
  },
];

const toolset = buildToolset(operations);
operations.forEach((operation, i) => {
  assert.deepEqual(
    previewDeclaration(operation),
    toolset.declarations[i],
    `preview differs from the worker for "${operation.name}"`,
  );
});

// Before the operation has an id the name has no suffix.
assert.equal(
  previewDeclaration({ ...operations[0], id: undefined }).name,
  "check_order_status",
);

console.log("external-api-tool-preview: ok");
