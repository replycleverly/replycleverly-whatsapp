"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  KeyRound,
  Lock,
  MoreHorizontal,
  Pencil,
  Power,
  Trash2,
  UserPlus,
  ShieldOff,
  Unlock,
  Users,
  Volume2,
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  blockAgentAction,
  fetchLiveAgentsPageData,
  renameAgentAction,
  resetAgentPasswordAction,
  setAgentActiveAction,
  setQueueAlertSoundAction,
} from "@/lib/live-agents/actions";
import { renameAgentSchema } from "@/lib/live-agents/schemas";
import {
  addTeamMemberWithAccess,
  removeTeamMember,
} from "@/lib/business/team-detail/actions";
import { addTeamMemberWithAccessSchema } from "@/lib/business/team-detail/schemas";
import type {
  LiveAgentRow,
  LiveAgentStatus,
  LiveAgentsPageData,
  LiveAgentsPageError,
} from "@/lib/live-agents/types";
import { useQueueAlert } from "@/components/dashboard/queue-alert-provider";
import { useSelectedTeam } from "@/hooks/use-selected-team";

function isError(
  data: LiveAgentsPageData | LiveAgentsPageError,
): data is LiveAgentsPageError {
  return "message" in data && !("agents" in data);
}

function initialsOf(agent: LiveAgentRow): string {
  const base = agent.displayName?.trim() || agent.email;
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase();
}

const STATUS_BADGE: Record<
  LiveAgentStatus,
  { label: string; className: string }
> = {
  // Availability is the agent's own declared preference, not socket liveness.
  // Away (a break) and Offline (left the workspace) are both non-routable but
  // shown apart; the colours match the dots in the header control. Legacy BUSY
  // still lands on "Away".
  available: {
    label: "Available",
    className: "border-0 bg-green-100 text-green-700",
  },
  away: {
    label: "Away",
    className: "border-0 bg-amber-100 text-amber-700",
  },
  offline: {
    label: "Offline",
    className: "border-0 bg-muted text-muted-foreground",
  },
  disabled: {
    label: "Not an agent",
    className: "border-0 bg-muted text-muted-foreground",
  },
  blocked: {
    label: "Account disabled",
    className: "border-0 bg-red-100 text-red-700",
  },
};

function StatusBadge({ status }: { status: LiveAgentStatus }) {
  const cfg = STATUS_BADGE[status];
  return (
    <Badge variant="secondary" className={cfg.className}>
      {cfg.label}
    </Badge>
  );
}

/**
 * Agent duty is granted per member from Settings → Members, and the roster
 * below lists agents only — so a manager who never enrolled themselves has no
 * row here and nothing to click. The org owner cannot even be granted duty by
 * someone else (the rank guard makes them untouchable), which left owners with
 * no route into the agent pool at all: they would sit in Conversations with a
 * presence socket the chat worker refuses. This is that route.
 */
function SelfEnrolCard({
  teamId,
  viewerId,
  teamName,
  onChanged,
}: {
  teamId: string;
  viewerId: string;
  teamName: string;
  onChanged: () => void;
}) {
  const [isPending, startTransition] = useTransition();

  const handleJoin = useCallback(() => {
    startTransition(async () => {
      const result = await setAgentActiveAction(teamId, viewerId, true);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(result.success ?? "You are now a live agent.");
      onChanged();
    });
  }, [onChanged, teamId, viewerId]);

  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-border bg-surface-hover px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">
          You are not taking live chats
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Join as an agent to claim conversations for {teamName} and get live
          updates in your inbox. You can stop at any time.
        </p>
      </div>
      <Button
        onClick={handleJoin}
        disabled={isPending}
        className="shrink-0 self-start sm:self-auto"
      >
        <Power className="mr-2 size-4" />
        {isPending ? "Joining…" : "Start taking chats"}
      </Button>
    </div>
  );
}

/**
 * Permissions a NEW agent added from this page starts with: work the inbox and
 * see the roster (plus set their own availability). Deliberately the minimum
 * that makes someone able to do the job — the full permission matrix is
 * Settings → Members' business, and this dialog does not try to be it.
 */
const NEW_AGENT_PERMISSION_SLUGS = [
  "conversations.view",
  "conversations.manage",
  "live_agent.view",
];

/**
 * Add a live agent.
 *
 * Creating an account is a MEMBERS action, so this calls the same writer the
 * Members page does (addTeamMemberWithAccess with accessType "Live Agent"):
 * one code path creates accounts, seeds agent eligibility and sends the invite
 * email. The server re-checks members.manage regardless of what this dialog
 * chose to render.
 */
