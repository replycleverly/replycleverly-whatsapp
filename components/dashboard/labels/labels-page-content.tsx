"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Building2,
  Check,
  Loader2,
  Pencil,
  Plus,
  ShieldOff,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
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
import { Switch } from "@/components/ui/switch";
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
  approveAiLabel,
  createLabel,
  deleteLabel,
  fetchLabelsPageData,
  setAiLabelCreationEnabled,
  updateLabel,
} from "@/lib/labels/actions";
import type {
  ConversationLabel,
  LabelsPageData,
  LabelsPageError,
} from "@/lib/labels/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";

const DEFAULT_COLOR = "#1A35D8";

const COLOR_SWATCHES = [
  "#1A35D8",
  "#0EA5E9",
  "#16A34A",
  "#CA8A04",
  "#DC2626",
  "#9333EA",
  "#DB2777",
  "#333333",
];

function isError(
  data: LabelsPageData | LabelsPageError,
): data is LabelsPageError {
  return "message" in data && !("labels" in data);
}

type FormState = {
  name: string;
  color: string;
  aiHint: string;
};

function LabelDialog({
  teamId,
  label,
  open,
  onOpenChange,
  onSaved,
}: {
  teamId: string;
  label: ConversationLabel | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState<FormState>({
    name: "",
    color: DEFAULT_COLOR,
    aiHint: "",
  });
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({
        name: label?.name ?? "",
        color: label?.color ?? DEFAULT_COLOR,
        aiHint: label?.aiHint ?? "",
      });
      setFormError(null);
    }
  }, [open, label]);

  const handleSubmit = useCallback(() => {
    setFormError(null);
    startTransition(async () => {
      const input = {
        name: form.name,
        color: form.color,
        aiHint: form.aiHint,
      };
      const result = label
        ? await updateLabel(teamId, label.id, input)
        : await createLabel(teamId, input);

      if (result.error) {
        setFormError(result.error);
        return;
      }
      toast.success(result.success ?? "Saved.");
      onOpenChange(false);
      onSaved();
    });
  }, [form, label, onOpenChange, onSaved, teamId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label ? "Edit label" : "New label"}</DialogTitle>
          <DialogDescription>
            Labels organise conversations. The AI hint tells the AI when to
            auto-apply this label (e.g. &quot;leads&quot;, &quot;refund&quot;,
            &quot;lost and found&quot;).
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="label-name">Name</Label>
            <Input
              id="label-name"
              value={form.name}
              maxLength={60}
              placeholder="e.g. Leads"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Color</Label>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`Color ${swatch}`}
                  onClick={() =>
                    setForm((prev) => ({ ...prev, color: swatch }))
                  }
                  className={
                    "size-7 rounded-full border-2 transition " +
                    (form.color.toLowerCase() === swatch.toLowerCase()
                      ? "border-foreground"
                      : "border-transparent")
                  }
                  style={{ backgroundColor: swatch }}
                />
              ))}
              <Input
                value={form.color}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, color: event.target.value }))
                }
                className="h-8 w-28"
                aria-label="Custom hex color"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="label-hint">AI hint (optional)</Label>
            <Textarea
              id="label-hint"
              value={form.aiHint}
              maxLength={280}
              rows={2}
              placeholder="When should the AI apply this label?"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, aiHint: event.target.value }))
              }
            />
          </div>

          {formError && (
            <p className="text-sm text-destructive">{formError}</p>
          )}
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
            {label ? "Save changes" : "Create label"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LabelsPageContent() {
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<LabelsPageData | null>(null);
  const [error, setError] = useState<LabelsPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ConversationLabel | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConversationLabel | null>(
    null,
  );
  const [isDeleting, startDelete] = useTransition();
  const [isSavingSetting, startSavingSetting] = useTransition();
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const load = useCallback(async (teamId: string) => {
    setIsLoading(true);
    setError(null);
    const result = await fetchLabelsPageData(teamId);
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
      const result = await deleteLabel(data.teamId, deleteTarget.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Label deleted.");
      setDeleteTarget(null);
      void load(data.teamId);
    });
  }, [data, deleteTarget, load]);

  const handleToggleAiCreation = useCallback(
    (enabled: boolean) => {
      if (!data) return;
      startSavingSetting(async () => {
        const result = await setAiLabelCreationEnabled(data.teamId, enabled);
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success ?? "Saved.");
        void load(data.teamId);
      });
    },
    [data, load],
  );

  const handleApprove = useCallback(
    async (label: ConversationLabel) => {
      if (!data) return;
      setApprovingId(label.id);
      const result = await approveAiLabel(data.teamId, label.id);
      setApprovingId(null);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Label approved.");
      void load(data.teamId);
    },
    [data, load],
  );

  const header = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Labels
        </h1>
        <p className="mt-2 text-sm text-content-body">
          {selectedTeam?.name
            ? `Custom conversation labels for ${selectedTeam.name}.`
            : "Custom conversation labels for the selected business."}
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
          New label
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
            Select a business from the header to manage its labels.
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
            {isDenied ? "Access denied" : "Unable to load labels"}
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

      <div className="flex items-start justify-between gap-4 rounded-[16px] border border-border bg-card p-4">
        <div className="flex gap-3">
          <Sparkles
            className="mt-0.5 size-5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <div>
            <Label
              htmlFor="ai-label-creation"
              className="text-sm font-medium text-foreground"
            >
              Let the AI create new labels
            </Label>
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
              While chatting with a customer, the AI always applies the
              labels below that have an AI hint. Turn this on and it can also
              create a new label when none of them fits. Turn it off and it
              only uses the labels you have already made.
            </p>
          </div>
        </div>
        {data.canManage ? (
          <Switch
            id="ai-label-creation"
            checked={data.aiLabelCreationEnabled}
            onCheckedChange={handleToggleAiCreation}
            disabled={isSavingSetting}
            aria-label="Let the AI create new labels"
          />
        ) : (
          <span className="shrink-0 text-sm text-muted-foreground">
            {data.aiLabelCreationEnabled ? "On" : "Off"}
          </span>
        )}
      </div>

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Label</TableHead>
              <TableHead>AI hint</TableHead>
              {data.canManage && (
                <TableHead className="w-32 text-right">Actions</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.labels.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={data.canManage ? 3 : 2}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  <Tag className="mx-auto mb-2 size-6 opacity-50" />
                  No labels yet.
                </TableCell>
              </TableRow>
            ) : (
              data.labels.map((label) => (
                <TableRow key={label.id}>
                  <TableCell>
                    <Badge
                      variant="secondary"
                      className="border-0 font-medium"
                      style={{
                        backgroundColor: `${label.color}1A`,
                        color: label.color,
                      }}
                    >
                      <span
                        className="mr-1.5 inline-block size-2 rounded-full"
                        style={{ backgroundColor: label.color }}
                      />
                      {label.name}
                    </Badge>
                    {label.createdByAi && (
                      <Badge
                        variant="outline"
                        className="ml-2 font-normal text-muted-foreground"
                      >
                        <Sparkles className="mr-1 size-3" aria-hidden />
                        {label.needsReview ? "AI-created · not reviewed" : "AI-created"}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-md text-sm text-muted-foreground">
                    {label.aiHint || "—"}
                  </TableCell>
                  {data.canManage && (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {label.needsReview && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Mark AI-created label as reviewed"
                            title="Mark as reviewed"
                            disabled={approvingId === label.id}
                            onClick={() => void handleApprove(label)}
                          >
                            {approvingId === label.id ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <Check className="size-4" />
                            )}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Edit label"
                          onClick={() => {
                            setEditing(label);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete label"
                          onClick={() => setDeleteTarget(label)}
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

      <LabelDialog
        teamId={data.teamId}
        label={editing}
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
            <AlertDialogTitle>Delete label?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{deleteTarget?.name}&quot; will be removed and no longer
              available to apply to conversations.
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
