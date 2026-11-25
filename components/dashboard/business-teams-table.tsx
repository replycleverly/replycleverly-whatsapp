"use client";

import { useMemo, useState, useTransition } from "react";
import {
  Building2,
  Copy,
  Info,
  Loader2,
  MoreHorizontal,
  Pencil,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { EditTeamSheet } from "@/components/dashboard/business-detail/edit-team-sheet";
import {
  deleteBusinessTeam,
  setBusinessTeamActive,
  setBusinessTeamChannelsEnabled,
} from "@/lib/business/actions";
import type { BusinessTeamRow } from "@/lib/business/types";
import { TEAM_SUSPENDED_BY_ADMIN_MESSAGE } from "@/lib/team/suspension-message";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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

type BusinessTeamsTableProps = {
  initialTeams: BusinessTeamRow[];
  isOrgView: boolean;
};

/** Which flag a confirmation dialog is about to flip, and to what. */
type PendingFlag = {
  kind: "status" | "channels";
  team: BusinessTeamRow;
  next: boolean;
};

const KEEP_ONE_ACTIVE_MESSAGE =
  "Your organization must always keep at least one active business.";

function formatCreatedAt(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/** Info affordance on a column header, explaining what the column controls. */
function ColumnInfo({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`What does ${label} mean?`}
          className="inline-flex items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Info className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-pretty">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

function suspendedBadgeClass(): string {
  return "rounded-[8px] border-destructive/30 bg-destructive/10 font-medium text-destructive";
}

/** Inert style for a flag the tenant can no longer act on. The stored value is
 *  still shown — it is what comes back when the suspension is lifted — but a
 *  live green "Enabled" would promise customers are getting through, and while
 *  the business is suspended nobody is. */
function inertBadgeClass(): string {
  return "rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground";
}

function statusBadgeClass(isActive: boolean): string {
  return isActive
    ? "rounded-[8px] border-success/30 bg-success/10 font-medium text-success"
    : "rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground";
}

function channelsBadgeClass(enabled: boolean): string {
  return enabled
    ? "rounded-[8px] border-success/30 bg-success/10 font-medium text-success"
    : "rounded-[8px] border-destructive/30 bg-destructive/10 font-medium text-destructive";
}

/**
 * A flag rendered as a badge. Clicking it asks for confirmation rather than
 * flipping immediately — both flags have customer-visible consequences, so a
 * mis-click on a toggle switch was too cheap.
 *
 * When `blockedReason` is set the badge stays inert and explains why: that is
 * the "last active business" case, where the flip would break the invariant.
 */
function FlagBadge({
  label,
  className,
  interactive,
  blockedReason,
  onActivate,
}: {
  label: string;
  className: string;
  interactive: boolean;
  blockedReason?: string;
  onActivate: () => void;
}) {
  const badge = (
    <Badge variant="outline" className={className}>
      {label}
    </Badge>
  );

  if (blockedReason) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex cursor-not-allowed">{badge}</span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-pretty">
          {blockedReason}
        </TooltipContent>
      </Tooltip>
    );
  }

  if (!interactive) {
    return badge;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onActivate}
          className="inline-flex rounded-[8px] transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {badge}
        </button>
      </TooltipTrigger>
      <TooltipContent>Click to change</TooltipContent>
    </Tooltip>
  );
}

function BusinessTeamsEmptyState({ isOrgView }: { isOrgView: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-[16px] border border-dashed border-border bg-surface-hover/50 px-6 py-14 text-center">
      <Building2 className="size-10 text-muted-foreground" aria-hidden />
      <div>
        <p className="font-display text-base font-bold text-foreground">
          No businesses yet
        </p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          {isOrgView
            ? "Add a business to represent a branch or unit in your organization."
            : "Your team business record will appear here once configured."}
        </p>
      </div>
    </div>
  );
}

