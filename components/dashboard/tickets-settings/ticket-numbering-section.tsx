"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { AlertCircle, Loader2, Lock, Save, ShieldOff } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fetchTicketNumberingData,
  saveTicketNumbering,
} from "@/lib/tickets/numbering-actions";
import {
  isTicketNumberingError,
  type TicketNumberingData,
  type TicketNumberingError,
} from "@/lib/tickets/numbering-types";

const sectionHeading = (
  <div>
    <h2 className="text-lg font-semibold tracking-tight text-foreground">
      Ticket numbering
    </h2>
    <p className="mt-1 text-sm text-muted-foreground">
      References every ticket receives, e.g. RC-01000. The prefix can be
      changed at any time; the start number is locked once the first ticket is
      created.
    </p>
  </div>
);

export function TicketNumberingSection({ teamId }: { teamId: string }) {
  const [data, setData] = useState<TicketNumberingData | null>(null);
  const [error, setError] = useState<TicketNumberingError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [prefix, setPrefix] = useState("");
  const [start, setStart] = useState(0);
  const [isSaving, startSave] = useTransition();

  const load = useCallback(async (activeTeamId: string) => {
    setIsLoading(true);
    setError(null);
    const result = await fetchTicketNumberingData(activeTeamId);
    if (isTicketNumberingError(result)) {
      setData(null);
      setError(result);
    } else {
      setData(result);
      setPrefix(result.prefix);
      setStart(result.start);
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void load(teamId);
  }, [teamId, load]);

  const handleSave = useCallback(() => {
    if (!data) return;
    startSave(async () => {
      const result = await saveTicketNumbering(data.teamId, { prefix, start });
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Ticket numbering saved.");
      void load(data.teamId);
    });
  }, [data, prefix, start, load]);

  if (isLoading) {
    return (
      <section className="flex flex-col gap-4">
        {sectionHeading}
        <Skeleton className="h-40 w-full rounded-[16px]" />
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
            {isDenied ? "Access denied" : "Unable to load ticket numbering"}
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            {error.message}
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  if (!data) return null;

  const startLocked = data.counter.initiated;
  const prefixClean = prefix.trim().replace(/-+$/, "") || "TKT";
  const previewNum =
    startLocked && data.counter.nextNumber !== null
      ? data.counter.nextNumber
      : start;
  const preview = `${prefixClean}-${String(previewNum).padStart(5, "0")}`;
  const isDirty = prefix !== data.prefix || start !== data.start;

  return (
    <section className="flex flex-col gap-4">
      {sectionHeading}
      <div className="flex flex-col gap-4 rounded-[16px] border border-border bg-card p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="ticket-prefix"
              className="text-sm font-medium text-foreground"
            >
              Prefix
            </label>
            <Input
              id="ticket-prefix"
              value={prefix}
              maxLength={20}
              placeholder="TKT"
              disabled={!data.canManage}
              onChange={(event) => setPrefix(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="ticket-start"
              className="flex items-center gap-1.5 text-sm font-medium text-foreground"
            >
              Start number
              {startLocked && (
                <Lock className="size-3.5 text-muted-foreground" aria-hidden />
              )}
            </label>
            <Input
              id="ticket-start"
              type="text"
              inputMode="numeric"
              value={String(start)}
              disabled={!data.canManage || startLocked}
              onChange={(event) =>
                setStart(
                  Math.max(
                    0,
                    Math.floor(
                      Number(event.target.value.replace(/[^0-9]/g, "")) || 0,
                    ),
                  ),
                )
              }
            />
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          {startLocked ? "Next ticket: " : "Preview: "}
          <strong className="text-foreground">{preview}</strong>
        </p>

        {startLocked && (
          <p className="text-xs text-muted-foreground">
            Ticket numbering has started, so the start number is locked. The
            prefix can still be changed at any time.
          </p>
        )}

        {data.canManage && (
          <div>
            <Button
              onClick={handleSave}
              disabled={isSaving || !isDirty || !prefix.trim()}
            >
              {isSaving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Save numbering
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
