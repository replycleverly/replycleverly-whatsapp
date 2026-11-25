"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertTriangle } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { OperationView } from "@/lib/integrations/api-config";
import { testOperationAction } from "@/lib/integrations/external-api-actions";
import type { ExternalApiTestResult } from "@/lib/integrations/external-api-worker";

/** Plain-language meaning of each outcome the executor reports. */
export const OUTCOME_LABELS: Record<string, string> = {
  success: "Success",
  empty: "Success — no data returned",
  not_found: "Not found",
  validation_error: "Rejected — details not accepted",
  auth_error: "Credential rejected",
  conflict: "Conflict",
  rate_limited: "Rate limited by the API",
  provider_error: "The API returned an error",
  unexpected_format: "Unexpected response format",
  redirect_blocked: "Redirect not followed",
  timeout: "Timed out",
  network_error: "Could not reach the API",
  too_large: "Response too large",
  blocked: "Blocked by a safety rule",
  invalid_input: "Inputs missing or invalid",
};

const OUTCOME_HINTS: Record<string, string> = {
  auth_error: "Check the credential and authentication type on the connection.",
  redirect_blocked:
    "Redirects are never followed for safety. Use the final URL (often https:// or a trailing-slash difference).",
  unexpected_format:
    "The API answered with something other than JSON or text (often an HTML login or error page).",
  not_found: "Check the path and the sample values.",
  network_error:
    "Check the base URL, and that the API is reachable from the public internet.",
  too_large:
    "The API answered with more than 2 MB. Use a narrower endpoint or filter with query inputs (e.g. a page size).",
  timeout:
    "The API took longer than the timeout. Raise it under Advanced, or check the API.",
};

export function TestResultView({ result }: { result: ExternalApiTestResult }) {
  const hint = OUTCOME_HINTS[result.outcome];
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={result.ok ? "default" : "destructive"}>
          {OUTCOME_LABELS[result.outcome] ?? result.outcome}
        </Badge>
        {result.httpStatus != null && (
          <span className="text-xs text-muted-foreground">
            HTTP {result.httpStatus}
          </span>
        )}
        {result.durationMs != null && (
          <span className="text-xs text-muted-foreground">
            {result.durationMs} ms
          </span>
        )}
      </div>
      {result.request && (
        <code className="block break-all rounded bg-muted px-2 py-1 text-xs">
          {result.request}
        </code>
      )}
      {result.message && (
        <p className="text-xs">
          <span className="font-medium">API said:</span> {result.message}
        </p>
      )}
      {result.missing.length > 0 && (
        <p className="text-xs text-destructive">
          Missing: {result.missing.join(", ")}
        </p>
      )}
      {result.invalid.map((i) => (
        <p key={i.name} className="text-xs text-destructive">
          {i.name} {i.reason}
        </p>
      ))}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {result.preview && (
        <div className="space-y-1">
          <p className="text-xs font-medium">What the AI would receive</p>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">
            {result.preview}
          </pre>
        </div>
      )}
    </div>
  );
}

export function ExternalApiTestDialog({
  open,
  onOpenChange,
  operation,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  operation: OperationView | null;
}) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState<ExternalApiTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (open) {
      setInputs({});
      setAcknowledged(false);
      setResult(null);
      setError(null);
    }
  }, [open, operation?.id]);

  if (!operation) return null;
  const isAction = operation.interactionType === "action";
  const editable = operation.parameters.filter(
    (p) => p.source !== "fixed" && p.source !== "conversation_id",
  );
  const automatic = operation.parameters.filter(
    (p) => p.source === "fixed" || p.source === "conversation_id",
  );
  const blockedReason =
    isAction && !acknowledged
      ? "Tick the box above to confirm you want to send a real request."
      : null;

  function run() {
    if (!operation || blockedReason) return;
    setError(null);
    setResult(null);
    startTransition(async () => {
      const res = await testOperationAction(operation.id, inputs);
      if (res.ok) setResult(res.result);
      else setError(res.error);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Test “{operation.name}”</DialogTitle>
          <DialogDescription>
            Sends one request with your sample values from the same place, with
            the same safety rules and credential, as a live conversation.{" "}
            <code className="text-xs">
              {operation.method} {operation.path}
            </code>
          </DialogDescription>
        </DialogHeader>

        {isAction && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>This is a real request</AlertTitle>
            <AlertDescription>
              <p>
                This operation performs an action. Testing it will really
                create, change or cancel something in your system — use test
                data.
              </p>
              <label className="mt-2 flex items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={acknowledged}
                  onCheckedChange={(v) => setAcknowledged(v === true)}
                />
                I understand, send it
              </label>
            </AlertDescription>
          </Alert>
        )}

        <div className="space-y-3">
          {editable.length === 0 && (
            <p className="text-sm text-muted-foreground">
              This operation has no inputs to fill in.
            </p>
          )}
          {editable.map((p) => (
            <div key={p.name} className="space-y-1">
              <Label htmlFor={`test-${p.name}`}>
                {p.label || p.name}
                {p.required && <span className="text-destructive"> *</span>}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {p.type}
                  {p.options.length > 0 && ` · ${p.options.join(" / ")}`}
                </span>
              </Label>
              <Input
                id={`test-${p.name}`}
                value={inputs[p.name] ?? ""}
                onChange={(e) =>
                  setInputs((s) => ({ ...s, [p.name]: e.target.value }))
                }
                placeholder={p.value ?? p.description ?? ""}
              />
            </div>
          ))}
          {automatic.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Filled automatically:{" "}
              {automatic
                .map((p) =>
                  p.source === "fixed"
                    ? `${p.label || p.name} = ${p.value}`
                    : `${p.label || p.name} = a test conversation ID`,
                )
                .join(" · ")}
            </p>
          )}
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {result && <TestResultView result={result} />}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {blockedReason ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button disabled>Send test request</Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{blockedReason}</TooltipContent>
            </Tooltip>
          ) : (
            <Button onClick={run} disabled={pending}>
              {pending ? "Sending…" : "Send test request"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