function DeleteTeamDialog({
  team,
  open,
  onOpenChange,
  onDeleted,
}: {
  team: BusinessTeamRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (teamId: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [confirmName, setConfirmName] = useState("");

  const isConfirmed = confirmName.trim() === team.name;

  function handleDelete() {
    if (!isConfirmed) {
      return;
    }
    startTransition(async () => {
      const result = await deleteBusinessTeam(team.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Business deleted.");
      onDeleted(team.id);
      onOpenChange(false);
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setConfirmName("");
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent className="rounded-[20px] border-border sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display text-lg font-bold text-foreground">
            Delete business?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground">
            <span className="font-medium text-foreground">{team.name}</span> will
            be archived and hidden from listings. This action cannot be undone
            from the dashboard.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label
            htmlFor={`delete-confirm-${team.id}`}
            className="text-foreground"
          >
            Type{" "}
            <span className="font-semibold text-foreground">{team.name}</span> to
            confirm
          </Label>
          <Input
            id={`delete-confirm-${team.id}`}
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
            disabled={isPending}
            autoComplete="off"
            placeholder={team.name}
            className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isPending}
            className="rounded-[10px] border-border"
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              handleDelete();
            }}
            disabled={isPending || !isConfirmed}
            className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90 disabled:pointer-events-none disabled:opacity-50"
          >
            {isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Deleting…
              </>
            ) : (
              "Delete business"
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Copy for the confirmation step, per flag and direction. `body` continues the
 * sentence started by the business name, so it reads "Acme Ltd will be hidden…".
 */
function flagDialogCopy(pending: PendingFlag): {
  title: string;
  body: string;
  confirmLabel: string;
  destructive: boolean;
} {
  const { kind, next } = pending;

  if (kind === "status") {
    return next
      ? {
          title: "Enable this business?",
          body: "will reappear in the business switcher and start serving customers again, subject to its Channels setting.",
          confirmLabel: "Enable business",
          destructive: false,
        }
      : {
          title: "Disable this business?",
          body: "will be hidden from the business switcher and will stop serving customers on every channel. Conversations and settings are kept, and you can switch it back on at any time.",
          confirmLabel: "Disable business",
          destructive: true,
        };
  }

  return next
    ? {
        title: "Enable all channels?",
        body: "will be reachable again on the web widget, WhatsApp, Instagram and every other connected channel.",
        confirmLabel: "Enable channels",
        destructive: false,
      }
    : {
        title: "Disable all channels?",
        body: "will go quiet on every customer channel at once — the web widget stops showing, and WhatsApp, Instagram and the rest stop sending and receiving. The business stays active and your data is untouched.",
        confirmLabel: "Disable channels",
        destructive: true,
      };
}

function ConfirmFlagDialog({
  pending,
  open,
  onOpenChange,
  onConfirmed,
}: {
  pending: PendingFlag;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmed: (pending: PendingFlag) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const { title, body, confirmLabel, destructive } = flagDialogCopy(pending);
  const { kind, team, next } = pending;

  function handleConfirm() {
    startTransition(async () => {
      const result =
        kind === "status"
          ? await setBusinessTeamActive(team.id, next)
          : await setBusinessTeamChannelsEnabled(team.id, next);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Business updated.");
      onConfirmed(pending);
      onOpenChange(false);
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="rounded-[20px] border-border sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display text-lg font-bold text-foreground">
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground">
            <span className="font-medium text-foreground">{team.name}</span>{" "}
            {body}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isPending}
            className="rounded-[10px] border-border"
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              handleConfirm();
            }}
            disabled={isPending}
            className={
              destructive
                ? "rounded-[10px] bg-destructive text-white hover:bg-destructive/90 disabled:pointer-events-none disabled:opacity-50"
                : "rounded-[10px] disabled:pointer-events-none disabled:opacity-50"
            }
          >
            {isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Saving…
              </>
            ) : (
              confirmLabel
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function BusinessTeamsTable({
  initialTeams,
  isOrgView,
}: BusinessTeamsTableProps) {
  const [teams, setTeams] = useState(initialTeams);
  const [deleteTarget, setDeleteTarget] = useState<BusinessTeamRow | null>(
    null,
  );
  const [editTarget, setEditTarget] = useState<BusinessTeamRow | null>(null);
  const [pendingFlag, setPendingFlag] = useState<PendingFlag | null>(null);

  const sortedTeams = useMemo(
    () =>
      [...teams].sort((a, b) => {
        if (a.isMaster !== b.isMaster) {
          return a.isMaster ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      }),
    [teams],
  );

  // The organization must always keep one active business, so the last active
  // row can be neither switched off nor deleted. The server actions enforce
  // both rules — this only keeps the UI from offering an action that would fail.
  const activeTeamCount = useMemo(
    () => teams.filter((team) => team.isActive).length,
    [teams],
  );
  const isOnlyTeam = teams.length <= 1;

  function applyFlag(pending: PendingFlag) {
    setTeams((current) =>
      current.map((team) =>
        team.id === pending.team.id
          ? pending.kind === "status"
            ? { ...team, isActive: pending.next }
            : { ...team, channelsEnabled: pending.next }
          : team,
      ),
    );
  }

  function handleTeamDeleted(teamId: string) {
    setTeams((current) => current.filter((team) => team.id !== teamId));
  }

  async function copyTeamId(teamId: string) {
    try {
      await navigator.clipboard.writeText(teamId);
      toast.success("Team ID copied.");
    } catch {
      toast.error("Couldn't copy the team ID. Select and copy it by hand.");
    }
  }

  function handleTeamSaved(teamId: string, name: string) {
    setTeams((current) =>
      current.map((team) => (team.id === teamId ? { ...team, name } : team)),
    );
  }

  if (sortedTeams.length === 0) {
    return <BusinessTeamsEmptyState isOrgView={isOrgView} />;
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="overflow-hidden rounded-[16px] border border-border">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="font-semibold text-foreground">
                Business
              </TableHead>
              <TableHead className="hidden font-semibold text-foreground sm:table-cell">
                <span className="inline-flex items-center gap-1.5">
                  Status
                  <ColumnInfo label="Status">
                    Whether this business is switched on in ReplyCleverly. A
                    disabled business disappears from the business switcher and
                    stops serving customers everywhere. {KEEP_ONE_ACTIVE_MESSAGE}
                  </ColumnInfo>
                </span>
              </TableHead>
              <TableHead className="hidden font-semibold text-foreground sm:table-cell">
                <span className="inline-flex items-center gap-1.5">
                  Channels
                  <ColumnInfo label="Channels">
                    One switch for every way customers reach this business — web
                    widget, WhatsApp, Instagram and the rest. Turn it off to go
                    quiet on all of them at once while keeping the business
                    active and your setup intact.
                  </ColumnInfo>
                </span>
              </TableHead>
              <TableHead className="hidden font-semibold text-foreground md:table-cell">
                Created
              </TableHead>
              <TableHead className="w-[1%] text-right font-semibold text-foreground">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedTeams.map((team) => {
              const isLastActive = team.isActive && activeTeamCount <= 1;
              const canDelete = team.canDelete && !isOnlyTeam && !isLastActive;

              // A platform suspension outranks both tenant switches: the row
              // reports it in place of its own Status, and every control on the
              // row goes inert with the reason on the tooltip. The server
              // actions refuse the same edits with the same sentence.
              const statusBadge = team.isAdminSuspended ? (
                <FlagBadge
                  label="Suspended"
                  className={suspendedBadgeClass()}
                  interactive={false}
                  blockedReason={TEAM_SUSPENDED_BY_ADMIN_MESSAGE}
                  onActivate={() => {}}
                />
              ) : (
                <FlagBadge
                  label={team.isActive ? "Active" : "Disabled"}
                  className={statusBadgeClass(team.isActive)}
                  interactive={team.canToggleActive}
                  blockedReason={
                    team.canToggleActive && isLastActive
                      ? KEEP_ONE_ACTIVE_MESSAGE
                      : undefined
                  }
                  onActivate={() =>
                    setPendingFlag({
                      kind: "status",
                      team,
                      next: !team.isActive,
                    })
                  }
                />
              );

              const channelsBadge = (
                <FlagBadge
                  label={team.channelsEnabled ? "Enabled" : "Disabled"}
                  className={
                    team.isAdminSuspended
                      ? inertBadgeClass()
                      : channelsBadgeClass(team.channelsEnabled)
                  }
                  interactive={team.canToggleChannels}
                  blockedReason={
                    team.isAdminSuspended
                      ? TEAM_SUSPENDED_BY_ADMIN_MESSAGE
                      : undefined
                  }
                  onActivate={() =>
                    setPendingFlag({
                      kind: "channels",
                      team,
                      next: !team.channelsEnabled,
                    })
                  }
                />
              );

              return (
                <TableRow
                  key={team.id}
                  className="border-border hover:bg-surface-hover/40"
                >
                  <TableCell>
                    <div className="flex flex-col gap-1.5">
                      <span className="font-medium text-foreground">
                        {team.name}
                      </span>
                      {/* The Status and Channels columns are hidden on small
                          screens, so the same controls ride along here. */}
                      <div className="flex flex-wrap items-center gap-1.5 sm:hidden">
                        {statusBadge}
                        {channelsBadge}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {statusBadge}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {channelsBadge}
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                    {formatCreatedAt(team.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    {team.isAdminSuspended ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex cursor-not-allowed text-muted-foreground">
                            <ShieldAlert className="size-4" aria-hidden />
                            <span className="sr-only">
                              {TEAM_SUSPENDED_BY_ADMIN_MESSAGE}
                            </span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-xs text-pretty">
                          {TEAM_SUSPENDED_BY_ADMIN_MESSAGE}
                        </TooltipContent>
                      </Tooltip>
                    ) : team.canViewDetail || canDelete ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="rounded-[8px] text-muted-foreground hover:text-foreground"
                            aria-label={`Actions for ${team.name}`}
                          >
                            <MoreHorizontal className="size-4" aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="rounded-[12px] border-border"
                        >
                          <DropdownMenuItem
                            onClick={() => void copyTeamId(team.id)}
                            className="cursor-pointer"
                          >
                            <Copy className="size-4" aria-hidden />
                            Copy team ID
                          </DropdownMenuItem>
                          {team.canViewDetail ? (
                            <DropdownMenuItem
                              onClick={() => setEditTarget(team)}
                              className="cursor-pointer"
                            >
                              <Pencil className="size-4" aria-hidden />
                              Edit details
                            </DropdownMenuItem>
                          ) : null}
                          {canDelete ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setDeleteTarget(team)}
                                className="cursor-pointer text-destructive focus:text-destructive"
                              >
                                <Trash2 className="size-4" aria-hidden />
                                Delete business
                              </DropdownMenuItem>
                            </>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {pendingFlag ? (
        <ConfirmFlagDialog
          pending={pendingFlag}
          open={Boolean(pendingFlag)}
          onOpenChange={(open) => {
            if (!open) {
              setPendingFlag(null);
            }
          }}
          onConfirmed={applyFlag}
        />
      ) : null}

      {deleteTarget ? (
        <DeleteTeamDialog
          team={deleteTarget}
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteTarget(null);
            }
          }}
          onDeleted={handleTeamDeleted}
        />
      ) : null}

      {editTarget ? (
        <EditTeamSheet
          teamId={editTarget.id}
          teamName={editTarget.name}
          open={Boolean(editTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setEditTarget(null);
            }
          }}
          onSaved={handleTeamSaved}
        />
      ) : null}
    </TooltipProvider>
  );
}
