"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Loader2,
  Plus,
  ShieldOff,
  Tag,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  createTicketClosingReason,
  deleteTicketClosingReason,
  fetchTicketClosingReasonsPageData,
} from "@/lib/ticket-closing-reasons/actions";
import type {
  TicketClosingReason,
  TicketClosingReasonsPageData,
  TicketClosingReasonsPageError,
} from "@/lib/ticket-closing-reasons/types";

function isError(
  data: TicketClosingReasonsPageData | TicketClosingReasonsPageError,
): data is TicketClosingReasonsPageError {
  return "message" in data && !("reasons" in data);
}

const sectionHeading = (
  <div>
    <h2 className="text-lg font-semibold tracking-tight text-foreground">
      Closing reasons
    </h2>
    <p className="mt-1 text-sm text-muted-foreground">
      Reasons agents can pick when closing a ticket.
    </p>
  </div>
);

export function ClosingReasonsSection({ teamId }: { teamId: string }) {
  const [data, setData] = useState<TicketClosingReasonsPageData | null>(null);
  const [error, setError] = useState<TicketClosingReasonsPageError | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, startCreate] = useTransition();
  const [deleteTarget, setDeleteTarget] = useState<TicketClosingReason | null>(
    null,
  );
  const [isDeleting, startDelete] = useTransition();

  const load = useCallback(async (activeTeamId: string) => {
    setIsLoading(true);
    setError(null);
    const result = await fetchTicketClosingReasonsPageData(activeTeamId);
    if (isError(result)) {
      setData(null);
      setError(result);
    } else {
      setData(result);
      setError(null);
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void load(teamId);
  }, [teamId, load]);

  const handleCreate = useCallback(() => {
    if (!data) return;
    setFormError(null);
    startCreate(async () => {
      const result = await createTicketClosingReason(data.teamId, { label });
      if (result.error) {
        setFormError(result.error);
        return;
      }
      toast.success(result.success ?? "Closing reason added.");
      if (result.warning) {
        toast.warning(result.warning);
      }
      setLabel("");
      void load(data.teamId);
    });
  }, [data, label, load]);

  const handleDelete = useCallback(() => {
    if (!data || !deleteTarget) return;
    startDelete(async () => {
      const result = await deleteTicketClosingReason(
        data.teamId,
        deleteTarget.id,
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Closing reason deleted.");
      setDeleteTarget(null);
      void load(data.teamId);
    });
  }, [data, deleteTarget, load]);

  if (isLoading) {
    return (
      <section className="flex flex-col gap-4">
        {sectionHeading}
        <Skeleton className="h-64 w-full rounded-[16px]" />
      </section>
    );
  }

  if (error) {
    const isDenied = Boolean(error.denied);
    return (
      <section className="flex flex-col gap-4">
        {sectionHeading}
        <Alert
          variant={isDenied ? "default" : "destructive"}
          className={
            isDenied
              ? "rounded-[20px] border-border bg-surface-hover"
              : "rounded-[20px] border-destructive/30 bg-destructive/5"
          }
        >
          {isDenied ? (
            <ShieldOff className="text-foreground" aria-hidden />
          ) : (
            <AlertCircle aria-hidden />
          )}
          <AlertTitle className="text-foreground">
            {isDenied ? "Access denied" : "Unable to load closing reasons"}
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            {error.message}
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  if (!data) return null;

  const overSoftLimit = data.reasons.length > data.softLimit;

  return (
    <section className="flex flex-col gap-4">
      {sectionHeading}

      {data.canManage && (
        <div className="flex flex-col gap-3 rounded-[16px] border border-border bg-card p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={label}
              maxLength={80}
              placeholder="e.g. Escalated to engineering"
              onChange={(event) => setLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleCreate();
              }}
            />
            <Button onClick={handleCreate} disabled={isCreating || !label.trim()}>
              {isCreating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              Add reason
            </Button>
          </div>
          {formError && <p className="text-sm text-destructive">{formError}</p>}
          <p
            className={`text-xs ${overSoftLimit ? "text-amber-600" : "text-muted-foreground"}`}
          >
            {data.reasons.length} of {data.softLimit} reasons
            {overSoftLimit
              ? " — consider tidying up your list; this is a soft guideline, not a hard limit."
              : ""}
          </p>
        </div>
      )}

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reason</TableHead>
              {data.canManage && (
                <TableHead className="w-16 text-right">Actions</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.reasons.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={data.canManage ? 2 : 1}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  <Tag className="mx-auto mb-2 size-6 opacity-50" />
                  No closing reasons yet.
                </TableCell>
              </TableRow>
            ) : (
              data.reasons.map((reason) => (
                <TableRow key={reason.id}>
                  <TableCell className="text-sm font-medium text-foreground">
                    {reason.label}
                  </TableCell>
                  {data.canManage && (
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete closing reason"
                        onClick={() => setDeleteTarget(reason)}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete closing reason?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{deleteTarget?.label}&quot; will no longer be selectable when
              closing a ticket. Tickets already closed with this reason keep
              showing it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                handleDelete();
              }}
              disabled={isDeleting}
            >
              {isDeleting && <Loader2 className="size-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
