/**
 * What the AI sees for an External API operation: the function declaration the
 * chat worker sends to the model.
 *
 * This is a MIRROR of `buildToolset` / `toolNameFor` in
 * workers/rc-widget-websocket/utils/external-api-tools.ts (the dashboard cannot
 * import worker code). It exists so the operation form can show the person
 * writing an operation exactly what the model will read: a vague description or
 * an untyped input is visible before it turns into a tool that never gets
 * called. `external-api-tool-preview.test.ts` runs both side by side, so the two
 * cannot drift without that test failing.
 *
 * Dependency-free so it runs under
 * `node --experimental-strip-types lib/integrations/external-api-tool-preview.test.ts`.
 */

export type PreviewParam = {
  name: string;
  label: string | null;
  type: string;
  required: boolean;
  description: string | null;
  source: string;
  options: string[];
};

export type PreviewOperation = {
  /** Absent while the operation is being created; the worker adds it to the tool name. */
  id?: string;
  name: string;
  description: string;
  interactionType: "read" | "action";
  parameters: PreviewParam[];
};

export type PreviewSchema = {
  type: "OBJECT" | "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN";
  description?: string;
  enum?: string[];
  properties?: Record<string, PreviewSchema>;
};

export type PreviewDeclaration = {
  name: string;
  description: string;
  parameters: PreviewSchema;
};

const NAME_MAX = 60;

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "operation"
  );
}

/** The function name for an operation (the worker's rule, minus collision handling). */
export function previewToolName(operation: {
  id?: string;
  name: string;
}): string {
  const idPart =
    operation.id === undefined
      ? ""
      : `_${operation.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "op"}`;
  const base = `${slug(operation.name)}${idPart}`.slice(0, NAME_MAX);
  return /^[a-z_]/.test(base) ? base : `op_${base}`.slice(0, NAME_MAX);
}

function argKeyFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^(\d)/, "_$1") || "value";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return key;
}

function describeParam(param: PreviewParam): string {
  const parts: string[] = [];
  if (param.label && param.label !== param.name) parts.push(param.label);
  if (param.description) parts.push(param.description);
  if (param.type === "date") parts.push("Format YYYY-MM-DD.");
  if (param.type === "datetime") parts.push("Format YYYY-MM-DDTHH:MM.");
  if (param.type === "email") parts.push("An email address.");
  if (param.source.startsWith("contact_")) {
    parts.push("The customer's own contact detail.");
  }
  parts.push(
    param.required
      ? "Required, but leave it out if the customer has not said it."
      : "Optional.",
  );
  return parts.join(" ");
}

function schemaFor(param: PreviewParam): PreviewSchema {
  const description = describeParam(param);
  if (param.options.length > 0) {
    return { type: "STRING", description, enum: param.options };
  }
  switch (param.type) {
    case "number":
      return { type: "NUMBER", description };
    case "integer":
      return { type: "INTEGER", description };
    case "boolean":
      return { type: "BOOLEAN", description };
    default:
      return { type: "STRING", description };
  }
}

/** Inputs the model is asked to fill: the rest are fixed or automatic. */
export function isModelInput(param: { source: string }): boolean {
  return param.source !== "fixed" && param.source !== "conversation_id";
}

export function previewDeclaration(
  operation: PreviewOperation,
): PreviewDeclaration {
  const properties: Record<string, PreviewSchema> = {};
  const taken = new Set<string>();
  for (const param of operation.parameters.filter(isModelInput)) {
    if (!param.name.trim()) continue;
    const key = argKeyFor(param.name, taken);
    taken.add(key);
    properties[key] = schemaFor(param);
  }
  const kind =
    operation.interactionType === "action"
      ? "Carries something out in the business's system. Call it only when the customer wants it done, not when they merely ask about it."
      : "Looks up live information.";
  return {
    name: previewToolName(operation),
    description: `${operation.name}. ${operation.description.trim()} ${kind}`.trim(),
    parameters: { type: "OBJECT", properties },
  };
}
