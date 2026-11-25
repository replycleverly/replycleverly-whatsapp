"use client";

import { useEffect, useState, useTransition } from "react";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { COUNTRY_OPTIONS } from "@/lib/business/countries";
import {
  fetchTeamOverviewData,
  updateTeamOverview,
} from "@/lib/business/team-detail/actions";
import type { TeamOverviewData } from "@/lib/business/team-detail/types";

const fieldClassName =
  "h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20";

type EditTeamSheetProps = {
  teamId: string;
  teamName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save so the caller can sync its own state. */
  onSaved?: (teamId: string, name: string) => void;
};

type FormState = {
  name: string;
  description: string;
  website: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  country: string;
};

function toFormState(overview: TeamOverviewData): FormState {
  return {
    name: overview.name,
    description: overview.description ?? "",
    website: overview.website ?? "",
    email: overview.email ?? "",
    phone: overview.phone ?? "",
    address1: overview.address1 ?? "",
    address2: overview.address2 ?? "",
    country: overview.country ?? "",
  };
}

export function EditTeamSheet({
  teamId,
  teamName,
  open,
  onOpenChange,
  onSaved,
}: EditTeamSheetProps) {
  const [form, setForm] = useState<FormState | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Fetch fresh details each time the sheet opens.
  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setForm(null);
    setLoadError(null);
    setSaveError(null);
    fetchTeamOverviewData(teamId)
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setLoadError(result.error);
          return;
        }
        setForm(toFormState(result.overview));
        setCanEdit(result.canEdit);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError("Unable to load business details. Please try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, teamId]);

  function updateField(field: keyof FormState, value: string) {
    setForm((current) =>
      current ? { ...current, [field]: value } : current,
    );
  }

  async function handleCopyTeamId() {
    try {
      await navigator.clipboard.writeText(teamId);
      toast.success("Team ID copied.");
    } catch {
      toast.error("Couldn't copy the team ID. Select and copy it by hand.");
    }
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    setSaveError(null);

    startTransition(async () => {
      const result = await updateTeamOverview(teamId, form);
      if (result.error) {
        setSaveError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Saved.");
      onSaved?.(teamId, form.name);
      onOpenChange(false);
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto border-border sm:max-w-lg">
        <SheetHeader className="border-b border-border p-6 pr-12">
          <SheetTitle className="font-display text-lg font-bold text-foreground">
            {canEdit ? "Edit business" : "Business details"}
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            {canEdit
              ? `Update the identity and contact details of ${teamName}.`
              : `Identity and contact details of ${teamName}.`}
          </SheetDescription>
          <div className="mt-2 flex items-center gap-2 rounded-[10px] border border-border bg-surface-hover/60 py-1 pl-3 pr-1">
            <span className="shrink-0 text-xs font-medium text-muted-foreground">
              Team ID
            </span>
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
              {teamId}
            </code>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleCopyTeamId}
              aria-label="Copy team ID"
              className="shrink-0 rounded-[8px] text-muted-foreground hover:text-foreground"
            >
              <Copy className="size-4" aria-hidden />
            </Button>
          </div>
        </SheetHeader>

        {loadError ? (
          <Alert
            variant="destructive"
            className="m-6 w-auto rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Unable to load business</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : !form ? (
          <div className="flex items-center justify-center py-12">
            <Loader2
              className="size-6 animate-spin text-muted-foreground"
              aria-label="Loading business details"
            />
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="flex flex-1 flex-col"
          >
            <div className="space-y-5 p-6">
            {saveError ? (
              <Alert
                variant="destructive"
                className="rounded-[10px] border-destructive/30 bg-destructive/5"
              >
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-team-name" className="text-foreground">
                  Business name
                </Label>
                <Input
                  id="edit-team-name"
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  disabled={!canEdit || isPending}
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="edit-team-description"
                  className="text-foreground"
                >
                  Business description
                </Label>
                <Textarea
                  id="edit-team-description"
                  value={form.description}
                  onChange={(event) =>
                    updateField("description", event.target.value)
                  }
                  disabled={!canEdit || isPending}
                  rows={3}
                  className="rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-website" className="text-foreground">
                  Business website
                </Label>
                <Input
                  id="edit-team-website"
                  type="url"
                  value={form.website}
                  onChange={(event) =>
                    updateField("website", event.target.value)
                  }
                  disabled={!canEdit || isPending}
                  placeholder="https://"
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-email" className="text-foreground">
                  Business email
                </Label>
                <Input
                  id="edit-team-email"
                  type="email"
                  value={form.email}
                  onChange={(event) => updateField("email", event.target.value)}
                  disabled={!canEdit || isPending}
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-phone" className="text-foreground">
                  Business phone
                </Label>
                <Input
                  id="edit-team-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(event) => updateField("phone", event.target.value)}
                  disabled={!canEdit || isPending}
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-country" className="text-foreground">
                  Business country
                </Label>
                <Select
                  value={form.country || undefined}
                  onValueChange={(value) => updateField("country", value)}
                  disabled={!canEdit || isPending}
                >
                  <SelectTrigger
                    id="edit-team-country"
                    className={`${fieldClassName} w-full data-[size=default]:h-11`}
                  >
                    <SelectValue placeholder="Select a country" />
                  </SelectTrigger>
                  <SelectContent className="rounded-[12px] border-border">
                    {COUNTRY_OPTIONS.map((country) => (
                      <SelectItem key={country.value} value={country.value}>
                        {country.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-address1" className="text-foreground">
                  Business address 1
                </Label>
                <Input
                  id="edit-team-address1"
                  value={form.address1}
                  onChange={(event) =>
                    updateField("address1", event.target.value)
                  }
                  disabled={!canEdit || isPending}
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-team-address2" className="text-foreground">
                  Business address 2
                </Label>
                <Input
                  id="edit-team-address2"
                  value={form.address2}
                  onChange={(event) =>
                    updateField("address2", event.target.value)
                  }
                  disabled={!canEdit || isPending}
                  className={fieldClassName}
                />
              </div>
            </div>
            </div>

            <SheetFooter className="sticky bottom-0 flex-row justify-end gap-2 border-t border-border bg-background p-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
                className="rounded-[10px] border-border"
              >
                {canEdit ? "Cancel" : "Close"}
              </Button>
              {canEdit ? (
                <Button
                  type="submit"
                  disabled={isPending}
                  className="rounded-[10px] dashboard-btn-primary"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Saving…
                    </>
                  ) : (
                    "Save changes"
                  )}
                </Button>
              ) : null}
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