function AddAgentDialog({
  teamId,
  teamName,
  open,
  onOpenChange,
  onAdded,
}: {
  teamId: string;
  teamName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState({ name: "", email: "" });

  useEffect(() => {
    if (open) setForm({ name: "", email: "" });
  }, [open]);

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // ONE name field, because there is one place for it to go:
      // user_profile.display_name. The shared writer takes first/last only to
      // join them back together with a space, so the split is re-derived here
      // rather than asked for — a single-word name stays a single word, which
      // a required "Last name" would not allow.
      const parts = form.name.trim().split(/\s+/).filter(Boolean);
      const parsed = addTeamMemberWithAccessSchema.safeParse({
        firstName: parts[0] ?? "",
        lastName: parts.slice(1).join(" "),
        email: form.email,
        accessType: "Live Agent",
        permissionSlugs: NEW_AGENT_PERMISSION_SLUGS,
      });
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]?.message ?? "Check the details.");
        return;
      }

      startTransition(async () => {
        const result = await addTeamMemberWithAccess(teamId, parsed.data);
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success ?? "Agent added.");
        onOpenChange(false);
        onAdded();
      });
    },
    [form.email, form.name, onAdded, onOpenChange, teamId],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Add agent</DialogTitle>
            <DialogDescription>
              They join {teamName} as a live agent and can claim conversations.
              We email them a link to set their own password.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-agent-name">Name</Label>
              <Input
                id="new-agent-name"
                value={form.name}
                onChange={(event) =>
                  setForm((f) => ({ ...f, name: event.target.value }))
                }
                maxLength={120}
                placeholder="e.g. Sarah Okonjo"
                autoFocus
                disabled={isPending}
              />
              <p className="text-xs text-muted-foreground">
                Shown to your team, and to customers on messages this agent
                sends. They can change it later.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-agent-email">Email</Label>
              <Input
                id="new-agent-email"
                type="email"
                value={form.email}
                onChange={(event) =>
                  setForm((f) => ({ ...f, email: event.target.value }))
                }
                disabled={isPending}
              />
              <p className="text-xs text-muted-foreground">
                Someone who already has an account keeps it and is added to this
                business.
              </p>
            </div>
          </div>
          <DialogFooter className="mt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Adding…" : "Add agent"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Rename one agent (user_profile.display_name).
 *
 * One name everywhere: the dashboard identifies the person by it and the
 * widget stamps it on every message they send, so it is also what the customer
 * reads. It was previously only reachable from Settings → Members — which a
 * one-person business has little reason to open, and which the org owner
 * cannot use on themselves at all (the rank guard makes them untouchable) — so
 * the roster carries it too.
 */
