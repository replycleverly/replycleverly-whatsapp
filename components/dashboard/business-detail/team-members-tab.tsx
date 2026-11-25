"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  Building2,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { AssignTeamsDialog } from "@/components/dashboard/business-detail/assign-teams-dialog";
import { EditMemberAccessDialog } from "@/components/dashboard/business-detail/edit-member-access-dialog";
import { AddTeamMemberDialog } from "@/components/dashboard/business-detail/add-team-member-dialog";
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  removeOrgMember,
  removeTeamMember,
  resetMemberPasswordAction,
  setMemberActiveAction,
  setTeamMemberAdmin,
} from "@/lib/business/team-detail/actions";
import type { PermissionModule } from "@/lib/business/team-detail/permission-catalog";
import type { TeamMemberRow } from "@/lib/business/team-detail/types";

/** Server-driven search + filter + pagination state (Settings → Members). */
export type TeamMembersQueryState = {
  search: string;
  /** 1-based page number. */
  page: number;
  pageSize: number;
  /** Total members matching the search across all pages. */
  total: number;
  /** User-level filter ("" = all levels). */
  userLevel: "" | "ORG" | "TEAM";
  /** Team filter ("" = all teams); only meaningful with userLevel TEAM. */
  filterTeamId: string;
};

export type TeamMembersQueryChange = {
  search: string;
  page: number;
  userLevel: "" | "ORG" | "TEAM";
  filterTeamId: string;
};

type TeamMembersTabProps = {
  teamId: string;
  members: TeamMemberRow[];
  canEdit: boolean;
  /** Adding members requires the dedicated org-scoped members.manage slug. */
  canAddMembers?: boolean;
  canAssignTeamAdmin: boolean;
  onMembersChange?: () => void;
  /** Org teams for the level filter and the edit dialog's team selector. */
  teams?: Array<{ id: string; name: string }>;
  /** Module matrix for the add/edit dialogs (from permission_slugs). */
  permissionCatalog?: PermissionModule[];
  /** Org-level viewers see the whole org and the level/team filters. */
  viewerIsOrgLevel?: boolean;
  /**
   * When provided, the tab renders search/filter controls and a pagination
   * footer and reports changes via onQueryChange (the parent refetches
   * server-side). Omitted on the business-detail tab (full team roster).
   */
  query?: TeamMembersQueryState;
  onQueryChange?: (next: TeamMembersQueryChange) => void;
};

