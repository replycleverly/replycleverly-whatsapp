"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ChevronDown, Plus, Trash2, Wand2 } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  ConnectionView,
  OperationView,
} from "@/lib/integrations/api-config";
import {
  createOperationAction,
  updateOperationAction,
} from "@/lib/integrations/external-api-actions";
import { parseCurl, type ImportedOperation } from "@/lib/integrations/external-api-import";
import {
  isModelInput,
  previewDeclaration,
  type PreviewDeclaration,
} from "@/lib/integrations/external-api-tool-preview";
import {
  pathPlaceholders,
  templatePlaceholders,
  validateOperation,
  type HeaderInput,
  type HttpMethod,
  type OperationInput,
  type ParameterInput,
} from "@/lib/integrations/external-api-validation";

/* ───────────────────────── Shared bits ───────────────────────── */

export const SOURCE_LABELS: Record<ParameterInput["source"], string> = {
  customer: "Asked from the customer",
  contact_name: "Customer's name (asked if not on file)",
  contact_email: "Customer's email (asked if not on file)",
  contact_phone: "Customer's phone (asked if not on file)",
  conversation_id: "Conversation ID (automatic)",
  fixed: "Fixed value (set here, never by the AI)",
};

const TYPE_LABELS: Record<ParameterInput["type"], string> = {
  string: "Text",
  number: "Number",
  integer: "Whole number",
  boolean: "Yes / no",
  date: "Date (YYYY-MM-DD)",
  datetime: "Date & time",
  email: "Email",
};

const LOCATION_LABELS: Record<ParameterInput["location"], string> = {
  path: "Path",
  query: "Query string",
  body: "Request body",
};

