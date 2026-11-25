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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PermissionMatrix } from "@/components/dashboard/business-detail/permission-matrix";
import {
  fetchMemberAccess,
  updateMemberAccess,
} from "@/lib/business/team-detail/actions";
import type { PermissionModule } from "@/lib/business/team-detail/permission-catalog";
import type { TeamMemberRow } from "@/lib/business/team-detail/types";

type EditMemberAccessDialogProps = {
  teamId: string;
  member: TeamMemberRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Module matrix, data-driven from permission_slugs. */
  permissionCatalog: PermissionModule[];
  /** Called after a successful save so the parent refetches. */
  onUpdated: () => void;
};

/**
 * Full access editor for Settings → Members: display name, role
 * (admin/member — org owner only), account scope (admins are always
 * organization-level), home team and the permission grant matrix.
 */
export function EditMemberAccessDialog({
  teamId,
  member,
  open,
  onOpenChange,
  permissionCatalog,
  onUpdated,
}: EditMemberAccessDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [isLoading, setIsLoading] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [userLevel, setUserLevel] = useState<"ORG" | "TEAM">("TEAM");
  const [orgLevelAgent, setOrgLevelAgent] = useState(false);
  const [granted, setGranted] = useState<Set<string>>(new Set());

  const isAdminRole = role === "admin";
  const canChangeRole = Boolean(member?.canToggleAdmin);

  useEffect(() => {
    if (!member || !open) {
      return;
    }

    setDisplayName(member.displayName ?? "");
    setRole(member.isAdmin ? "admin" : "member");
    setUserLevel(member.userLevel);
    setOrgLevelAgent(false);
    setGranted(new Set());
    setIsLoading(true);

    let cancelled = false;
    void fetchMemberAccess(teamId, member.id).then((result) => {
      if (cancelled) return;
      if ("data" in result) {
        setRole(result.data.role);
        setUserLevel(result.data.userLevel);
        setOrgLevelAgent(result.data.userLevel === "ORG" && result.data.isAgent);
        setGranted(new Set(result.data.permissionSlugs));
      } else {
        toast.error(result.error);
      }
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [member, open, teamId]);

  function handleRoleChange(next: "admin" | "member") {
    setRole(next);
    // Admins are always organization-level.
    if (next === "admin") {
      setUserLevel("ORG");
    }
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member) {
      return;
    }

    const effectiveLevel = isAdminRole ? "ORG" : userLevel;

    startTransition(async () => {
      const result = await updateMemberAccess(teamId, member.id, {
        displayName,
        role,
        userLevel: effectiveLevel,
        orgLevelAgent: effectiveLevel === "ORG" ? orgLevelAgent : false,
        permissionSlugs: isAdminRole ? [] : [...granted],
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Member updated.");
      onOpenChange(false);
      onUpdated();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[20px] border-border sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Edit team member
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Update the name, role, scope and permissions for{" "}
            <span className="font-medium text-foreground">{member?.email}</span>
            .
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ema-email">Email</Label>
            <Input
              id="ema-email"
              type="email"
              value={member?.email ?? ""}
              disabled
              className="rounded-[10px] border-border bg-surface-hover/60"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ema-display-name">Display name</Label>
            <Input
              id="ema-display-name"
              required
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ema-role">Role</Label>
              <Select
                value={role}
                onValueChange={(value) =>
                  handleRoleChange(value as "admin" | "member")
                }
                disabled={isPending || isLoading || !canChangeRole}
              >
                <SelectTrigger
                  id="ema-role"
                  className="rounded-[10px] border-border"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-[12px] border-border">
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
              {!canChangeRole ? (
                <p className="text-xs text-muted-foreground">
                  Only the organization owner can change roles.
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="ema-user-level">User level</Label>
              <Select
                value={isAdminRole ? "ORG" : userLevel}
                onValueChange={(value) =>
                  setUserLevel(value as "ORG" | "TEAM")
                }
                disabled={isPending || isLoading || isAdminRole}
              >
                <SelectTrigger
                  id="ema-user-level"
                  className="rounded-[10px] border-border"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-[12px] border-border">
                  <SelectItem value="ORG">Organization level</SelectItem>
                  <SelectItem value="TEAM">Team level</SelectItem>
                </SelectContent>
              </Select>
              {isAdminRole ? (
                <p className="text-xs text-muted-foreground">
                  Admins are always organization-level.
                </p>
              ) : null}
            </div>
          </div>

          {!isAdminRole && userLevel === "TEAM" ? (
            <p className="rounded-[12px] border border-border px-3 py-2.5 text-xs text-muted-foreground">
              Team access and live-agent duty are managed via{" "}
              <span className="font-medium text-foreground">
                Assign teams
              </span>{" "}
              in the member&apos;s actions menu.
            </p>
          ) : null}

          {!isAdminRole && userLevel === "ORG" ? (
            <label className="flex cursor-pointer items-center gap-2 rounded-[12px] border border-border px-3 py-2.5 text-sm text-foreground">
              <Checkbox
                checked={orgLevelAgent}
                disabled={isPending || isLoading}
                onCheckedChange={(checked) =>
                  setOrgLevelAgent(checked === true)
                }
                aria-label="Live agent for every business"
              />
              <span>
                Live agent
                <span className="block text-xs text-muted-foreground">
                  Takes chats for every business in the organization.
                </span>
              </span>
            </label>
          ) : null}

          {isLoading ? (
            <Skeleton className="h-40 w-full rounded-[12px]" />
          ) : isAdminRole ? (
            <p className="text-xs text-muted-foreground">
              Admins are granted full access to every module.
            </p>
          ) : (
            <PermissionMatrix
              catalog={permissionCatalog}
              granted={granted}
              onChange={setGranted}
              disabled={isPending}
              // Org-only modules (e.g. Member Management) can't be granted to
              // TEAM-level members.
              includeOrgOnly={userLevel === "ORG"}
            />
          )}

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
              disabled={isPending || isLoading}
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
