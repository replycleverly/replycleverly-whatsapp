"use client";

import { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchBillingHistoryAction } from "@/lib/billing/history-actions";
import type { BillingHistoryPage } from "@/lib/billing/history";

/**
 * Billing-history table with a date filter and pagination, all held in local
 * state — filtering/paging calls a server action and swaps the rows in place,
 * so the page never reloads and the URL never changes. The first page is
 * server-rendered and passed in as `initial`.
 */
export function BillingHistory({ initial }: { initial: BillingHistoryPage }) {
  const [data, setData] = useState<BillingHistoryPage>(initial);
  // Draft inputs vs the filter actually applied — Prev/Next page within the
  // applied filter even if the inputs have been edited but not submitted.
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
      const result = await fetchBillingHistoryAction({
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
      setError("Could not load invoices. Please try again.");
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
          <Label htmlFor="inv-from">From</Label>
          <Input
            id="inv-from"
            type="date"
            value={draftFrom}
            className="w-fit rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            onChange={(event) => setDraftFrom(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="inv-to">To</Label>
          <Input
            id="inv-to"
            type="date"
            value={draftTo}
            className="w-fit rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Receipt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap text-content-medium">
                    {new Date(item.date * 1000).toLocaleDateString("en-US", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </TableCell>
                  <TableCell className="text-foreground">
                    {item.description}
                  </TableCell>
                  <TableCell className="tabular-nums text-content-medium">
                    {item.currency} {item.amount.toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        item.status === "paid" || item.status === "succeeded"
                          ? "default"
                          : "outline"
                      }
                      className="capitalize"
                    >
                      {item.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {item.receiptUrl ? (
                      <a
                        href={item.receiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-[var(--accent)] hover:underline"
                      >
                        View
                      </a>
                    ) : (
                      <span className="text-sm text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border bg-surface-hover/40 px-6 py-10 text-center">
          <FileText className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            {filtered ? "No invoices in this date range" : "No invoices yet"}
          </p>
          <p className="max-w-md text-sm text-muted-foreground">
            {filtered
              ? "Try widening the dates or clearing the filter."
              : "Invoices and receipts will appear here after your first purchase."}
          </p>
        </div>
      )}

      {data.pageCount > 1 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Page {data.page} of {data.pageCount} · {data.total} invoice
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