function RenameAgentDialog({
  teamId,
  agent,
  open,
  onOpenChange,
  onRenamed,
}: {
  teamId: string;
  agent: LiveAgentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [value, setValue] = useState(agent.displayName ?? "");

  // Reopening after a cancelled edit should show what is stored, not the
  // abandoned draft.
  useEffect(() => {
    if (open) setValue(agent.displayName ?? "");
  }, [open, agent.displayName]);

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // Same schema the server action parses, so the inline refusal and a
      // direct call to the action give the customer the same sentence.
      const parsed = renameAgentSchema.safeParse({ displayName: value });
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]?.message ?? "Enter a valid name.");
        return;
      }

      startTransition(async () => {
        const result = await renameAgentAction(
          teamId,
          agent.agentId,
          parsed.data.displayName,
        );
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success ?? "Name updated.");
        onOpenChange(false);
        onRenamed();
      });
    },
    [agent.agentId, onOpenChange, onRenamed, teamId, value],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Edit name</DialogTitle>
            <DialogDescription>
              The name shown for {agent.isSelf ? "you" : "this agent"}{" "}
              everywhere — your dashboard, your reports, and on messages
              customers receive in the chat.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor={`agent-name-${agent.agentId}`}>Name</Label>
            <Input
              id={`agent-name-${agent.agentId}`}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              maxLength={80}
              placeholder="e.g. Sarah"
              autoFocus
              disabled={isPending}
            />
            <p className="text-xs text-muted-foreground">{agent.email}</p>
          </div>
          <DialogFooter className="mt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AgentRowItem({
  teamId,
  agent,
  canManage,
  viewerIsOwner,
  onChanged,
}: {
  teamId: string;
  agent: LiveAgentRow;
  canManage: boolean;
  /** Only the org owner may act on admin accounts. */
  viewerIsOwner: boolean;
  onChanged: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [renameOpen, setRenameOpen] = useState(false);

  const runAction = useCallback(
    (fn: () => Promise<{ success?: string; error?: string }>) => {
      startTransition(async () => {
        const result = await fn();
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success ?? "Done.");
        onChanged();
      });
    },
    [onChanged],
  );

  // Disruptive directions (disable / block / reset) confirm first; the
  // harmless reverses (enable / unblock) run immediately.
  const [confirm, setConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);

  const agentLabel = agent.displayName?.trim() || agent.email;

  const handleToggleActive = useCallback(() => {
    const toggle = () =>
      runAction(() =>
        setAgentActiveAction(teamId, agent.memberId, !agent.isActive),
      );
    if (!agent.isActive) {
      toggle();
      return;
    }
    setConfirm({
      title: agent.isSelf ? "Stop taking chats?" : "Remove agent role?",
      description: agent.isSelf
        ? "You will stop receiving new chats from this business. If you serve no other business you are also set offline. You keep your login and the rest of the dashboard."
        : `${agentLabel} will stop receiving new chats from this business. If they serve no other business they are also set offline. They can still log in and use the dashboard.`,
      confirmLabel: agent.isSelf ? "Stop taking chats" : "Remove agent",
      action: toggle,
    });
  }, [
    agent.isActive,
    agent.isSelf,
    agent.memberId,
    agentLabel,
    runAction,
    teamId,
  ]);

  const handleToggleBlocked = useCallback(() => {
    const toggle = () =>
      runAction(() =>
        blockAgentAction(teamId, agent.agentId, !agent.isBlocked),
      );
    if (agent.isBlocked) {
      toggle();
      return;
    }
    setConfirm({
      title: "Disable account?",
      description: `${agentLabel} will be set offline and locked out of ReplyCleverly entirely — they cannot log in to any business until the account is enabled again.`,
      confirmLabel: "Disable account",
      destructive: true,
      action: toggle,
    });
  }, [agent.agentId, agent.isBlocked, agentLabel, runAction, teamId]);

  const handleRemove = useCallback(() => {
    setConfirm({
      title: "Remove from this business?",
      description: `${agentLabel} stops being an agent here and loses access to this business, and any chat they are handling goes back to the queue. They keep their login and any other business they work on. You can add them again later.`,
      confirmLabel: "Remove",
      destructive: true,
      action: () => runAction(() => removeTeamMember(teamId, agent.memberId)),
    });
  }, [agent.memberId, agentLabel, runAction, teamId]);

  const handleResetPassword = useCallback(() => {
    setConfirm({
      title: "Send password reset?",
      description: `A password reset email will be sent to ${agent.email}.`,
      confirmLabel: "Send email",
      action: () =>
        runAction(() => resetAgentPasswordAction(teamId, agent.email)),
    });
  }, [agent.email, runAction, teamId]);

  // Rank rules (mirrors the server guard in setAgentActiveAction /
  // blockAgentAction): the owner is untouchable from the tenant dashboard and
  // admin accounts are owner-only.
  //
  // Agent duty splits away from the account actions on your OWN row: stepping
  // off duty is not a lockout (you keep your login and the whole dashboard),
  // so anyone who may manage agents may manage their own duty. Block and
  // password-reset stay self-forbidden — those ARE account access.
  const canManageAccount =
    canManage &&
    !agent.isSelf &&
    !agent.isOwner &&
    (!agent.isAdmin || viewerIsOwner);
  const canManageDuty = canManage && (canManageAccount || agent.isSelf);
  // Renaming rides with duty, not with account access: it changes a label,
  // never who can get in. So you may always rename yourself (the same edit your
  // own Profile page offers), and anyone whose account you may manage.
  const canRename = canManageDuty;
  const hasRowActions = canManageAccount || canManageDuty || agent.canRemove;

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-3">
          <Avatar size="sm">
            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
              {initialsOf(agent)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              {agent.displayName || agent.email.split("@")[0]}
              {agent.isSelf && (
                <Badge variant="secondary" className="text-[10px]">
                  You
                </Badge>
              )}
              {agent.isOwner && (
                <Badge
                  variant="outline"
                  className="border-amber-300 text-[10px] text-amber-700 dark:border-amber-500/40 dark:text-amber-300"
                >
                  Owner
                </Badge>
              )}
              {agent.isAdmin && !agent.isOwner && (
                <Badge variant="outline" className="text-[10px]">
                  Admin
                </Badge>
              )}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {agent.email}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <StatusBadge status={agent.status} />
      </TableCell>
      <TableCell>
        {/* Open chats the agent has claimed. There is no capacity limit —
            agents claim work rather than having it pushed onto them. */}
        <Badge variant="secondary" className="bg-primary/10 text-primary">
          {agent.activeChats}
        </Badge>
      </TableCell>
      {canManage && !hasRowActions && <TableCell className="text-right" />}
      {hasRowActions && (
        <TableCell className="text-right">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                disabled={isPending}
                aria-label={`Actions for ${agentLabel}`}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {canRename && (
                <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
                  <Pencil className="mr-2 size-4" />
                  Edit name
                </DropdownMenuItem>
              )}
              {canManageDuty && (
                <DropdownMenuItem onSelect={handleToggleActive}>
                  <Power className="mr-2 size-4" />
                  {agent.isSelf
                    ? agent.isActive
                      ? "Stop taking chats"
                      : "Start taking chats"
                    : agent.isActive
                      ? "Disable agent"
                      : "Enable agent"}
                </DropdownMenuItem>
              )}
              {canManageAccount && (
                <>
                  <DropdownMenuItem onSelect={handleToggleBlocked}>
                    {agent.isBlocked ? (
                      <Unlock className="mr-2 size-4" />
                    ) : (
                      <Lock className="mr-2 size-4" />
                    )}
                    {agent.isBlocked ? "Enable account" : "Disable account"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={handleResetPassword}>
                    <KeyRound className="mr-2 size-4" />
                    Reset password
                  </DropdownMenuItem>
                </>
              )}
              {agent.canRemove && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={handleRemove}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="mr-2 size-4" />
                    Remove from business
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {canRename && (
            <RenameAgentDialog
              teamId={teamId}
              agent={agent}
              open={renameOpen}
              onOpenChange={setRenameOpen}
              onRenamed={onChanged}
            />
          )}

          <AlertDialog
            open={confirm !== null}
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
                <AlertDialogDescription>
                  {confirm?.description}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    confirm?.action();
                    setConfirm(null);
                  }}
                  className={
                    confirm?.destructive
                      ? "bg-red-600 text-white hover:bg-red-700"
                      : undefined
                  }
                >
                  {confirm?.confirmLabel}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </TableCell>
      )}
    </TableRow>
  );
}

