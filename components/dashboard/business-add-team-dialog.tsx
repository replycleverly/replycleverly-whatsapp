"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { createBusinessTeam } from "@/lib/business/actions";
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const initialState: BusinessMutationResult = {};

const PLAN_LIMIT_TOOLTIP =
  "Your current plan has reached the maximum number of vendor clients. Upgrade your plan to add more.";

type BusinessAddTeamDialogProps = {
  canCreateTeam: boolean;
  canAddVendorClient: boolean;
  isVendorClientLimitReached: boolean;
};

export function BusinessAddTeamDialog({
  canCreateTeam,
  canAddVendorClient,
  isVendorClientLimitReached,
}: BusinessAddTeamDialogProps) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    createBusinessTeam,
    initialState,
  );

  const isAddDisabled = !canAddVendorClient;
  const showPlanLimitTooltip = isVendorClientLimitReached && isAddDisabled;

  useEffect(() => {
    if (state.success) {
      toast.success(state.success);
      setOpen(false);
    }
  }, [state.success]);

  if (!canCreateTeam) {
    return null;
  }

  const addButton = (
    <Button
      className="h-10 rounded-[10px] dashboard-btn-primary disabled:pointer-events-none disabled:opacity-50"
      aria-label="Add business"
      disabled={isAddDisabled}
    >
      <Plus className="size-4" aria-hidden />
      Add business
    </Button>
  );

  const trigger = showPlanLimitTooltip ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-not-allowed">{addButton}</span>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        className="max-w-xs text-center"
        sideOffset={8}
      >
        {PLAN_LIMIT_TOOLTIP}
      </TooltipContent>
    </Tooltip>
  ) : (
    addButton
  );

  return (
    <TooltipProvider delayDuration={200}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (isAddDisabled) {
            return;
          }
          setOpen(next);
        }}
      >
        <DialogTrigger asChild disabled={isAddDisabled}>
          {trigger}
        </DialogTrigger>
        <DialogContent className="rounded-[20px] border-border sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-lg font-bold text-foreground">
              Add business
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Create a new business unit under your organization.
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
              <Label htmlFor="business-name" className="text-foreground">
                Business name
              </Label>
              <Input
                id="business-name"
                name="name"
                placeholder="e.g. Downtown branch"
                maxLength={120}
                disabled={isPending}
                required
                className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={isPending}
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
                    Creating…
                  </>
                ) : (
                  "Create business"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
