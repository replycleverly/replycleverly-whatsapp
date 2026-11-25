"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Building2,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  ShieldOff,
  Trash2,
  Users,
  UsersRound,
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  createAgentGroup,
  deleteAgentGroup,
  fetchAgentGroupMembers,
  fetchAgentGroupsPageData,
  setAgentGroupActive,
  setAgentGroupMembers,
  updateAgentGroup,
} from "@/lib/agent-groups/actions";
import { ROUTING_CHANNELS } from "@/lib/agent-groups/channels";
import type {
  AgentGroupCandidate,
  AgentGroupRow,
  AgentGroupsPageData,
  AgentGroupsPageError,
} from "@/lib/agent-groups/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";

function isError(
  data: AgentGroupsPageData | AgentGroupsPageError,
): data is AgentGroupsPageError {
  return "message" in data && !("groups" in data);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Create/edit dialog: name + channel/label routing criteria. */
function GroupFormDialog({
  teamId,
  group,
  labels,
  open,
  onOpenChange,
  onSaved,
}: {
  teamId: string;
  /** null = create mode. */
  group: AgentGroupRow | null;
  labels: Array<{ id: string; name: string; color: string }>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [displayName, setDisplayName] = useState("");
  const [channels, setChannels] = useState<Set<string>>(new Set());
  const [labelIds, setLabelIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setDisplayName(group?.displayName ?? "");
    setChannels(new Set(group?.channels ?? []));
    setLabelIds(new Set(group?.labelIds ?? []));
  }, [group, open]);

  function toggleIn(
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string,
    checked: boolean,
  ) {
    setter((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const payload = {
        displayName,
        channels: [...channels],
        labelIds: [...labelIds],
      };
      const result = group
        ? await updateAgentGroup(teamId, group.id, payload)
        : await createAgentGroup(teamId, payload);

      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Saved.");
      onOpenChange(false);
      onSaved();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            {group ? "Edit group" : "Add group"}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Groups are routing pools within this business — escalations
            targeted at a group only reach its members.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ag-name">Name</Label>
            <Input
              id="ag-name"
              required
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Billing team"
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
            <p className="text-xs text-muted-foreground">
              Unique within this business.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Route by channel</Label>
            <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto rounded-[12px] border border-border p-2">
              {ROUTING_CHANNELS.map((channel) => (
                <label
                  key={channel.key}
                  className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-sm text-foreground hover:bg-surface-hover"
                >
                  <Checkbox
                    checked={channels.has(channel.key)}
                    disabled={isPending}
                    onCheckedChange={(checked) =>
                      toggleIn(setChannels, channel.key, checked === true)
                    }
                    aria-label={`Route channel ${channel.name}`}
                  />
                  {channel.name}
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Route by label</Label>
            {labels.length === 0 ? (
              <p className="rounded-[12px] border border-border px-3 py-2 text-xs text-muted-foreground">
                No labels yet — create them in Settings → Labels.
              </p>
            ) : (
              <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto rounded-[12px] border border-border p-2">
                {labels.map((label) => (
                  <label
                    key={label.id}
                    className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-sm text-foreground hover:bg-surface-hover"
                  >
                    <Checkbox
                      checked={labelIds.has(label.id)}
                      disabled={isPending}
                      onCheckedChange={(checked) =>
                        toggleIn(setLabelIds, label.id, checked === true)
                      }
                      aria-label={`Route label ${label.name}`}
                    />
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: label.color }}
                      aria-hidden
                    />
                    {label.name}
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Escalations matching the selected channels and at least one
              selected label route to this group first. Leave both empty for
              a manual-only group.
            </p>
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
              ) : group ? (
                "Save changes"
              ) : (
                "Add group"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Pick which of the team's agents staff a group. */
function ManageMembersDialog({
  teamId,
  group,
  open,
  onOpenChange,
  onSaved,
}: {
  teamId: string;
  group: AgentGroupRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [isLoading, setIsLoading] = useState(false);
  const [candidates, setCandidates] = useState<AgentGroupCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [staleCount, setStaleCount] = useState(0);

  useEffect(() => {
    if (!group || !open) return;

    setCandidates([]);
    setSelected(new Set());
    setStaleCount(0);
    setIsLoading(true);

    let cancelled = false;
    void fetchAgentGroupMembers(teamId, group.id).then((result) => {
      if (cancelled) return;
      if ("data" in result) {
        setCandidates(result.data.candidates);
        setSelected(new Set(result.data.activeMemberIds));
        setStaleCount(result.data.staleMemberCount);
      } else {
        toast.error(result.error);
      }
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [group, open, teamId]);

  function toggle(userId: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(userId);
      } else {
        next.delete(userId);
      }
      return next;
    });
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!group) return;

    startTransition(async () => {
      const result = await setAgentGroupMembers(teamId, group.id, {
        userIds: [...selected],
      });
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Members updated.");
      onOpenChange(false);
      onSaved();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Manage members
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Choose which of this business&apos;s agents staff{" "}
            <span className="font-medium text-foreground">
              {group?.displayName}
            </span>
            .
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-32 w-full rounded-[12px]" />
          ) : (
            <>
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-[12px] border border-border p-2">
                {candidates.length === 0 ? (
                  <p className="px-2 py-1 text-sm text-muted-foreground">
                    This business has no live agents yet — grant agent duty
                    from Settings → Members first.
                  </p>
                ) : (
                  candidates.map((candidate) => (
                    <label
                      key={candidate.userId}
                      className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-sm text-foreground hover:bg-surface-hover"
                    >
                      <Checkbox
                        checked={selected.has(candidate.userId)}
                        disabled={isPending}
                        onCheckedChange={(checked) =>
                          toggle(candidate.userId, checked === true)
                        }
                        aria-label={`Member ${candidate.displayName ?? candidate.email}`}
                      />
                      <span className="min-w-0">
                        {candidate.displayName ?? candidate.email}
                        <span className="block truncate text-xs text-muted-foreground">
                          {candidate.email}
                        </span>
                      </span>
                    </label>
                  ))
                )}
              </div>
              {staleCount > 0 ? (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {staleCount} member{staleCount === 1 ? " is" : "s are"} no
                  longer {staleCount === 1 ? "an agent" : "agents"} for this
                  business and will be removed when you save.
                </p>
              ) : null}
            </>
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

export function AgentGroupsPageContent() {
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<AgentGroupsPageData | null>(null);
  const [error, setError] = useState<AgentGroupsPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [formTarget, setFormTarget] = useState<AgentGroupRow | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [membersTarget, setMembersTarget] = useState<AgentGroupRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<AgentGroupRow | null>(null);

  const load = useCallback(async (teamId: string) => {
    setError(null);
    const result = await fetchAgentGroupsPageData(teamId);
    if (isError(result)) {
      setData(null);
      setError(result);
    } else {
      setData(result);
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
    setIsLoading(true);
    void load(selectedTeamId);
  }, [selectedTeamId, load]);

  function handleToggleActive(group: AgentGroupRow) {
    if (!data) return;
    startTransition(async () => {
      const result = await setAgentGroupActive(
        data.teamId,
        group.id,
        !group.isActive,
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Done.");
      void load(data.teamId);
    });
  }

  function handleDelete(group: AgentGroupRow) {
    if (!data) return;
    startTransition(async () => {
      const result = await deleteAgentGroup(data.teamId, group.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "Group deleted.");
      setDeleteTarget(null);
      void load(data.teamId);
    });
  }

  const header = (
    <div>
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
        Agent Groups
      </h1>
      <p className="mt-2 text-sm text-content-body">
        {selectedTeam?.name
          ? `Routing pools for ${selectedTeam.name} — escalations targeted at a group only reach its members.`
          : "Routing pools within the selected business."}
      </p>
    </div>
  );

  if (!selectedTeamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {header}
        <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            No business selected
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Select a business from the sidebar to manage its agent groups.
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
            {isDenied ? "Access denied" : "Unable to load agent groups"}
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
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        {header}
        {data.canManage ? (
          <Button
            className="h-10 gap-1.5 rounded-[10px] dashboard-btn-primary"
            onClick={() => {
              setFormTarget(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            Add group
          </Button>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Group</TableHead>
              <TableHead>Routing</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Members</TableHead>
              <TableHead className="hidden lg:table-cell">Created</TableHead>
              {data.canManage ? (
                <TableHead className="text-right">Actions</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.groups.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={data.canManage ? 6 : 5}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  <UsersRound className="mx-auto mb-2 size-6 opacity-50" />
                  No agent groups yet. Groups let you route escalations to a
                  subset of this business&apos;s agents.
                </TableCell>
              </TableRow>
            ) : (
              data.groups.map((group) => (
                <TableRow key={group.id}>
                  <TableCell>
                    <span className="text-sm font-medium text-foreground">
                      {group.displayName}
                    </span>
                  </TableCell>
                  <TableCell>
                    {group.channels.length === 0 &&
                    group.labelIds.length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        Manual only
                      </span>
                    ) : (
                      <div className="flex max-w-56 flex-wrap gap-1">
                        {group.channels.map((key) => (
                          <Badge
                            key={key}
                            variant="outline"
                            className="rounded-[6px] border-border text-[10px] text-muted-foreground"
                          >
                            {ROUTING_CHANNELS.find((c) => c.key === key)
                              ?.name ?? key}
                          </Badge>
                        ))}
                        {group.labelIds.map((id) => {
                          const label = data.labels.find((l) => l.id === id);
                          return (
                            <Badge
                              key={id}
                              variant="outline"
                              className="gap-1 rounded-[6px] border-border text-[10px] text-muted-foreground"
                            >
                              <span
                                className="size-1.5 rounded-full"
                                style={{
                                  backgroundColor: label?.color ?? "#888",
                                }}
                                aria-hidden
                              />
                              {label?.name ?? "Deleted label"}
                            </Badge>
                          );
                        })}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="secondary"
                      className={
                        group.isActive
                          ? "border-0 bg-green-100 text-green-700"
                          : "border-0 bg-muted text-muted-foreground"
                      }
                    >
                      {group.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="secondary"
                      className="bg-primary/10 text-primary"
                    >
                      <Users className="mr-1 size-3" aria-hidden />
                      {group.memberCount}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                    {formatDate(group.createdAt)}
                  </TableCell>
                  {data.canManage ? (
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            disabled={isPending}
                            aria-label={`Actions for ${group.displayName}`}
                          >
                            <MoreHorizontal className="size-4" aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="w-48 rounded-[12px] border-border"
                        >
                          <DropdownMenuItem
                            onSelect={() => setMembersTarget(group)}
                            className="cursor-pointer"
                          >
                            <Users className="size-4" aria-hidden />
                            Manage members
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setFormTarget(group);
                              setFormOpen(true);
                            }}
                            className="cursor-pointer"
                          >
                            <Pencil className="size-4" aria-hidden />
                            Edit group
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => handleToggleActive(group)}
                            className="cursor-pointer"
                          >
                            <Power className="size-4" aria-hidden />
                            {group.isActive ? "Deactivate" : "Activate"}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => setDeleteTarget(group)}
                            className="cursor-pointer text-destructive focus:text-destructive"
                          >
                            <Trash2 className="size-4" aria-hidden />
                            Delete group
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <GroupFormDialog
        teamId={data.teamId}
        group={formTarget}
        labels={data.labels}
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={() => void load(data.teamId)}
      />

      <ManageMembersDialog
        teamId={data.teamId}
        group={membersTarget}
        open={membersTarget !== null}
        onOpenChange={(open) => !open && setMembersTarget(null)}
        onSaved={() => void load(data.teamId)}
      />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              Delete group?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              This permanently deletes{" "}
              <strong>{deleteTarget?.displayName}</strong> and its
              memberships. Escalations targeted at this group will no longer
              reach anyone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[10px] border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && handleDelete(deleteTarget)}
              disabled={isPending}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
