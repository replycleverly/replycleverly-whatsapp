"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, FileText, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuditLogTable } from "@/components/dashboard/audit/audit-log-table";
import { fetchAuditLogAction } from "@/lib/audit/actions";
import type { AuditLogPage } from "@/lib/audit/queries";

/**
 * Audit-log feed with a date filter and server-side pagination, all held in
 * local state — filtering/paging calls a server action and swaps the rows in
 * place, so the page never reloads and the URL never changes. The first page
 * is server-rendered and passed in as `initial`.
 */
export function AuditLog({ initial }: { initial: AuditLogPage }) {
  const [data, setData] = useState<AuditLogPage>(initial);
  // Draft inputs vs the filter actually applied — Prev/Next paginate within
  // the applied filter even if the inputs were edited but not submitted.
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string }>({
    from: "",
    to: "",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = Boolean(applied.from || applied.to);

  async function load(page: number, from: string, to: string) {
    setPending(true);
    setError(null);
    try {
      const result = await fetchAuditLogAction({
        page,
        from: from || null,
        to: to || null,
      });
      if ("error" in result) {
        setError(result.error);
      } else {
        setData(result);
        setApplied({ from, to });
      }
    } catch {
      setError("Could not load audit events. Please try again.");
    }
    setPending(false);
  }

  return (
    <div>
      <form
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void load(1, draftFrom, draftTo);
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="audit-from">From</Label>
          <Input
            id="audit-from"
            type="date"
            value={draftFrom}
            className="w-fit"
            onChange={(event) => setDraftFrom(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-to">To</Label>
          <Input
            id="audit-to"
            type="date"
            value={draftTo}
            className="w-fit"
            onChange={(event) => setDraftTo(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          className="rounded-[10px]"
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : null}
          Filter
        </Button>
        {(filtered || draftFrom || draftTo) && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            className="rounded-[10px]"
            onClick={() => {
              setDraftFrom("");
              setDraftTo("");
              void load(1, "", "");
            }}
          >
            Clear
          </Button>
        )}
      </form>

      {error ? (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {data.items.length > 0 ? (
        <div className={pending ? "pointer-events-none opacity-60" : undefined}>
          <AuditLogTable entries={data.items} />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border bg-surface-hover/40 px-6 py-10 text-center">
          <FileText className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            {filtered ? "No events in this date range" : "No audit events yet"}
          </p>
          <p className="max-w-md text-sm text-muted-foreground">
            {filtered
              ? "Try widening the dates or clearing the filter."
              : "Administrative actions will appear here as they happen."}
          </p>
        </div>
      )}

      {data.pageCount > 1 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Page {data.page} of {data.pageCount} · {data.total} event
            {data.total === 1 ? "" : "s"}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || data.page <= 1}
              className="rounded-[10px]"
              onClick={() => void load(data.page - 1, applied.from, applied.to)}
            >
              <ChevronLeft className="size-4" aria-hidden />
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || data.page >= data.pageCount}
              className="rounded-[10px]"
              onClick={() => void load(data.page + 1, applied.from, applied.to)}
            >
              Next
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
