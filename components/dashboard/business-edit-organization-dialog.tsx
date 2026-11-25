"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { updateOrganization } from "@/lib/business/actions";
import type { BusinessMutationResult } from "@/lib/business/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const initialState: BusinessMutationResult = {};

type BusinessEditOrganizationDialogProps = {
  canEditOrganization: boolean;
  orgName: string | null;
  orgDescription: string | null;
};

export function BusinessEditOrganizationDialog({
  canEditOrganization,
  orgName,
  orgDescription,
}: BusinessEditOrganizationDialogProps) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    updateOrganization,
    initialState,
  );

  useEffect(() => {
    if (state.success) {
      toast.success(state.success);
      setOpen(false);
    }
  }, [state.success]);

  if (!canEditOrganization) {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="h-10 rounded-[10px] border-border text-foreground shadow-none hover:bg-surface-hover hover:text-foreground"
        >
          <Pencil className="size-4" aria-hidden />
          Edit organization
        </Button>
      </DialogTrigger>
      <DialogContent className="rounded-[20px] border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-lg font-bold text-foreground">
            Edit organization
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Update your organization name and description.
          </DialogDescription>
        </DialogHeader>
        <form action={formAction} className="space-y-4">
          {state.error ? (
            <Alert
              variant="destructive"
              className="rounded-[10px] border-destructive/30 bg-destructive/5"
            >
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="org-name" className="text-foreground">
              Organization name
            </Label>
            <Input
              id="org-name"
              name="name"
              required
              defaultValue={orgName ?? ""}
              disabled={isPending}
              className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="org-description" className="text-foreground">
              Organization description
            </Label>
            <Textarea
              id="org-description"
              name="description"
              rows={4}
              defaultValue={orgDescription ?? ""}
              disabled={isPending}
              className="rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => setOpen(false)}
              className="rounded-[10px] border-border"
            >
              Cancel
            </Button>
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
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
