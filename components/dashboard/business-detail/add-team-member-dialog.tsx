"use client";

import { useMemo, useState, useTransition } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PermissionMatrix } from "@/components/dashboard/business-detail/permission-matrix";
import { addTeamMemberWithAccess } from "@/lib/business/team-detail/actions";
import type { PermissionModule } from "@/lib/business/team-detail/permission-catalog";
import type { TeamMemberAccessType } from "@/lib/business/team-detail/schemas";

type AddTeamMemberDialogProps = {
  teamId: string;
  canAssignTeamAdmin: boolean;
  /** Org teams for the team assignment picker (Custom + Team level). */
  teams?: Array<{ id: string; name: string }>;
  /** Module matrix, data-driven from permission_slugs. */
  permissionCatalog?: PermissionModule[];
  onMemberAdded?: () => void;
};

const ACCESS_TYPES: { value: TeamMemberAccessType; label: string; hint: string }[] =
  [
    {
      value: "Admin",
      label: "Admin",
      hint: "Full access to every module. Permissions are granted automatically.",
    },
    {
      value: "Live Agent",
      label: "Live Agent",
      hint: "Pick the modules this agent can access. They appear on the Live Agents page.",
    },
    {
      value: "Custom",
      label: "Custom",
      hint: "Pick exactly which modules this member can read or edit.",
    },
  ];

export function AddTeamMemberDialog({
  teamId,
  canAssignTeamAdmin,
  teams = [],
  permissionCatalog = [],
  onMemberAdded,
}: AddTeamMemberDialogProps) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [accessType, setAccessType] = useState<TeamMemberAccessType>("Custom");
  // Account scope for Custom members; Admin ⇒ ORG, Live Agent ⇒ TEAM.
  const [userLevel, setUserLevel] = useState<"ORG" | "TEAM">("TEAM");
  // Granted catalog slugs (read + edit).
  const [granted, setGranted] = useState<Set<string>>(new Set());

  const isAdmin = accessType === "Admin";
  const showMatrix = accessType === "Live Agent" || accessType === "Custom";
  // Team-level members are created on the currently selected business; team
  // access is managed afterwards via the Assign teams dialog.
  const currentTeamName =
    teams.find((team) => team.id === teamId)?.name ?? "the current business";

  const activeHint = useMemo(
    () => ACCESS_TYPES.find((option) => option.value === accessType)?.hint ?? "",
    [accessType],
  );

  function resetForm() {
    setFirstName("");
    setLastName("");
    setEmail("");
    setAccessType("Custom");
    setUserLevel("TEAM");
    setGranted(new Set());
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      resetForm();
    }
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    startTransition(async () => {
      const result = await addTeamMemberWithAccess(teamId, {
        firstName,
        lastName,
        email,
        accessType,
        permissionSlugs: isAdmin ? [] : [...granted],
        // Only Custom members choose their scope; Admin ⇒ ORG and
        // Live Agent ⇒ TEAM are enforced server-side. Team-level members are
        // created on the current business (empty teamIds = server fallback).
        userLevel: accessType === "Custom" ? userLevel : undefined,
        teamIds: [],
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Team member added.");
      resetForm();
      setOpen(false);
      onMemberAdded?.();
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button className="h-10 gap-1.5 rounded-[10px] dashboard-btn-primary">
          <Plus className="size-4" aria-hidden />
          Add team member
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[20px] border-border sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Add team member
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            ReplyCleverly emails the new member a link to verify their account
            and set their own password.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="tm-first-name">First name</Label>
              <Input
                id="tm-first-name"
                required
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                disabled={isPending}
                className="rounded-[10px] border-border"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tm-last-name">Last name</Label>
              <Input
                id="tm-last-name"
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                disabled={isPending}
                className="rounded-[10px] border-border"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="tm-email">Email</Label>
            <Input
              id="tm-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tm-access-type">Role</Label>
            <Select
              value={accessType}
              onValueChange={(value) =>
                setAccessType(value as TeamMemberAccessType)
              }
              disabled={isPending}
            >
              <SelectTrigger
                id="tm-access-type"
                className="rounded-[10px] border-border"
              >
                <SelectValue placeholder="Select access type" />
              </SelectTrigger>
              <SelectContent className="rounded-[12px] border-border">
                {ACCESS_TYPES.filter(
                  (option) => option.value !== "Admin" || canAssignTeamAdmin,
                ).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{activeHint}</p>
          </div>

          {accessType === "Custom" ? (
            <div className="space-y-2">
              <Label htmlFor="tm-user-level">User level</Label>
              <Select
                value={userLevel}
                onValueChange={(value) =>
                  setUserLevel(value as "ORG" | "TEAM")
                }
                disabled={isPending}
              >
                <SelectTrigger
                  id="tm-user-level"
                  className="rounded-[10px] border-border"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-[12px] border-border">
                  <SelectItem value="ORG">Organization level</SelectItem>
                  <SelectItem value="TEAM">Team level</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {userLevel === "ORG"
                  ? "Operates across every business in the organization."
                  : `The user will be assigned to ${currentTeamName}. You can manage the team access once the user has been created.`}
              </p>
            </div>
          ) : null}

          {accessType === "Live Agent" ? (
            <p className="text-xs text-muted-foreground">
              The user will be assigned to {currentTeamName}. You can manage
              the team access once the user has been created.
            </p>
          ) : null}

          {(showMatrix || isAdmin) && (
            <PermissionMatrix
              catalog={permissionCatalog}
              granted={granted}
              onChange={setGranted}
              disabled={isPending}
              allGranted={isAdmin}
              // Org-only modules (e.g. Member Management) can't be granted to
              // TEAM-level members.
              includeOrgOnly={
                isAdmin || (accessType === "Custom" && userLevel === "ORG")
              }
            />
          )}

          {isAdmin ? (
            <p className="text-xs text-muted-foreground">
              Admins are organization-level and granted full access to every
              module.
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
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
                  Adding…
                </>
              ) : (
                "Add team member"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
