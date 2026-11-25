"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  CircleSlash,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  LayoutGrid,
  Link2,
  List,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Share2,
  ShieldOff,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { UPGRADE_HREF } from "@/components/dashboard/integrations/plan-lock";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import "@/components/questionnaires/questionnaires.css";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  closeQuestionnaire,
  createQuestionnaire,
  createQuestionnaireFromTemplate,
  deleteQuestionnaire,
  duplicateQuestionnaire,
  fetchQuestionnairesPageData,
  publishQuestionnaire,
  renameQuestionnaire,
  setQuestionnairesEnabled,
} from "@/lib/questionnaires/actions";
import {
  QUESTIONNAIRE_LIMITS,
  type QuestionnaireStatus,
} from "@/lib/questionnaires/definitions";
import { TEMPLATES } from "@/lib/questionnaires/library";
import { MANAGE_DENIED_MESSAGE } from "@/lib/questionnaires/messages";
import type {
  QuestionnairePageError,
  QuestionnairesPageData,
  QuestionnaireSummary,
} from "@/lib/questionnaires/types";

import { AutomationsCard } from "./automations-card";
import { copyPublicLink } from "./copy-link";
import { PaginationFooter } from "./pagination-footer";
import { ShareDialog } from "./share-dialog";
import { artClass, TemplateArt } from "./template-art";

type Filter = "all" | QuestionnaireStatus;

function isError(
  data: QuestionnairesPageData | QuestionnairePageError,
): data is QuestionnairePageError {
  return "message" in data;
}

function relativeDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function QuestionnairesListContent() {
  const router = useRouter();
  const { selectedTeamId } = useSelectedTeam();
  const [data, setData] = useState<
    QuestionnairesPageData | QuestionnairePageError | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [pageNumber, setPageNumber] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [showTemplates, setShowTemplates] = useState(true);
  const [renameTarget, setRenameTarget] = useState<QuestionnaireSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [shareTarget, setShareTarget] = useState<QuestionnaireSummary | null>(null);
  const [pendingDelete, setPendingDelete] =
    useState<QuestionnaireSummary | null>(null);
  const [pending, startTransition] = useTransition();
  // Bumped after any change, so the automation picker sees new publications.
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(async () => {
    if (!selectedTeamId) return;
    setLoading(true);
    const result = await fetchQuestionnairesPageData(
      selectedTeamId,
      pageNumber,
      search,
    );
    setData(result);
    // A delete that empties the last page walks back one page.
    if (
      !isError(result) &&
      result.questionnaires.length === 0 &&
      pageNumber > 1
    ) {
      setPageNumber(pageNumber - 1);
    }
    setLoading(false);
  }, [selectedTeamId, pageNumber, search]);

  useEffect(() => {
    void load();
  }, [load]);

  // Search runs on the server; debounce typing, and start from page one.
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim());
      setPageNumber(1);
    }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  useEffect(() => {
    setPageNumber(1);
  }, [selectedTeamId]);

  const page = data && !isError(data) ? data : null;

  const runMutation = useCallback(
    (
      action: () => Promise<{ error?: string; success?: string; id?: string }>,
      onDone?: (result: { id?: string }) => void,
    ) => {
      startTransition(async () => {
        const result = await action();
        if (result.error) {
          toast.error(result.error);
          return;
        }
        if (result.success) toast.success(result.success);
        await load();
        setRefreshKey((key) => key + 1);
        onDone?.(result);
      });
    },
    [load],
  );

  if (data && isError(data)) {
    return (
      <Alert variant="destructive">
        <ShieldOff className="h-4 w-4" />
        <AlertTitle>Questionnaires unavailable</AlertTitle>
        <AlertDescription>{data.message}</AlertDescription>
      </Alert>
    );
  }

  if (!page) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  // Why creating is unavailable, if it is. Permission first: it is the one
  // the viewer can't fix themselves.
  const planUpgradeHint = `Questionnaires are available on the ${page.plan.minPlanLabel} plan. Upgrade to create and publish them.`;
  const createBlockedReason = !page.canManage
    ? MANAGE_DENIED_MESSAGE
    : !page.plan.included
      ? planUpgradeHint
      : !page.gate.allowed
        ? page.gate.reason
        : null;

  const open = (id: string, tab?: string) =>
    router.push(`/dashboard/questionnaires/${id}${tab ? `?tab=${tab}` : ""}`);

  const startBlank = () =>
    runMutation(
      () => createQuestionnaire(page.teamId, "Untitled questionnaire"),
      (result) => result.id && open(result.id),
    );

  const startFromTemplate = (key: string) =>
    runMutation(
      () => createQuestionnaireFromTemplate(page.teamId, key),
      (result) => result.id && open(result.id),
    );

  const visible = page.questionnaires.filter(
    (item) => filter === "all" || item.status === filter,
  );

  const filters: [Filter, string][] = [
    ["all", "Recent"],
    ["published", "Active"],
    ["draft", "Drafts"],
    ["closed", "Closed"],
  ];

  return (
    <TooltipProvider>
      <div className="rcx">
      <section className="rep" aria-label="Questionnaires">
        <div className="ph">
          <div className="t">
            <h1>Questionnaires</h1>
            <p>
              Create feedback forms, surveys and registrations for {page.teamName}, and see
              the results as they arrive.
            </p>
          </div>
        </div>

        {!page.plan.included && (
          <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
            <Sparkles className="h-4 w-4" />
            <AlertTitle>Questionnaires are not included in your plan</AlertTitle>
            <AlertDescription className="text-amber-800 dark:text-amber-200">
              <p>
                Questionnaires are available on the {page.plan.minPlanLabel} plan. Your
                existing questionnaires and responses stay visible and can still be
                edited, closed or exported, but new ones can&apos;t be created or
                published and no new answers are collected until you upgrade.
              </p>
              <Button asChild size="sm" className="mt-2">
                <Link href={UPGRADE_HREF}>Upgrade plan</Link>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {!page.platformEnabled && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Questionnaires are paused across the platform</AlertTitle>
            <AlertDescription>
              New questionnaires and new responses are temporarily unavailable
              while we carry out maintenance. Everything you have already
              collected is safe, and this business&apos;s own setting is kept
              as you leave it.
            </AlertDescription>
          </Alert>
        )}

        {/* The business switch is always shown to people who can manage it, so
            questionnaires can be turned on and back off. Everyone else only
            sees the notice while they are off. */}
        {(page.canManage || !page.isEnabled) && (
          <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <b style={{ color: "var(--ink)" }}>
                Questionnaires are turned {page.isEnabled ? "on" : "off"}
              </b>
              <p className="hint" style={{ marginTop: 2 }}>
                {!page.canManage
                  ? MANAGE_DENIED_MESSAGE
                  : page.isEnabled
                    ? "You can create and publish questionnaires and collect answers. Turning them off keeps everything you already have."
                    : "Turn them on to create and publish questionnaires and collect answers. Nothing you already have is deleted."}
              </p>
            </div>
            {page.canManage && (
              <label
                className="flex items-center gap-2"
                title={page.plan.included ? undefined : planUpgradeHint}
              >
                <Switch
                  checked={page.isEnabled}
                  disabled={pending || (!page.isEnabled && !page.plan.included)}
                  aria-label="Questionnaires on or off"
                  onCheckedChange={(checked) =>
                    runMutation(() => setQuestionnairesEnabled(page.teamId, checked))
                  }
                />
                <span className="text-sm font-medium" style={{ color: "var(--ink)" }}>
                  {page.isEnabled ? "On" : "Off"}
                </span>
              </label>
            )}
          </div>
        )}

        <div className="homebar">
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={createBlockedReason ? 0 : undefined}>
                <Button
                  type="button"
                  onClick={startBlank}
                  disabled={Boolean(createBlockedReason) || pending}
                >
                  <Plus /> New questionnaire
                </Button>
              </span>
            </TooltipTrigger>
            {createBlockedReason && (
              <TooltipContent className="max-w-xs">{createBlockedReason}</TooltipContent>
            )}
          </Tooltip>
          <span className="sp" />
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={showTemplates}
            onClick={() => setShowTemplates((value) => !value)}
          >
            {showTemplates ? "Hide templates" : "Show templates"}
            {showTemplates ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </div>

        {showTemplates && (
          <div>
            <p className="sect">Explore templates</p>
            <div className="tpls" style={{ marginTop: 10 }}>
              {TEMPLATES.map((template) => (
                <button
                  key={template.key}
                  type="button"
                  className="tpl"
                  disabled={Boolean(createBlockedReason) || pending}
                  onClick={() => startFromTemplate(template.key)}
                >
                  <TemplateArt template={template.key} label={template.short} />
                  <span className="nm">
                    {template.name}
                    <small>{template.description}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-b">
          <Tabs value={filter} onValueChange={(value) => setFilter(value as Filter)}>
            <TabsList variant="line" aria-label="Filter questionnaires" className="h-auto">
              {filters.map(([key, label]) => (
                <TabsTrigger key={key} value={key} className="flex-none px-4 py-2">
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <span className="flex-1" />
          <Input
            type="text"
            className="mb-2 w-56"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Filter by keyword"
            aria-label="Filter by keyword"
          />
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            className="mb-2"
            value={view}
            onValueChange={(value) => value && setView(value as "grid" | "list")}
            aria-label="Layout"
          >
            <ToggleGroupItem value="grid" aria-label="Grid view">
              <LayoutGrid />
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label="List view">
              <List />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className={`qgrid${view === "list" ? " list" : ""}`}>
          {loading && page.questionnaires.length === 0 ? (
            <p className="empty">Loading…</p>
          ) : visible.length === 0 ? (
            <p className="empty">
              {search || filter !== "all"
                ? "No questionnaires match. Start from a template above."
                : page.isEnabled
                  ? "No questionnaires yet. Pick a template above to get started."
                  : "No questionnaires yet. Turn questionnaires on above, then create your first one."}
            </p>
          ) : (
            visible.map((item) => (
              <QuestionnaireCard
                key={item.id}
                item={item}
                onOpen={() => open(item.id, item.responseCount > 0 ? "report" : undefined)}
                menu={{
                  teamId: page.teamId,
                  canManage: page.canManage,
                  busy: pending,
                  onOpen: (tab) => open(item.id, tab),
                  onRename: () => {
                    setRenameTarget(item);
                    setRenameValue(item.title);
                  },
                  onDuplicate: () =>
                    runMutation(() => duplicateQuestionnaire(page.teamId, item.id), (r) => r.id && open(r.id)),
                  onShare: () => setShareTarget(item),
                  onPublish: () => runMutation(() => publishQuestionnaire(page.teamId, item.id)),
                  onClose: () => runMutation(() => closeQuestionnaire(page.teamId, item.id)),
                  onDelete: () => setPendingDelete(item),
                }}
              />
            ))
          )}
        </div>

        {page.pagination.total > page.pagination.pageSize && (
          <div className="card" style={{ padding: 0 }}>
            <PaginationFooter pagination={page.pagination} busy={loading} onPage={setPageNumber} />
          </div>
        )}

        <AutomationsCard teamId={page.teamId} gate={page.gate} refreshKey={refreshKey} />

        <Dialog open={renameTarget !== null} onOpenChange={(o) => !o && setRenameTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                const target = renameTarget;
                if (!target || !renameValue.trim()) return;
                setRenameTarget(null);
                runMutation(() => renameQuestionnaire(page.teamId, target.id, renameValue));
              }}
            >
              <DialogHeader>
                <DialogTitle>Rename questionnaire</DialogTitle>
                <DialogDescription>This is the name you see in your list.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="rename-title">Name</Label>
                <Input
                  id="rename-title"
                  value={renameValue}
                  maxLength={QUESTIONNAIRE_LIMITS.titleMax}
                  onChange={(event) => setRenameValue(event.target.value)}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!renameValue.trim()}>
                  Save
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {shareTarget && (
          <ShareDialog
            open
            onOpenChange={(openState) => {
              if (!openState) setShareTarget(null);
            }}
            token={shareTarget.publicToken}
            title={shareTarget.title}
            status={shareTarget.status}
          />
        )}

        <AlertDialog open={pendingDelete !== null} onOpenChange={(o) => !o && setPendingDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this questionnaire?</AlertDialogTitle>
              <AlertDialogDescription>
                &ldquo;{pendingDelete?.title}&rdquo;
                {pendingDelete && pendingDelete.responseCount > 0
                  ? ` and its ${pendingDelete.responseCount} response${pendingDelete.responseCount === 1 ? "" : "s"} will be deleted. Export them first if you need them. This cannot be undone.`
                  : " will be deleted. Its link stops working straight away. This cannot be undone."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-white hover:bg-destructive/90"
                onClick={() => {
                  const target = pendingDelete;
                  setPendingDelete(null);
                  if (target) runMutation(() => deleteQuestionnaire(page.teamId, target.id));
                }}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
      </div>
    </TooltipProvider>
  );
}

type CardMenuProps = {
  teamId: string;
  canManage: boolean;
  busy: boolean;
  onOpen: (tab?: string) => void;
  onRename: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  onPublish: () => void;
  onClose: () => void;
  onDelete: () => void;
};

/**
 * One questionnaire: a coloured header (status top-left, its score
 * bottom-left), then the name and a line of detail; the ⋯ button opens the
 * card's menu. The header reserves room on the right for that button.
 */
function QuestionnaireCard({
  item,
  menu,
  onOpen,
}: {
  item: QuestionnaireSummary;
  menu: CardMenuProps;
  onOpen: () => void;
}) {
  const hasResponses = item.responseCount > 0;
  const statusLabel =
    item.status === "published" ? "Active" : item.status === "draft" ? "Draft" : "Closed";

  return (
    <div className="qcard">
      <button type="button" className="qopen" onClick={onOpen}>
        <span className={`hd ${artClass(item.template)}`}>
          <span className="st">{statusLabel}</span>
          {item.headline ? (
            <span className="sc num">
              <small>{item.headline.label}</small>
              {item.headline.value}
            </span>
          ) : hasResponses ? (
            <span className="sc num">
              <small>Responses</small>
              {item.responseCount}
            </span>
          ) : (
            <span className="sc" style={{ fontSize: 14 }}>
              {item.status === "published" ? "Waiting for answers" : "Not published"}
            </span>
          )}
        </span>
        <span className="bd">
          <b>{item.title}</b>
          <span>
            {item.questionCount} question{item.questionCount === 1 ? "" : "s"} ·{" "}
            {item.updatedAt ? `Updated ${relativeDate(item.updatedAt)}` : `Created ${relativeDate(item.createdAt)}`}
          </span>
          <span className="rs num">
            {item.responseCount} response{item.responseCount === 1 ? "" : "s"}
          </span>
        </span>
      </button>
      <CardMenu item={item} {...menu} />
    </div>
  );
}

/** The ⋯ button and its menu. */
function CardMenu({ item, ...actions }: { item: QuestionnaireSummary } & CardMenuProps) {
  const { teamId, canManage, busy } = actions;
  const hasResponses = item.responseCount > 0;
  const status: QuestionnaireStatus = item.status;
  const locked = !canManage || busy;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="kebab" aria-label={`More options for ${item.title}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={() => actions.onOpen()}>
          <ExternalLink /> Open
        </DropdownMenuItem>
        <DropdownMenuItem disabled={locked} onSelect={actions.onRename}>
          <Pencil /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem disabled={locked} onSelect={actions.onDuplicate}>
          <Copy /> Duplicate
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={actions.onShare}>
          <Share2 /> Share (link and QR code)
        </DropdownMenuItem>
        {status === "published" && (
          <DropdownMenuItem onSelect={() => void copyPublicLink(item.publicToken)}>
            <Link2 /> Copy link
          </DropdownMenuItem>
        )}
        {hasResponses && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => actions.onOpen("report")}>
              <BarChart3 /> View report
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                window.location.href = `/api/questionnaires/${item.id}/export?team=${encodeURIComponent(teamId)}`;
              }}
            >
              <FileSpreadsheet /> Export to Excel
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        {status === "draft" && (
          <DropdownMenuItem disabled={locked} onSelect={actions.onPublish}>
            <Send /> Publish
          </DropdownMenuItem>
        )}
        {status === "published" && (
          <DropdownMenuItem disabled={locked} onSelect={actions.onClose}>
            <CircleSlash /> Stop accepting answers
          </DropdownMenuItem>
        )}
        {status === "closed" && (
          <DropdownMenuItem disabled={locked} onSelect={actions.onPublish}>
            <RotateCcw /> Reopen for answers
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          disabled={locked} onSelect={actions.onDelete}
        >
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