/** Editable `name: value` rows for static, non-secret headers. */
export function HeaderRowsEditor({
  headers,
  onChange,
  disabled,
}: {
  headers: HeaderInput[];
  onChange: (next: HeaderInput[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      {headers.map((h, i) => (
        <div key={i} className="flex gap-2">
          <Input
            aria-label="Header name"
            value={h.name}
            onChange={(e) =>
              onChange(
                headers.map((x, j) =>
                  j === i ? { ...x, name: e.target.value } : x,
                ),
              )
            }
            placeholder="X-Store-Id"
            disabled={disabled}
            className="w-2/5"
          />
          <Input
            aria-label="Header value"
            value={h.value}
            onChange={(e) =>
              onChange(
                headers.map((x, j) =>
                  j === i ? { ...x, value: e.target.value } : x,
                ),
              )
            }
            placeholder="value"
            disabled={disabled}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove header"
            onClick={() => onChange(headers.filter((_, j) => j !== i))}
            disabled={disabled}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...headers, { name: "", value: "" }])}
        disabled={disabled}
      >
        <Plus /> Add header
      </Button>
      <p className="text-xs text-muted-foreground">
        Plain configuration, visible to anyone who can open this page — never
        put a password or API key here. Authentication is set on the connection
        and is always sent on top of these.
      </p>
    </div>
  );
}

/* ───────────────────────── Form state ───────────────────────── */

type ParamDraft = Omit<
  ParameterInput,
  "options" | "label" | "description" | "value" | "pattern"
> & {
  label: string;
  description: string;
  value: string;
  pattern: string;
  /** Comma-separated in the form. */
  options: string;
};

type Draft = {
  name: string;
  description: string;
  method: HttpMethod;
  path: string;
  interactionType: "read" | "action";
  parameters: ParamDraft[];
  headers: HeaderInput[];
  bodyType: OperationInput["bodyType"];
  bodyTemplate: string;
  /** One per line in the form. */
  responseFields: string;
  responseInstructions: string;
  requiresConfirmation: boolean;
  sendIdempotencyKey: boolean;
  timeoutSeconds: string;
};

const emptyParam = (
  name = "",
  location: ParameterInput["location"] = "query",
): ParamDraft => ({
  name,
  label: "",
  location,
  type: "string",
  required: location === "path",
  description: "",
  source: "customer",
  value: "",
  options: "",
  pattern: "",
});

function toDraft(op: OperationView | null): Draft {
  if (!op) {
    return {
      name: "",
      description: "",
      method: "GET",
      path: "/",
      interactionType: "read",
      parameters: [],
      headers: [],
      bodyType: "none",
      bodyTemplate: "",
      responseFields: "",
      responseInstructions: "",
      requiresConfirmation: true,
      sendIdempotencyKey: true,
      timeoutSeconds: "10",
    };
  }
  return {
    name: op.name,
    description: op.description,
    method: op.method,
    path: op.path,
    interactionType: op.interactionType,
    parameters: op.parameters.map((p) => ({
      ...p,
      label: p.label ?? "",
      description: p.description ?? "",
      value: p.value ?? "",
      pattern: p.pattern ?? "",
      options: p.options.join(", "),
    })),
    headers: op.headers,
    bodyType: op.bodyType,
    bodyTemplate: op.bodyTemplate ?? "",
    responseFields: op.responseFields.join("\n"),
    responseInstructions: op.responseInstructions ?? "",
    requiresConfirmation:
      op.interactionType === "action" ? op.requiresConfirmation : true,
    sendIdempotencyKey: op.sendIdempotencyKey,
    timeoutSeconds: String(Math.round(op.timeoutMs / 1000)),
  };
}

function draftFromImport(op: ImportedOperation): Draft {
  return {
    name: op.name,
    description: op.description,
    method: op.method,
    path: op.path,
    interactionType: op.interactionType,
    parameters: op.parameters.map((p) => ({
      ...p,
      label: p.label ?? "",
      description: p.description ?? "",
      value: p.value ?? "",
      pattern: p.pattern ?? "",
      options: p.options.join(", "),
    })),
    headers: op.headers,
    bodyType: op.bodyType,
    bodyTemplate: op.bodyTemplate ?? "",
    responseFields: "",
    responseInstructions: "",
    requiresConfirmation: op.requiresConfirmation,
    sendIdempotencyKey: op.sendIdempotencyKey,
    timeoutSeconds: String(Math.round(op.timeoutMs / 1000)),
  };
}

function toInput(d: Draft): OperationInput {
  return {
    name: d.name,
    description: d.description,
    method: d.method,
    path: d.path,
    interactionType: d.interactionType,
    parameters: d.parameters.map((p) => ({
      name: p.name.trim(),
      label: p.label.trim() || null,
      location: p.location,
      type: p.type,
      required: p.required,
      description: p.description.trim() || null,
      source: p.source,
      value: p.value.trim() || null,
      options: p.options
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
      pattern: p.pattern.trim() || null,
    })),
    headers: d.headers,
    bodyType: d.method === "GET" ? "none" : d.bodyType,
    bodyTemplate: d.bodyTemplate.trim() || null,
    responseFields: d.responseFields
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean),
    responseInstructions: d.responseInstructions.trim() || null,
    requiresConfirmation: d.requiresConfirmation,
    sendIdempotencyKey: d.sendIdempotencyKey,
    timeoutMs: Math.round(Number(d.timeoutSeconds) * 1000),
  };
}

/** A starting JSON template with one "{{input}}" per body input. */
function generateTemplate(params: ParamDraft[]): string {
  const body: Record<string, unknown> = {};
  for (const p of params) {
    if (p.location !== "body" || !p.name.trim()) continue;
    const parts = p.name.trim().split(".");
    let node = body;
    for (const part of parts.slice(0, -1)) {
      if (!node[part] || typeof node[part] !== "object") node[part] = {};
      node = node[part] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = `{{${p.name.trim()}}}`;
  }
  return JSON.stringify(body, null, 2);
}

/**
 * Add an input for every `{name}` in the path and every `{{name}}` in the body
 * template that has none. The names are already written down, so the person
 * shouldn't have to type them a second time.
 */
function withMissingInputs(d: Draft): { draft: Draft; added: string[] } {
  const have = new Set(d.parameters.map((p) => p.name.trim()));
  const added: ParamDraft[] = [];
  const want: [string, ParamDraft["location"]][] = pathPlaceholders(d.path).map(
    (name) => [name, "path"],
  );
  if (d.method !== "GET" && d.bodyType !== "none") {
    for (const name of templatePlaceholders(d.bodyTemplate)) {
      want.push([name, "body"]);
    }
  }
  for (const [name, location] of want) {
    if (have.has(name)) continue;
    have.add(name);
    added.push(emptyParam(name, location));
  }
  return added.length
    ? { draft: { ...d, parameters: [...d.parameters, ...added] }, added: added.map((p) => p.name) }
    : { draft: d, added: [] };
}

/** The function declaration the model is given, as a person can read it. */
function ToolPreview({ declaration }: { declaration: PreviewDeclaration }) {
  const properties = Object.entries(declaration.parameters.properties ?? {});
  return (
    <Collapsible className="rounded-lg border border-border bg-muted/30">
      <CollapsibleTrigger className="flex w-full items-center gap-1 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronDown className="h-3 w-3" /> What the AI sees
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 border-t border-border px-3 py-3 text-xs">
        <p>
          <code className="font-semibold">{declaration.name}</code>
        </p>
        <p className="text-muted-foreground">{declaration.description}</p>
        {properties.length === 0 ? (
          <p className="text-muted-foreground">Takes no inputs.</p>
        ) : (
          <ul className="space-y-1.5">
            {properties.map(([key, schema]) => (
              <li key={key}>
                <code className="font-semibold">{key}</code>{" "}
                <span className="text-muted-foreground">
                  {schema.enum
                    ? `one of: ${schema.enum.join(", ")}`
                    : schema.type.toLowerCase()}
                  {schema.description ? ` — ${schema.description}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        {declaration.description.length < 80 && (
          <p className="text-amber-700 dark:text-amber-400">
            The description is short. Say when the AI should use this tool and
            what it needs, or it may pick it at the wrong time.
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ───────────────────────── Dialog ───────────────────────── */

export function ExternalApiOperationDialog({
  open,
  onOpenChange,
  connection,
  operation,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connection: ConnectionView;
  /** null = create a new operation. */
  operation: OperationView | null;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(operation));
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [curlText, setCurlText] = useState("");
  const [tab, setTab] = useState("tool");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (open) {
      setDraft(toDraft(operation));
      setError(null);
      setNotices([]);
      setCurlText("");
      setTab("tool");
    }
  }, [open, operation]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setParam = (i: number, patch: Partial<ParamDraft>) =>
    setDraft((d) => ({
      ...d,
      parameters: d.parameters.map((p, j) => {
        if (j !== i) return p;
        const next = { ...p, ...patch };
        if (next.location === "path") next.required = true;
        return next;
      }),
    }));

  const declaration = useMemo(
    () =>
      previewDeclaration({
        id: operation?.id,
        name: draft.name,
        description: draft.description,
        interactionType: draft.interactionType,
        parameters: draft.parameters.map((p) => ({
          name: p.name.trim(),
          label: p.label.trim() || null,
          type: p.type,
          required: p.required,
          description: p.description.trim() || null,
          source: p.source,
          options: p.options
            .split(",")
            .map((o) => o.trim())
            .filter(Boolean),
        })),
      }),
    [draft, operation?.id],
  );
  const modelInputCount = draft.parameters.filter(isModelInput).length;

  function addMissingInputs() {
    const next = withMissingInputs(draft);
    if (next.added.length === 0) return;
    setDraft(next.draft);
    setNotices([
      `Added ${next.added.length === 1 ? "input" : "inputs"} ${next.added.map((n) => `"${n}"`).join(", ")} from the request. Check ${next.added.length === 1 ? "its" : "their"} type and description on the Tool tab.`,
    ]);
  }

  function fillFromCurl() {
    const result = parseCurl(curlText, connection.baseUrl);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setDraft(draftFromImport(result.operation));
    setNotices(result.operation.notes);
    setCurlText("");
  }
  const hasBody = draft.method !== "GET";
  const isAction = draft.interactionType === "action";
  const base = connection.baseUrl.replace(/\/+$/, "");

  function save() {
    const filled = withMissingInputs(draft);
    if (filled.added.length > 0) setDraft(filled.draft);
    const input = toInput(filled.draft);
    const checked = validateOperation(input, {
      authHeaderName: connection.authHeader,
    });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = operation
        ? await updateOperationAction(operation.id, input)
        : await createOperationAction(connection.id, input);
      if (res.ok) {
        onSaved(operation ? "Operation saved." : "Operation added.");
        onOpenChange(false);
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {operation ? "Edit operation" : "Add operation"}
          </DialogTitle>
          <DialogDescription>
            One endpoint of{" "}
            <span className="font-medium text-foreground">
              {connection.name}
            </span>{" "}
            the AI may call during a conversation. The AI only chooses this
            operation and fills in the customer&apos;s details — the URL,
            headers, credentials and body shape always come from what you set
            here.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {notices.length > 0 && (
          <Alert>
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-4">
                {notices.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex w-full flex-wrap">
            <TabsTrigger value="tool">
              Tool
              {modelInputCount ? ` (${modelInputCount})` : ""}
            </TabsTrigger>
            <TabsTrigger value="request">Request</TabsTrigger>
            <TabsTrigger value="response">Response &amp; safety</TabsTrigger>
          </TabsList>

          {/* ── Tool: everything the AI reads ── */}
          <TabsContent value="tool" className="space-y-4 pt-2">
            <p className="text-xs text-muted-foreground">
              This tab is what the AI reads: what the tool is for and what it
              needs from the customer. How the request is sent is on the next
              tab, and is never shown to the AI.
            </p>
            {!operation && (
              <Collapsible className="rounded-lg border border-dashed border-border">
                <CollapsibleTrigger className="flex w-full items-center gap-1 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ChevronDown className="h-3 w-3" /> Start from a cURL command
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2 border-t border-border px-3 py-3">
                  <Textarea
                    aria-label="cURL command"
                    rows={4}
                    value={curlText}
                    onChange={(e) => setCurlText(e.target.value)}
                    placeholder={`curl -X POST ${connection.baseUrl.replace(/\/+$/, "")}/records -H "Content-Type: application/json" -d '{"name":"Sam"}'`}
                    className="font-mono text-xs"
                  />
                  <p className="text-xs text-muted-foreground">
                    Paste an example request from the API&apos;s documentation.
                    The endpoint, inputs and their types are filled in for you;
                    credentials are never copied. Replaces what&apos;s in the
                    form.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!curlText.trim()}
                    onClick={fillFromCurl}
                  >
                    <Wand2 /> Fill the form
                  </Button>
                </CollapsibleContent>
              </Collapsible>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="op-name">Name</Label>
                <Input
                  id="op-name"
                  value={draft.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="e.g. Look up a record"
                />
              </div>
              <div className="space-y-1.5">
                <Label>What does it do?</Label>
                <Select
                  value={draft.interactionType}
                  onValueChange={(v) =>
                    set("interactionType", v as Draft["interactionType"])
                  }
                >
                  <SelectTrigger
                    aria-label="Interaction type"
                    className="w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read">
                      Looks up information (read)
                    </SelectItem>
                    <SelectItem value="action">
                      Performs an action (creates, changes or cancels something)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="op-desc">When should the AI use it?</Label>
              <Textarea
                id="op-desc"
                rows={4}
                value={draft.description}
                onChange={(e) => set("description", e.target.value)}
                placeholder={
                  isAction
                    ? "Creates a new record in your system. Use only after the customer has confirmed the details to submit. Returns a reference the customer can quote later."
                    : "Returns the current status and details of a record. Use when the customer asks about something they already have with you. Needs the reference they were given, such as a code or number."
                }
              />
              <p className="text-xs text-muted-foreground">
                The AI reads this to decide when to call it. Say what it does,
                when to use it, what it needs, what it returns, and any rules
                (e.g. &quot;only after checking availability&quot;).
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <Label>Inputs</Label>
                <p className="text-xs text-muted-foreground">
                  A value the tool needs, such as a reference number. The AI asks
                  the customer for any it doesn&apos;t already know from the
                  conversation, and the type is checked before anything is
                  sent.
                </p>
              </div>
              {draft.parameters.length === 0 && (
                <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                  No inputs yet. Values you put in braces in the endpoint, like{" "}
                  <code>{"{id}"}</code>, are added here automatically.
                </p>
              )}
              {draft.parameters.map((p, i) => (
                <div
                  key={i}
                  className="space-y-3 rounded-lg border border-border p-3"
                >
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <Input
                      aria-label="Input name"
                      value={p.name}
                      onChange={(e) => setParam(i, { name: e.target.value })}
                      placeholder="name, e.g. reference"
                      className="font-mono"
                    />
                    <Input
                      aria-label="Label shown to the customer"
                      value={p.label}
                      onChange={(e) => setParam(i, { label: e.target.value })}
                      placeholder="Label, e.g. Reference number"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove input"
                      onClick={() =>
                        set(
                          "parameters",
                          draft.parameters.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto] sm:items-center">
                    <Select
                      value={p.type}
                      onValueChange={(v) =>
                        setParam(i, { type: v as ParamDraft["type"] })
                      }
                    >
                      <SelectTrigger aria-label="Type" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(TYPE_LABELS).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={p.source}
                      onValueChange={(v) =>
                        setParam(i, { source: v as ParamDraft["source"] })
                      }
                    >
                      <SelectTrigger
                        aria-label="Value comes from"
                        className="w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={p.required}
                        disabled={p.location === "path" || p.source === "fixed"}
                        onCheckedChange={(v) => setParam(i, { required: v })}
                        size="sm"
                      />
                      Must have before calling
                    </label>
                  </div>
                  {p.source === "fixed" ? (
                    <>
                      <Input
                        aria-label="Fixed value"
                        value={p.value}
                        onChange={(e) => setParam(i, { value: e.target.value })}
                        placeholder="Value sent every time (not a secret)"
                      />
                      <p className="text-xs text-muted-foreground">
                        Set here and sent as is. The AI never sees this input.
                      </p>
                    </>
                  ) : p.source !== "conversation_id" ? (
                    <Input
                      aria-label="What the AI should know about this input"
                      value={p.description}
                      onChange={(e) =>
                        setParam(i, { description: e.target.value })
                      }
                      placeholder="Help for the AI, e.g. 'The reference from the confirmation message, like #10234'"
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Filled in automatically. The AI never sees this input.
                    </p>
                  )}
                  {p.location === "path" && (
                    <p className="text-xs text-muted-foreground">
                      Part of the endpoint, so it is always needed.
                    </p>
                  )}
                  {p.source !== "fixed" && p.source !== "conversation_id" && (
                    <Collapsible>
                      <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                        <ChevronDown className="h-3 w-3" /> Allowed values,
                        format and default
                      </CollapsibleTrigger>
                      <CollapsibleContent className="grid gap-2 pt-2 sm:grid-cols-3">
                        <Input
                          aria-label="Allowed values"
                          value={p.options}
                          onChange={(e) =>
                            setParam(i, { options: e.target.value })
                          }
                          placeholder="Allowed values, comma-separated"
                        />
                        <Input
                          aria-label="Format rule"
                          value={p.pattern}
                          onChange={(e) =>
                            setParam(i, { pattern: e.target.value })
                          }
                          placeholder="Format (regex), e.g. #?\d{4,8}"
                          className="font-mono"
                        />
                        <Input
                          aria-label="Default value"
                          value={p.value}
                          onChange={(e) =>
                            setParam(i, { value: e.target.value })
                          }
                          placeholder="Default if not given"
                        />
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  set("parameters", [
                    ...draft.parameters,
                    emptyParam(
                      "",
                      hasBody && draft.bodyType !== "none" ? "body" : "query",
                    ),
                  ])
                }
              >
                <Plus /> Add input
              </Button>
            </div>

            <ToolPreview declaration={declaration} />
          </TabsContent>

          {/* ── Request: how the server calls the API ── */}
          <TabsContent value="request" className="space-y-4 pt-2">
            <p className="text-xs text-muted-foreground">
              How the request is built and sent. The AI never sees any of this:
              the URL, headers, credentials and body shape always come from
              what you set here.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="op-path">Endpoint</Label>
              <div className="flex gap-2">
                <Select
                  value={draft.method}
                  onValueChange={(v) => {
                    const method = v as HttpMethod;
                    setDraft((d) => ({
                      ...d,
                      method,
                      bodyType:
                        method === "GET"
                          ? "none"
                          : d.bodyType === "none"
                            ? "json"
                            : d.bodyType,
                    }));
                  }}
                >
                  <SelectTrigger
                    aria-label="HTTP method"
                    className="w-28 shrink-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map(
                      (m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
                <Input
                  id="op-path"
                  value={draft.path}
                  onChange={(e) => set("path", e.target.value)}
                  onBlur={addMissingInputs}
                  placeholder="/records/{id}"
                  className="font-mono"
                />
              </div>
              <p className="break-all text-xs text-muted-foreground">
                Calls{" "}
                <code>
                  {base}
                  {draft.path || "/"}
                </code>
                . Put values that change in braces, like{" "}
                <code>{"{id}"}</code> — each becomes an input
                automatically. The method doesn&apos;t decide whether this is a
                lookup or an action: a <code>POST</code> search is still a
                lookup.
              </p>
            </div>

            {draft.parameters.some((p) => p.name.trim()) && (
              <div className="space-y-2">
                <Label>Where each input goes</Label>
                <div className="divide-y divide-border rounded-lg border border-border">
                  {draft.parameters.map((p, i) =>
                    p.name.trim() ? (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-3 px-3 py-2"
                      >
                        <code className="truncate text-sm">{p.name}</code>
                        <Select
                          value={p.location}
                          onValueChange={(v) =>
                            setParam(i, {
                              location: v as ParamDraft["location"],
                            })
                          }
                        >
                          <SelectTrigger
                            aria-label={`Where ${p.name} goes`}
                            className="w-44"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(["path", "query", "body"] as const)
                              .filter((loc) => loc !== "body" || hasBody)
                              .map((loc) => (
                                <SelectItem key={loc} value={loc}>
                                  {LOCATION_LABELS[loc]}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : null,
                  )}
                </div>
              </div>
            )}

            {hasBody && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Request body</Label>
                  <Select
                    value={draft.bodyType}
                    onValueChange={(v) =>
                      set("bodyType", v as Draft["bodyType"])
                    }
                  >
                    <SelectTrigger
                      aria-label="Body type"
                      className="w-full sm:w-72"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="json">
                        JSON (application/json)
                      </SelectItem>
                      <SelectItem value="form">
                        Form (x-www-form-urlencoded)
                      </SelectItem>
                      <SelectItem value="none">No body</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {draft.bodyType !== "none" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="op-body">Body template (optional)</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          set(
                            "bodyTemplate",
                            generateTemplate(draft.parameters),
                          )
                        }
                      >
                        <Wand2 /> Generate from inputs
                      </Button>
                    </div>
                    <Textarea
                      id="op-body"
                      rows={10}
                      value={draft.bodyTemplate}
                      onChange={(e) => set("bodyTemplate", e.target.value)}
                      onBlur={addMissingInputs}
                      placeholder={
                        '{\n  "date": "{{date}}",\n  "quantity": "{{quantity}}"\n}'
                      }
                      className="font-mono text-xs"
                    />
                    <p className="text-xs text-muted-foreground">
                      Leave empty to send the body inputs as a JSON object
                      (dotted names like <code>customer.email</code> nest). In a
                      template, write each placeholder in quotes —{" "}
                      <code>&quot;{"{{quantity}}"}&quot;</code> is replaced by the
                      typed value (a number stays a number), and an optional
                      input that wasn&apos;t given removes its field. Each
                      placeholder becomes an input automatically.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Extra headers for this operation</Label>
              <HeaderRowsEditor
                headers={draft.headers}
                onChange={(next) => set("headers", next)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="op-timeout">Timeout (seconds)</Label>
              <Input
                id="op-timeout"
                type="number"
                min={1}
                max={20}
                value={draft.timeoutSeconds}
                onChange={(e) => set("timeoutSeconds", e.target.value)}
                className="w-28"
              />
              {isAction && (
                <p className="text-xs text-muted-foreground">
                  If an action times out, the AI tells the customer it
                  couldn&apos;t confirm the result — it never assumes it failed
                  and never resends it.
                </p>
              )}
            </div>
          </TabsContent>

          {/* ── Response & safety ── */}
          <TabsContent value="response" className="space-y-4 pt-2">
            {isAction ? (
              <>
                <label className="flex items-start gap-3 rounded-lg border border-border p-3">
                  <Switch
                    checked={draft.requiresConfirmation}
                    onCheckedChange={(v) => set("requiresConfirmation", v)}
                    className="mt-0.5"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">
                      Ask the customer to confirm before sending
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      The AI shows the exact details and only sends after a
                      plain &quot;yes&quot;. Strongly recommended for anything
                      that costs money or is hard to undo.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-3 rounded-lg border border-border p-3">
                  <Switch
                    checked={draft.sendIdempotencyKey}
                    onCheckedChange={(v) => set("sendIdempotencyKey", v)}
                    className="mt-0.5"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">
                      Send an Idempotency-Key header
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Lets an API that supports it ignore an accidental
                      duplicate. Actions are never retried automatically either
                      way. Turn off only if the API rejects unknown headers.
                    </span>
                  </span>
                </label>
              </>
            ) : (
              <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                Lookups run as soon as the AI has the inputs it needs — no
                confirmation. A temporary failure is retried once.
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="op-fields">
                Response fields to use (optional)
              </Label>
              <Textarea
                id="op-fields"
                rows={4}
                value={draft.responseFields}
                onChange={(e) => set("responseFields", e.target.value)}
                placeholder={"status\ndetails.url\nitems[].name"}
                className="font-mono text-xs"
              />
              <p className="text-xs text-muted-foreground">
                One path per line. Only these fields reach the AI — use it to
                leave out data the AI doesn&apos;t need. Empty = the whole
                response (credential-looking fields are always removed, and
                large responses are cut).
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="op-instr">
                How to read the response (optional)
              </Label>
              <Textarea
                id="op-instr"
                rows={3}
                value={draft.responseInstructions}
                onChange={(e) => set("responseInstructions", e.target.value)}
                placeholder='e.g. "status 3 means completed. Always give the link. Never share the internal note."'
              />
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending
              ? "Saving…"
              : operation
                ? "Save operation"
                : "Add operation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