/**
 * Business-wide switch for the waiting-customer alert.
 *
 * The sound repeats while somebody is waiting to be claimed, so a team working
 * in a quiet room needs a way to stop it for everyone rather than asking each
 * agent to mute their own browser (the header control does that, and this one
 * outranks it). Switching it off silences the SOUND only — the toast and the
 * Unassigned inbox are untouched, so no waiting customer is hidden.
 */
function QueueAlertSoundCard({
  teamId,
  enabled,
  canManage,
}: {
  teamId: string;
  enabled: boolean;
  canManage: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  // Optimistic: the switch answers the click, and a failure puts it back.
  const [checked, setChecked] = useState(enabled);
  // The app-wide alert provider holds its own copy of this setting (it decides
  // whether to ring); tell it to re-read rather than leaving the header control
  // and any ringing disagreeing with the switch until the next page load.
  const queueAlert = useQueueAlert();

  useEffect(() => setChecked(enabled), [enabled]);

  const handleChange = useCallback(
    (next: boolean) => {
      setChecked(next);
      startTransition(async () => {
        const result = await setQueueAlertSoundAction(teamId, next);
        if (result.error) {
          setChecked(!next);
          toast.error(result.error);
          return;
        }
        toast.success(result.success ?? "Saved.");
        // Only the alert provider cares — deliberately NOT a page reload: the
        // roster does not depend on this setting, and reloading it would leave
        // the switch disabled (isPending) through a refresh nobody needs.
        void queueAlert?.refreshSoundEnabled();
      });
    },
    [queueAlert, teamId],
  );

  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-border bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <Label
          htmlFor="queue-alert-sound"
          className="flex items-center gap-2 text-sm font-medium text-foreground"
        >
          <Volume2 className="size-4 text-muted-foreground" aria-hidden />
          Alert sound for waiting customers
        </Label>
        <p className="mt-1 text-sm text-muted-foreground">
          Rings on every agent&apos;s dashboard while a customer waits to be
          claimed, and stops as soon as somebody takes them. Agents can still
          mute their own browser from the header.
        </p>
      </div>
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          {/* A disabled switch emits no pointer events — the wrapper is what a
              read-only viewer can hover to find out why. */}
          <TooltipTrigger asChild>
            <span className="inline-flex shrink-0 self-start sm:self-auto">
              <Switch
                id="queue-alert-sound"
                checked={checked}
                disabled={!canManage || isPending}
                onCheckedChange={handleChange}
                aria-label="Alert sound for waiting customers"
              />
            </span>
          </TooltipTrigger>
          {!canManage && (
            <TooltipContent>
              Only someone who can manage live agents may change this.
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}

export function LiveAgentsPageContent() {
  const router = useRouter();
  const { selectedTeamId, selectedTeam } = useSelectedTeam();
  const [data, setData] = useState<LiveAgentsPageData | null>(null);
  const [error, setError] = useState<LiveAgentsPageError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async (teamId: string) => {
    setIsLoading(true);
    setError(null);
    const result = await fetchLiveAgentsPageData(teamId);
    if (isError(result)) {
      setData(null);
      setError(result);
    } else {
      setData(result);
      setError(null);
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
    void load(selectedTeamId);
  }, [selectedTeamId, load]);

  // Agent duty is read by the dashboard LAYOUT, not just this page: it decides
  // whether a presence socket may be opened (auth session agentTeamIds). The
  // client router would otherwise reuse the cached layout, so someone who just
  // joined would still have no live updates until a full reload.
  const handleChanged = useCallback(
    (teamId: string) => {
      void load(teamId);
      router.refresh();
    },
    [load, router],
  );

  const header = (
    <div>
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
        Live Agents
      </h1>
      <p className="mt-2 text-sm text-content-body">
        {selectedTeam?.name
          ? `Manage who can handle live chats for ${selectedTeam.name}.`
          : "Manage who can handle live chats for the selected business."}
      </p>
    </div>
  );

  if (!selectedTeamId) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {header}
        <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">No team selected</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Select a business from the header to manage its live agents.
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
            {isDenied ? "Access denied" : "Unable to load live agents"}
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
        {data.canManage && (
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              {/* A disabled button emits no pointer events — the wrapper is
                  what carries the reason on hover. */}
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0 self-start sm:self-auto">
                  <Button
                    onClick={() => setAddOpen(true)}
                    disabled={!data.canAddAgents}
                  >
                    <UserPlus className="mr-2 size-4" />
                    Add agent
                  </Button>
                </span>
              </TooltipTrigger>
              {!data.canAddAgents && (
                <TooltipContent className="max-w-xs">
                  Adding people to this business needs permission to manage
                  members. Ask an owner or admin to add them.
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        )}
      </div>

      <AddAgentDialog
        teamId={data.teamId}
        teamName={data.teamName}
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={() => handleChanged(data.teamId)}
      />

      <QueueAlertSoundCard
        teamId={data.teamId}
        enabled={data.queueAlertSoundEnabled}
        canManage={data.canManage}
      />

      {data.canManage && !data.viewerIsAgent && (
        <SelfEnrolCard
          teamId={data.teamId}
          viewerId={data.viewerId}
          teamName={data.teamName}
          onChanged={() => handleChanged(data.teamId)}
        />
      )}

      {!data.canManage && (
        <Alert className="rounded-[16px] border-border bg-surface-hover">
          <AlertDescription className="text-muted-foreground">
            This roster is read-only. Set your own availability from the
            control in the header.
          </AlertDescription>
        </Alert>
      )}

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Agent</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Active chats</TableHead>
              {data.canManage && (
                <TableHead className="text-right">Actions</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.agents.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={data.canManage ? 4 : 3}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  <Users className="mx-auto mb-2 size-6 opacity-50" />
                  No live agents for this business yet.
                  {data.canAddAgents
                    ? " Use Add agent to invite one."
                    : " Existing members can be given agent duty from Settings → Members (Assign teams)."}
                </TableCell>
              </TableRow>
            ) : (
              data.agents.map((agent) => (
                <AgentRowItem
                  key={agent.agentId}
                  teamId={data.teamId}
                  agent={agent}
                  canManage={data.canManage}
                  viewerIsOwner={data.viewerIsOwner}
                  onChanged={() => handleChanged(data.teamId)}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
