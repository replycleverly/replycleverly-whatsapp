"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Building2,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  ShieldOff,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  createCannedResponse,
  deleteCannedResponse,
  fetchCannedResponsesPageData,
  updateCannedResponse,
} from "@/lib/canned-responses/actions";
import type {
  CannedResponse,
  CannedResponsesPageData,
  CannedResponsesPageError,
} from "@/lib/canned-responses/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";

function isError(
  data: CannedResponsesPageData | CannedResponsesPageError,
): data is CannedResponsesPageError {
  return "message" in data && !("responses" in data);
}

type FormState = {
  shortcut: string;
  title: string;
  content: string;
};

function CannedResponseDialog({
  teamId,
  response,
  open,
  onOpenChange,
  onSaved,
}: {
  teamId: string;
  response: CannedResponse | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState<FormState>({
    shortcut: "",
    title: "",
    content: "",
  });
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({
        shortcut: response?.shortcut ?? "",
        title: response?.title ?? "",
        content: response?.content ?? "",
      });
      setFormError(null);
    }
  }, [open, response]);

  const handleSubmit = useCallback(() => {
    setFormError(null);
    startTransition(async () => {
      const input = {
        shortcut: form.shortcut,
        title: form.title,
        content: form.content,
      };
      const result = response
        ? await updateCannedResponse(teamId, response.id, input)
        : await createCannedResponse(teamId, input);

      if (result.error) {
        setFormError(result.error);
        return;
      }
      toast.success(result.success ?? "Saved.");
      onOpenChange(false);
      onSaved();
    });
  }, [form, response, onOpenChange, onSaved, teamId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {response ? "Edit canned response" : "New canned response"}
          </DialogTitle>
          <DialogDescription>
            Canned responses let agents insert saved replies by typing a
            shortcut (e.g. &quot;/greeting&quot;) in a conversation.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="canned-shortcut">Shortcut</Label>
            <Input
              id="canned-shortcut"
              value={form.shortcut}
              maxLength={60}
              placeholder="/greeting"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, shortcut: event.target.value }))
              }
            />
            <p className="text-xs text-muted-foreground">
              Unique per business. A leading &quot;/&quot; is added if omitted.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="canned-title">Title</Label>
            <Input
              id="canned-title"
              value={form.title}
              maxLength={120}
              placeholder="e.g. Friendly greeting"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, title: event.target.value }))
              }
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="canned-content">Content</Label>
            <Textarea
              id="canned-content"
              value={form.content}
              maxLength={5000}
              rows={5}
              placeholder="Hi there! Thanks for reaching out. How can we help today?"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, content: event.target.value }))
              }
            />
          </div>

          {formError && <p className="text-sm text-destructive">{formError}</p>}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isPending}>
            {isPending && <Loader2 className="size-4 animate-spin" />}
            {response ? "Save changes" : "Create response"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CannedResponsesPageContent() {
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<CannedResponsesPageData | null>(null);
  const [error, setError] = useState<CannedResponsesPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CannedResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CannedResponse | null>(null);
  const [isDeleting, startDelete] = useTransition();

  const load = useCallback(async (teamId: string) => {
    setIsLoading(true);
    setError(null);
    const result = await fetchCannedResponsesPageData(teamId);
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
    if (!selectedTeamId) {
      setData(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    void load(selectedTeamId);
  }, [selectedTeamId, load]);

  const handleDelete = useCallback(() => {
    if (!data || !deleteTarget) return;
    startDelete(async () => {
      const result = await deleteCannedResponse(data.teamId, deleteTarget.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Canned response deleted.");
      setDeleteTarget(null);
      void load(data.teamId);
    });
  }, [data, deleteTarget, load]);

  const header = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Canned responses
        </h1>
        <p className="mt-2 text-sm text-content-body">
          {selectedTeam?.name
            ? `Saved replies agents can insert by shortcut for ${selectedTeam.name}.`
            : "Saved replies agents can insert by shortcut for the selected business."}
        </p>
      </div>
      {data?.canManage && (
        <Button
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
        >
          <Plus className="size-4" />
          New response
        </Button>
      )}
    </div>
  );

  if (!selectedTeamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {header}
        <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">No team selected</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Select a business from the header to manage its canned responses.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {header}
        <Skeleton className="h-64 w-full rounded-[16px]" />
      </div>
    );
  }

  if (error) {
    const isDenied = Boolean(error.denied);
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {header}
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
            {isDenied ? "Access denied" : "Unable to load canned responses"}
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            {error.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      {header}

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-40">Shortcut</TableHead>
              <TableHead>Title</TableHead>
              <TableHead>Content</TableHead>
              {data.canManage && (
                <TableHead className="w-24 text-right">Actions</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.responses.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={data.canManage ? 4 : 3}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  <MessageSquareText className="mx-auto mb-2 size-6 opacity-50" />
                  No canned responses yet.
                </TableCell>
              </TableRow>
            ) : (
              data.responses.map((response) => (
                <TableRow key={response.id}>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className="rounded-[8px] border-border bg-surface-hover font-mono text-xs font-medium text-foreground"
                    >
                      {response.shortcut}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm font-medium text-foreground">
                    {response.title}
                  </TableCell>
                  <TableCell className="max-w-md text-sm text-muted-foreground">
                    <span className="line-clamp-2 whitespace-pre-wrap">
                      {response.content}
                    </span>
                  </TableCell>
                  {data.canManage && (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Edit canned response"
                          onClick={() => {
                            setEditing(response);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete canned response"
                          onClick={() => setDeleteTarget(response)}
                        >
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <CannedResponseDialog
        teamId={data.teamId}
        response={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={() => void load(data.teamId)}
      />

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete canned response?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{deleteTarget?.title}&quot; ({deleteTarget?.shortcut}) will be
              removed and no longer available to insert into conversations.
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
    </div>
  );
}
