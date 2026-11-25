"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updateTeamMember } from "@/lib/business/team-detail/actions";
import { updateMemberSchema } from "@/lib/business/team-detail/schemas";
import type { TeamMemberRow } from "@/lib/business/team-detail/types";

// Radix Select items can't have an empty value; this sentinel maps to
// "no role assigned" (role_id null on the membership row).
const NO_ROLE = "none";

type EditMemberDialogProps = {
  teamId: string;
  member: TeamMemberRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roleOptions: Array<{ id: string; name: string }>;
  onUpdated: (
    memberId: string,
    updates: {
      displayName: string;
      roleId: string | null;
      isActive: boolean;
    },
  ) => void;
};

export function EditMemberDialog({
  teamId,
  member,
  open,
  onOpenChange,
  roleOptions,
  onUpdated,
}: EditMemberDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState({
    displayName: "",
    roleId: "",
  });

  useEffect(() => {
    if (!member || !open) {
      return;
    }

    setForm({
      displayName: member.displayName ?? "",
      roleId: member.roleId ?? NO_ROLE,
    });
  }, [member, open]);

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member) {
      return;
    }

    const parsed = updateMemberSchema.safeParse({
      displayName: form.displayName,
      roleId: form.roleId === NO_ROLE ? null : form.roleId || null,
      // Enable/disable is a separate explicit action; editing must not flip it.
      isActive: member.isActive,
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Invalid input.");
      return;
    }

    startTransition(async () => {
      const result = await updateTeamMember(teamId, member.id, parsed.data);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      onUpdated(member.id, {
        displayName: parsed.data.displayName,
        roleId: parsed.data.roleId ?? null,
        isActive: parsed.data.isActive,
      });
      toast.success(result.success ?? "Member updated.");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] border-border sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Edit team member
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Update display name and role for{" "}
            <span className="font-medium text-foreground">{member?.email}</span>.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-member-email">Email</Label>
            <Input
              id="edit-member-email"
              type="email"
              value={member?.email ?? ""}
              disabled
              className="rounded-[10px] border-border bg-surface-hover/60"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-member-display-name">Display name</Label>
            <Input
              id="edit-member-display-name"
              required
              value={form.displayName}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  displayName: event.target.value,
                }))
              }
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-member-role">Role</Label>
            <Select
              value={form.roleId || NO_ROLE}
              onValueChange={(value) =>
                setForm((current) => ({ ...current, roleId: value }))
              }
              disabled={isPending}
            >
              <SelectTrigger
                id="edit-member-role"
                className="rounded-[10px] border-border"
              >
                <SelectValue placeholder="Select a role" />
              </SelectTrigger>
              <SelectContent className="rounded-[12px] border-border">
                <SelectItem value={NO_ROLE}>
                  No role — no team permissions
                </SelectItem>
                {roleOptions.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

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
