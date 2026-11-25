"use client";

import { useEffect, useState, useTransition } from "react";
import { Upload } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Textarea } from "@/components/ui/textarea";
import type { ConnectionView } from "@/lib/integrations/api-config";
import { createOperationAction } from "@/lib/integrations/external-api-actions";
import {
  parseOpenApi,
  type ImportedOperation,
} from "@/lib/integrations/external-api-import";
import {
  MAX_OPERATIONS_PER_CONNECTION,
  type OperationInput,
} from "@/lib/integrations/external-api-validation";

const MAX_DOCUMENT_BYTES = 3_000_000;

/**
 * Add many operations at once from an OpenAPI 3 document.
 *
 * The text is pasted (or read from a file in the browser), never fetched from a
 * URL: the dashboard server doesn't request addresses a tenant typed. Each
 * operation is created through the same server action, and the same
 * validation, as one added by hand — a failure is reported against that
 * endpoint and the rest still go in.
 */
export function ExternalApiOpenApiImportDialog({
  open,
  onOpenChange,
  connection,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connection: ConnectionView;
  onImported: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<{
    title: string;
    operations: ImportedOperation[];
    skipped: string[];
  } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [failures, setFailures] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  const room = MAX_OPERATIONS_PER_CONNECTION - connection.operations.length;

  useEffect(() => {
    if (open) {
      setText("");
      setError(null);
      setParsed(null);
      setSelected(new Set());
      setFailures([]);
    }
  }, [open]);

  function read(source: string) {
    const result = parseOpenApi(source, connection.baseUrl);
    if (!result.ok) {
      setError(result.error);
      setParsed(null);
      return;
    }
    setError(null);
    setFailures([]);
    setParsed(result);
    setSelected(new Set(result.operations.map((_, i) => i).slice(0, Math.max(room, 0))));
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("That file is too large (3 MB max).");
      return;
    }
    const content = await file.text();
    setText(content);
    read(content);
  }

  function toggle(i: number, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(i);
      else next.delete(i);
      return next;
    });
  }

  function importSelected() {
    if (!parsed) return;
    const chosen = [...selected].sort((a, b) => a - b).map((i) => parsed.operations[i]);
    startTransition(async () => {
      const failed: string[] = [];
      let added = 0;
      for (const imported of chosen) {
        // The notes are for the person reading the list, not for the server.
        const operation: Partial<ImportedOperation> = { ...imported };
        delete operation.notes;
        const res = await createOperationAction(
          connection.id,
          operation as OperationInput,
        );
        if (res.ok) added += 1;
        else failed.push(`${imported.name}: ${res.error}`);
      }
      if (added > 0) {
        onImported(
          `Added ${added} operation${added === 1 ? "" : "s"}.${failed.length ? ` ${failed.length} could not be added.` : ""} Open each one to check what the AI is told about it.`,
        );
      }
      if (failed.length === 0) onOpenChange(false);
      else setFailures(failed);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import from an OpenAPI document</DialogTitle>
          <DialogDescription>
            Add several operations of{" "}
            <span className="font-medium text-foreground">
              {connection.name}
            </span>{" "}
            at once from its OpenAPI 3 description. Endpoints, inputs and their
            types are read from it; credentials stay on the connection.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {failures.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-4">
                {failures.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!parsed ? (
          <div className="space-y-3">
            <Textarea
              aria-label="OpenAPI document"
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'{ "openapi": "3.0.3", "paths": { … } }'}
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={!text.trim()}
                onClick={() => read(text)}
              >
                Read the document
              </Button>
              <Button type="button" variant="outline" asChild>
                <label className="cursor-pointer">
                  <Upload /> Choose a JSON file
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="sr-only"
                    onChange={(e) => {
                      void onFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Paste the document as JSON. YAML isn&apos;t supported yet — most
              API providers offer a JSON download.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              Found {parsed.operations.length} endpoint
              {parsed.operations.length === 1 ? "" : "s"}
              {parsed.title ? ` in ${parsed.title}` : ""}.{" "}
              {room <= 0
                ? "This connection is full."
                : `This connection has room for ${room} more.`}
            </p>
            <div className="divide-y divide-border rounded-lg border border-border">
              {parsed.operations.map((op, i) => {
                const checked = selected.has(i);
                return (
                  <label
                    key={`${op.method} ${op.path}`}
                    className="flex cursor-pointer items-start gap-3 px-3 py-2"
                  >
                    <Checkbox
                      className="mt-1"
                      checked={checked}
                      disabled={!checked && selected.size >= room}
                      onCheckedChange={(v) => toggle(i, v === true)}
                    />
                    <span className="min-w-0 space-y-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono">
                          {op.method}
                        </Badge>
                        <span className="text-sm font-medium">{op.name}</span>
                        <Badge variant={op.interactionType === "action" ? "default" : "secondary"}>
                          {op.interactionType === "action" ? "Action" : "Lookup"}
                        </Badge>
                      </span>
                      <code className="block break-all text-xs text-muted-foreground">
                        {op.path}
                      </code>
                      <span className="block text-xs text-muted-foreground">
                        {op.parameters.length} input
                        {op.parameters.length === 1 ? "" : "s"}
                        {op.notes.length > 0 ? ` · ${op.notes[0]}` : ""}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            {parsed.skipped.length > 0 && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {parsed.skipped.length} skipped
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {parsed.skipped.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-xs text-muted-foreground">
              Anything that isn&apos;t a GET is added as an action that asks the
              customer to confirm first. Where the document gave no
              description, one is generated from the endpoint — improve it so
              the AI knows when to use it.
            </p>
          </div>
        )}

        <DialogFooter>
          {parsed && (
            <Button
              variant="outline"
              onClick={() => setParsed(null)}
              disabled={pending}
            >
              Back
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          {parsed && (
            <Button
              onClick={importSelected}
              disabled={pending || selected.size === 0}
            >
              {pending
                ? "Importing…"
                : `Import ${selected.size} operation${selected.size === 1 ? "" : "s"}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
