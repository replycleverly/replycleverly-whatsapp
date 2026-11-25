"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { updateTeamRole } from "@/lib/business/team-detail/actions";
import { updateRoleSchema } from "@/lib/business/team-detail/schemas";
import type { TeamRoleRow } from "@/lib/business/team-detail/types";

type EditRoleDialogProps = {
  teamId: string;
  role: TeamRoleRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (
    roleId: string,
    updates: {
      name: string;
      description: string | null;
      isActive: boolean;
    },
  ) => void;
};

export function EditRoleDialog({
  teamId,
  role,
  open,
  onOpenChange,
  onUpdated,
}: EditRoleDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    if (!role || !open) {
      return;
    }

    setName(role.name);
    setDescription(role.description ?? "");
    setIsActive(role.isActive);
  }, [role, open]);

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!role) {
      return;
    }

    const parsed = updateRoleSchema.safeParse({
      name,
      description,
      isActive,
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Invalid input.");
      return;
    }

    startTransition(async () => {
      const result = await updateTeamRole(teamId, role.id, parsed.data);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      onUpdated(role.id, {
        name: parsed.data.name,
        description: parsed.data.description,
        isActive: parsed.data.isActive,
      });
      toast.success(result.success ?? "Role updated.");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Edit role
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Update the name, description, and status for this role.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-role-name">Role name</Label>
            <Input
              id="edit-role-name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-role-description">Description</Label>
            <Textarea
              id="edit-role-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={isPending}
              rows={3}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="edit-role-active"
              checked={isActive}
              onCheckedChange={(checked) => setIsActive(checked === true)}
              disabled={isPending}
            />
            <Label htmlFor="edit-role-active">Active role</Label>
          </div>

          <p className="text-xs text-muted-foreground">
            The changes will be applied to all the members of this role unless
            he has been added explicitly.
          </p>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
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