function accessTypeOf(member: TeamMemberRow): string {
  if (member.isOwner) return "Owner";
  if (member.isAdmin) return "Admin";
  if (member.isLiveAgent) return "Live Agent";
  return "Custom";
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

const SEARCH_DEBOUNCE_MS = 400;

export function TeamMembersTab({
  teamId,
  members: initialMembers,
  canEdit,
  canAddMembers = false,
  canAssignTeamAdmin,
  onMembersChange,
  teams = [],
  permissionCatalog = [],
  viewerIsOrgLevel = false,
  query,
  onQueryChange,
}: TeamMembersTabProps) {
  const [members, setMembers] = useState(initialMembers);
  const [editTarget, setEditTarget] = useState<TeamMemberRow | null>(null);
  const [assignTarget, setAssignTarget] = useState<TeamMemberRow | null>(null);
  // Two different removals share one confirm dialog: "team" drops this
  // business's assignment row, "org" ends their membership of the account
  // entirely. The list is org-wide, so the row itself cannot imply which.
  const [removeTarget, setRemoveTarget] = useState<{
    member: TeamMemberRow;
    scope: "team" | "org";
  } | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);
  const [searchInput, setSearchInput] = useState(query?.search ?? "");
  const [isPending, startTransition] = useTransition();
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setMembers(initialMembers);
  }, [initialMembers]);

  function emitQuery(partial: Partial<TeamMembersQueryChange>) {
    if (!query || !onQueryChange) return;
    onQueryChange({
      search: query.search,
      page: 1,
      userLevel: query.userLevel,
      filterTeamId: query.filterTeamId,
      ...partial,
    });
  }

  function handleSearchChange(value: string) {
    setSearchInput(value);
    if (!query || !onQueryChange) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      emitQuery({ search: value.trim() });
    }, SEARCH_DEBOUNCE_MS);
  }

  useEffect(() => {
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  function runAction(fn: () => Promise<{ success?: string; error?: string }>) {
    startTransition(async () => {
      const result = await fn();
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Done.");
      onMembersChange?.();
    });
  }

  function handleToggleAdmin(member: TeamMemberRow) {
    startTransition(async () => {
      const result = await setTeamMemberAdmin(teamId, member.id, !member.isAdmin);
      if (result.error) {
        toast.error(result.error);
        return;
      }

      setMembers((current) =>
        current.map((row) =>
          row.id === member.id ? { ...row, isAdmin: !member.isAdmin } : row,
        ),
      );
      toast.success(result.success ?? "Admin status updated.");
      onMembersChange?.();
    });
  }

  function handleToggleActive(member: TeamMemberRow) {
    const label = member.displayName ?? member.email;
    const toggle = () =>
      runAction(() => setMemberActiveAction(teamId, member.id, !member.isActive));

    if (!member.isActive) {
      toggle();
      return;
    }

    setConfirm({
      title: "Disable member?",
      description: `${label} will be signed out and blocked from logging in to ReplyCleverly until re-enabled.`,
      confirmLabel: "Disable",
      destructive: true,
      action: toggle,
    });
  }

  function handleResetPassword(member: TeamMemberRow) {
    setConfirm({
      title: "Send password reset?",
      description: `A password reset email will be sent to ${member.email}.`,
      confirmLabel: "Send email",
      action: () => runAction(() => resetMemberPasswordAction(teamId, member.id)),
    });
  }

  function handleRemove(member: TeamMemberRow, scope: "team" | "org") {
    startTransition(async () => {
      const result =
        scope === "org"
          ? await removeOrgMember(teamId, member.id)
          : await removeTeamMember(teamId, member.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }

      // Removing from ONE business leaves the member in the organization, so
      // the org-wide list keeps their row — only their teams changed, and the
      // refetch below brings the new Scope value.
      if (scope === "org") {
        setMembers((current) => current.filter((row) => row.id !== member.id));
      }
      toast.success(result.success ?? "Member removed.");
      setRemoveTarget(null);
      onMembersChange?.();
    });
  }

  const currentTeamName =
    teams.find((team) => team.id === teamId)?.name ?? "this business";

  const showPagination = Boolean(query && onQueryChange);
  const totalPages = query ? Math.max(Math.ceil(query.total / query.pageSize), 1) : 1;
  const rangeStart = query ? (query.page - 1) * query.pageSize + 1 : 1;
  const rangeEnd = query
    ? Math.min(query.page * query.pageSize, query.total)
    : members.length;

  return (
    <TooltipProvider delayDuration={300}>
      <Card className="dashboard-card">
        <CardHeader className="flex flex-col gap-4 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="font-display text-lg font-bold text-foreground">
              Team members
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Add people to this business and choose what they can access.
            </CardDescription>
          </div>
          {canAddMembers ? (
            <AddTeamMemberDialog
              teamId={teamId}
              canAssignTeamAdmin={canAssignTeamAdmin}
              teams={teams}
              permissionCatalog={permissionCatalog}
              onMemberAdded={onMembersChange}
            />
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {showPagination ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={searchInput}
                  onChange={(event) => handleSearchChange(event.target.value)}
                  placeholder="Search by name or email…"
                  className="rounded-[10px] border-border pl-9"
                  aria-label="Search members"
                />
              </div>
              {/* Level/team filters only make sense for org-level viewers;
                  team-level users are already locked to their own team. */}
              {viewerIsOrgLevel && query ? (
                <div className="flex items-center gap-2">
                  <Select
                    value={query.userLevel || "all"}
                    onValueChange={(value) =>
                      emitQuery({
                        userLevel:
                          value === "all" ? "" : (value as "ORG" | "TEAM"),
                        // The team filter only applies to team-level members.
                        filterTeamId:
                          value === "TEAM" ? query.filterTeamId : "",
                      })
                    }
                    disabled={isPending}
                  >
                    <SelectTrigger
                      className="w-44 rounded-[10px] border-border"
                      aria-label="Filter by user level"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-[12px] border-border">
                      <SelectItem value="all">All levels</SelectItem>
                      <SelectItem value="ORG">Organization level</SelectItem>
                      <SelectItem value="TEAM">Team level</SelectItem>
                    </SelectContent>
                  </Select>
                  {query.userLevel === "TEAM" ? (
                    <Select
                      value={query.filterTeamId || "all"}
                      onValueChange={(value) =>
                        emitQuery({
                          filterTeamId: value === "all" ? "" : value,
                        })
                      }
                      disabled={isPending}
                    >
                      <SelectTrigger
                        className="w-44 rounded-[10px] border-border"
                        aria-label="Filter by team"
                      >
                        <SelectValue placeholder="All teams" />
                      </SelectTrigger>
                      <SelectContent className="rounded-[12px] border-border">
                        <SelectItem value="all">All teams</SelectItem>
                        {teams.map((team) => (
                          <SelectItem key={team.id} value={team.id}>
                            {team.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {members.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-[16px] border border-dashed border-border bg-surface-hover/40 px-6 py-12 text-center">
              <Users className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium text-foreground">
                {query?.search ? "No members found" : "No team members yet"}
              </p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {query?.search
                  ? `No members match "${query.search}".`
                  : "Add team members to grant access to this business."}
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-[16px] border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="font-semibold text-foreground">
                      Member
                    </TableHead>
                    <TableHead className="hidden font-semibold text-foreground sm:table-cell">
                      Access type
                    </TableHead>
                    <TableHead className="hidden font-semibold text-foreground md:table-cell">
                      Scope
                    </TableHead>
                    <TableHead className="font-semibold text-foreground">
                      Status
                    </TableHead>
                    <TableHead className="hidden font-semibold text-foreground lg:table-cell">
                      Created
                    </TableHead>
                    <TableHead className="hidden font-semibold text-foreground lg:table-cell">
                      Last updated
                    </TableHead>
                    {canEdit ? (
                      <TableHead className="w-[1%] text-right font-semibold text-foreground">
                        Actions
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((member) => (
                    <TableRow
                      key={member.id}
                      className="border-border hover:bg-surface-hover/40"
                    >
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <span className="flex items-center gap-1.5 font-medium text-foreground">
                            {member.displayName ?? "Unnamed member"}
                            {member.isSelf ? (
                              <Badge
                                variant="secondary"
                                className="text-[10px]"
                              >
                                You
                              </Badge>
                            ) : null}
                            {member.isOwner ? (
                              <Badge
                                variant="outline"
                                className="border-amber-300 text-[10px] text-amber-700 dark:border-amber-500/40 dark:text-amber-300"
                              >
                                Owner
                              </Badge>
                            ) : member.isAdmin ? (
                              <Badge
                                variant="outline"
                                className="gap-1 border-primary/40 text-[10px] text-primary"
                              >
                                <ShieldCheck className="size-3" aria-hidden />
                                Admin
                              </Badge>
                            ) : null}
                          </span>
                          <span className="text-sm text-muted-foreground">
                            {member.email}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <Badge
                          variant="outline"
                          className="rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
                        >
                          {accessTypeOf(member)}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                        {member.userLevel === "ORG"
                          ? "Organization"
                          : member.teams.length > 0
                            ? member.teams.map((team) => team.name).join(", ")
                            : "No team"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={
                            member.isActive
                              ? "border-0 bg-green-100 text-green-700"
                              : "border-0 bg-red-100 text-red-700"
                          }
                        >
                          {member.isActive ? "Active" : "Disabled"}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                        {formatDate(member.createdAt)}
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                        {formatDate(member.updatedAt)}
                      </TableCell>
                      {canEdit ? (
                        <TableCell className="text-right">
                          {member.canEdit ||
                          member.canRemove ||
                          member.canRemoveFromOrg ||
                          member.canToggleAdmin ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="rounded-[8px] text-muted-foreground hover:text-foreground"
                                  aria-label={`Actions for ${member.displayName ?? member.email}`}
                                >
                                  <MoreHorizontal
                                    className="size-4"
                                    aria-hidden
                                  />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent
                                align="end"
                                className="rounded-[12px] border-border"
                              >
                                {member.canEdit ? (
                                  <>
                                    <DropdownMenuItem
                                      onClick={() => setEditTarget(member)}
                                      className="cursor-pointer"
                                      disabled={isPending}
                                    >
                                      <Pencil className="size-4" aria-hidden />
                                      Edit member
                                    </DropdownMenuItem>
                                    {member.userLevel === "TEAM" ? (
                                      <DropdownMenuItem
                                        onClick={() => setAssignTarget(member)}
                                        className="cursor-pointer"
                                        disabled={isPending}
                                      >
                                        <Building2
                                          className="size-4"
                                          aria-hidden
                                        />
                                        Assign teams
                                      </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuItem
                                      onClick={() => handleToggleActive(member)}
                                      className="cursor-pointer"
                                      disabled={isPending}
                                    >
                                      <Power className="size-4" aria-hidden />
                                      {member.isActive
                                        ? "Disable member"
                                        : "Enable member"}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => handleResetPassword(member)}
                                      className="cursor-pointer"
                                      disabled={isPending}
                                    >
                                      <KeyRound className="size-4" aria-hidden />
                                      Reset password
                                    </DropdownMenuItem>
                                  </>
                                ) : null}
                                {member.canToggleAdmin ? (
                                  <DropdownMenuItem
                                    onClick={() => handleToggleAdmin(member)}
                                    className="cursor-pointer"
                                    disabled={isPending}
                                  >
                                    <ShieldCheck className="size-4" aria-hidden />
                                    {member.isAdmin
                                      ? "Remove admin"
                                      : "Make admin"}
                                  </DropdownMenuItem>
                                ) : null}
                                {member.canEdit || member.canRemoveFromOrg ? (
                                  <>
                                    {member.canEdit || member.canToggleAdmin ? (
                                      <DropdownMenuSeparator />
                                    ) : null}
                                    {/* Per-business removal. ORG-level members
                                        hold no assignment row anywhere, so the
                                        action does not exist for them. */}
                                    {member.canEdit &&
                                    member.userLevel === "TEAM" ? (
                                      member.canRemove ? (
                                        <DropdownMenuItem
                                          onClick={() =>
                                            setRemoveTarget({
                                              member,
                                              scope: "team",
                                            })
                                          }
                                          className="cursor-pointer"
                                        >
                                          <Building2
                                            className="size-4"
                                            aria-hidden
                                          />
                                          Remove from this business
                                        </DropdownMenuItem>
                                      ) : (
                                        // A disabled item emits no pointer
                                        // events — the trigger goes on a
                                        // wrapper, and the reason matches what
                                        // the server answers a direct call.
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <span className="block">
                                              <DropdownMenuItem
                                                disabled
                                                className="text-muted-foreground"
                                              >
                                                <Building2
                                                  className="size-4"
                                                  aria-hidden
                                                />
                                                Remove from this business
                                              </DropdownMenuItem>
                                            </span>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            {member.displayName ?? member.email}{" "}
                                            is not a member of {currentTeamName}
                                            .
                                          </TooltipContent>
                                        </Tooltip>
                                      )
                                    ) : null}
                                    {member.canRemoveFromOrg ? (
                                      <DropdownMenuItem
                                        onClick={() =>
                                          setRemoveTarget({
                                            member,
                                            scope: "org",
                                          })
                                        }
                                        className="cursor-pointer text-destructive focus:text-destructive"
                                      >
                                        <Trash2 className="size-4" aria-hidden />
                                        Remove member
                                      </DropdownMenuItem>
                                    ) : null}
                                  </>
                                ) : null}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex text-content-dim">
                                  <MoreHorizontal
                                    className="size-4"
                                    aria-hidden
                                  />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                You cannot manage this member
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {showPagination && query && query.total > 0 ? (
            <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
              <p className="text-sm text-muted-foreground">
                Showing {rangeStart}–{rangeEnd} of {query.total}{" "}
                {query.total === 1 ? "member" : "members"}
              </p>
              {totalPages > 1 ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-[10px] border-border"
                    disabled={query.page <= 1 || isPending}
                    onClick={() => emitQuery({ page: query.page - 1 })}
                  >
                    Previous
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    Page {query.page} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-[10px] border-border"
                    disabled={query.page >= totalPages || isPending}
                    onClick={() => emitQuery({ page: query.page + 1 })}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <EditMemberAccessDialog
        teamId={teamId}
        member={editTarget}
        open={editTarget !== null}
        onOpenChange={(open) => !open && setEditTarget(null)}
        permissionCatalog={permissionCatalog}
        onUpdated={() => onMembersChange?.()}
      />

      <AssignTeamsDialog
        teamId={teamId}
        member={assignTarget}
        open={assignTarget !== null}
        onOpenChange={(open) => !open && setAssignTarget(null)}
        teams={teams}
        onUpdated={() => onMembersChange?.()}
      />

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              {confirm?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {confirm?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[10px] border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                confirm?.action();
                setConfirm(null);
              }}
              className={
                confirm?.destructive
                  ? "rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
                  : "rounded-[10px] dashboard-btn-primary"
              }
            >
              {confirm?.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={removeTarget !== null}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              {removeTarget?.scope === "org"
                ? "Remove member?"
                : "Remove from this business?"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {removeTarget?.scope === "org" ? (
                <>
                  This permanently removes{" "}
                  <strong>
                    {removeTarget.member.displayName ??
                      removeTarget.member.email}
                  </strong>{" "}
                  from every business in your account. Their login is deleted,
                  any live-agent duty ends, and chats they were handling go back
                  to the queue. This cannot be undone — you would have to invite
                  them again from scratch.
                </>
              ) : (
                <>
                  <strong>
                    {removeTarget?.member.displayName ??
                      removeTarget?.member.email}
                  </strong>{" "}
                  loses access to {currentTeamName} and stops taking its chats.
                  Chats they were handling here go back to the queue. They keep
                  their login and any other business they work on.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[10px] border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                removeTarget &&
                handleRemove(removeTarget.member, removeTarget.scope)
              }
              disabled={isPending}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Removing…
                </>
              ) : removeTarget?.scope === "org" ? (
                "Remove member"
              ) : (
                "Remove"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}
