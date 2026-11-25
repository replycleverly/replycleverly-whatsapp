"use client";

import { editorStageBackground } from "@/lib/questionnaires/color";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ShieldOff } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import "@/components/questionnaires/questionnaires.css";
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
import { PublicQuestionnaireForm } from "@/components/questionnaires/public-questionnaire-form";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  closeQuestionnaire,
  fetchQuestionnaireEditorData,
  fetchQuestionnaireReport,
  publishQuestionnaire,
  regenerateQuestionnaireLink,
  saveQuestionnaire,
} from "@/lib/questionnaires/actions";
import {
  QUESTIONNAIRE_LIMITS as L,
  type QuestionDefinition,
} from "@/lib/questionnaires/definitions";
import {
  canAddQuestion,
  insertAt,
  questionCount,
} from "@/lib/questionnaires/draft";
import { libraryEntry, questionFromLibrary } from "@/lib/questionnaires/library";
import { MANAGE_DENIED_MESSAGE } from "@/lib/questionnaires/messages";
import type {
  PublicQuestionnaire,
  QuestionnaireEditorData,
  QuestionnairePageError,
  QuestionnaireReportData,
} from "@/lib/questionnaires/types";
import { normalizeQuestionnaireContent } from "@/lib/questionnaires/validation";

import { BuilderCanvas } from "./builder/canvas";
import { CustomersView } from "./builder/customers-view";
import { ReportView } from "./builder/report-view";
import { BuilderSidePanel } from "./builder/side-panel";
import type { Draft } from "./builder/types";
import { ShareDialog } from "./share-dialog";

type TabKey = "build" | "preview" | "report" | "customers";
const TAB_KEYS: TabKey[] = ["build", "preview", "report", "customers"];

function isError(
  data: QuestionnaireEditorData | QuestionnairePageError,
): data is QuestionnairePageError {
  return "message" in data;
}

function toDraft(data: QuestionnaireEditorData): Draft {
  const q = data.questionnaire;
  return {
    title: q.title,
    description: q.description ?? "",
    thankYouMessage: q.thankYouMessage ?? "",
    questions: q.questions,
    settings: q.settings,
  };
}

export function QuestionnaireBuilder({
  questionnaireId,
}: {
  questionnaireId: string;
}) {
  const { selectedTeamId } = useSelectedTeam();
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") as TabKey | null;

  const [data, setData] = useState<
    QuestionnaireEditorData | QuestionnairePageError | null
  >(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [tab, setTab] = useState<TabKey>(
    initialTab && TAB_KEYS.includes(initialTab) ? initialTab : "build",
  );
  const [report, setReport] = useState<
    QuestionnaireReportData | QuestionnairePageError | null
  >(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const [confirmNewLink, setConfirmNewLink] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [device, setDevice] = useState<"computer" | "mobile">("computer");
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    if (!selectedTeamId) return;
    const result = await fetchQuestionnaireEditorData(selectedTeamId, questionnaireId);
    setData(result);
    if (!isError(result)) {
      const next = toDraft(result);
      setDraft(next);
      setSavedSnapshot(JSON.stringify(next));
    }
  }, [selectedTeamId, questionnaireId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The Report tab reads the latest answers each time it opens. The Customers
  // tab pages its own rows from the server.
  useEffect(() => {
    if (tab !== "report" || !selectedTeamId) return;
    let cancelled = false;
    void fetchQuestionnaireReport(selectedTeamId, questionnaireId).then((result) => {
      if (!cancelled) setReport(result);
    });
    return () => {
      cancelled = true;
    };
  }, [tab, selectedTeamId, questionnaireId]);

  const changeTab = (next: string) => {
    const key = next as TabKey;
    setTab(key);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", key);
    window.history.replaceState(null, "", url.toString());
  };

  const dirty = draft !== null && JSON.stringify(draft) !== savedSnapshot;

  // Don't let an accidental tab close throw away an unsaved form.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // The same rule the server applies, run here so Save can say what's wrong.
  const validation = useMemo(
    () => (draft ? normalizeQuestionnaireContent(draft) : null),
    [draft],
  );
  const validationError =
    validation && "error" in validation ? validation.error : null;

  const page = data && !isError(data) ? data : null;

  if (data && isError(data)) {
    return (
      <div className="rcx space-y-4">
        <BackButton />
        <Alert variant="destructive">
          <ShieldOff className="h-4 w-4" />
          <AlertTitle>
            {data.notFound ? "Questionnaire not found" : "Questionnaire unavailable"}
          </AlertTitle>
          <AlertDescription>{data.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!page || !draft) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-12 w-96" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const q = page.questionnaire;
  const readOnly = !page.canManage;

  const update = (patch: Partial<Draft>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  const addFromLibrary = (id: string) => {
    const entry = libraryEntry(id);
    if (!entry) return;
    if (!canAddQuestion(draft.questions)) {
      toast.error(`A questionnaire can have at most ${L.questionsMax} questions.`);
      return;
    }
    const company = draft.settings.look.company?.trim() || page.teamName;
    update({
      questions: insertAt(
        draft.questions,
        questionFromLibrary(entry, company),
        draft.questions.length,
      ),
    });
  };

  /** Save, then run `then` (publish) only if the save worked. */
  const save = (then?: () => Promise<{ error?: string; success?: string }>) => {
    startTransition(async () => {
      if (dirty) {
        const result = await saveQuestionnaire(page.teamId, q.id, {
          title: draft.title,
          description: draft.description,
          thankYouMessage: draft.thankYouMessage,
          questions: draft.questions,
          settings: draft.settings,
        });
        if (result.error) {
          toast.error(result.error);
          return;
        }
        if (!then) toast.success(result.success ?? "Saved.");
      }
      if (then) {
        const result = await then();
        if (result.error) {
          toast.error(result.error);
          await load();
          return;
        }
        if (result.success) toast.success(result.success);
        setJustPublished(true);
        setShareOpen(true);
      }
      await load();
    });
  };

  const run = (action: () => Promise<{ error?: string; success?: string }>) => {
    startTransition(async () => {
      const result = await action();
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.success) toast.success(result.success);
      await load();
    });
  };

  const count = questionCount(draft.questions);
  const publishBlockedReason = readOnly
    ? MANAGE_DENIED_MESSAGE
    : !page.gate.allowed
      ? page.gate.reason
      : validationError
        ? validationError
        : count === 0
          ? "Add at least one question before publishing."
          : null;
  const saveBlockedReason = readOnly ? MANAGE_DENIED_MESSAGE : validationError;

  const previewQuestionnaire: PublicQuestionnaire = {
    token: "preview",
    title: draft.title.trim() || "Untitled questionnaire",
    description: draft.description.trim() || null,
    questions: draft.questions.map((question: QuestionDefinition) =>
      question.type !== "section" && !question.label.trim()
        ? { ...question, label: "Untitled question" }
        : question,
    ),
    settings: draft.settings,
    businessName: page.teamName,
  };

  const tabs: [TabKey, string][] = [
    ["build", "Build"],
    ["preview", "Preview"],
    ["report", "Report"],
    ["customers", "Customers"],
  ];

  return (
    <TooltipProvider>
      <div className="rcx" style={{ display: "grid", gap: 16 }}>
        <div className="ph">
          <div className="t">
            <BackButton />
            <label className="lbl" htmlFor="q-name">
              Questionnaire name
            </label>
            <h1>
              <input
                id="q-name"
                type="text"
                value={draft.title}
                maxLength={L.titleMax}
                disabled={readOnly}
                placeholder="Enter a questionnaire name"
                aria-label="Questionnaire name"
                onChange={(event) => update({ title: event.target.value })}
              />
              <span className={`pill${q.status === "published" ? " live" : ""}`}>
                {q.status === "published" ? "Accepting responses" : q.status === "closed" ? "Closed" : "Draft"}
              </span>
              {dirty && <span className="note">Unsaved changes</span>}
            </h1>
            <p>
              {q.responseCount} response{q.responseCount === 1 ? "" : "s"} · Build your questions,
              share the link or QR code, and see the results.
            </p>
          </div>
          <div className="actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setJustPublished(false);
                setShareOpen(true);
              }}
            >
              Share
            </Button>
            <BlockedTooltip reason={saveBlockedReason}>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(saveBlockedReason) || !dirty || pending}
                onClick={() => save()}
              >
                {pending ? "Saving…" : "Save"}
              </Button>
            </BlockedTooltip>
            {q.status === "published" ? (
              <BlockedTooltip reason={readOnly ? MANAGE_DENIED_MESSAGE : null}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={readOnly || pending}
                  onClick={() => run(() => closeQuestionnaire(page.teamId, q.id))}
                >
                  Stop accepting responses
                </Button>
              </BlockedTooltip>
            ) : (
              <BlockedTooltip reason={publishBlockedReason}>
                <Button
                  type="button"
                  disabled={Boolean(publishBlockedReason) || pending}
                  onClick={() => save(() => publishQuestionnaire(page.teamId, q.id))}
                >
                  {q.status === "closed" ? "Reopen" : "Publish"}
                </Button>
              </BlockedTooltip>
            )}
          </div>
        </div>

        {!page.gate.allowed && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Not collecting responses</AlertTitle>
            <AlertDescription>
              {page.gate.reason} You can still edit this questionnaire and read its responses.
            </AlertDescription>
          </Alert>
        )}

        {q.status === "published" && q.responseCount > 0 && !readOnly && (
          <p className="hint">
            This questionnaire already has responses. Changes you save apply to new
            responses only; earlier answers keep the questions they were given.
          </p>
        )}

        <Tabs value={tab} onValueChange={changeTab} className="border-b">
          <TabsList variant="line" aria-label="Sections" className="h-auto justify-start">
            {tabs.map(([key, label]) => (
              <TabsTrigger key={key} value={key} className="flex-none px-4 py-2">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {tab === "build" && (
          <section className="build" aria-label="Build">
            <main>
              <BuilderCanvas
                draft={draft}
                businessName={page.teamName}
                readOnly={readOnly}
                onDraft={update}
              />
              {validationError && count > 0 && (
                <p className="hint" style={{ color: "var(--detractor)", marginTop: 8 }}>
                  {validationError}
                </p>
              )}
            </main>
            <BuilderSidePanel
              draft={draft}
              businessName={page.teamName}
              readOnly={readOnly}
              onDraft={update}
              onAddLibrary={addFromLibrary}
            />
          </section>
        )}

        {tab === "preview" && (
          <section className="pv" aria-label="Preview">
            <div className="pvbar">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={device}
                onValueChange={(value) => value && setDevice(value as "computer" | "mobile")}
                aria-label="Preview device"
              >
                <ToggleGroupItem value="computer">Computer</ToggleGroupItem>
                <ToggleGroupItem value="mobile">Mobile</ToggleGroupItem>
              </ToggleGroup>
              <Button type="button" variant="outline" size="sm" onClick={() => setPreviewKey((n) => n + 1)}>
                Start over
              </Button>
            </div>
            <div className="stage" style={{ background: editorStageBackground(draft.settings.look) }}>
              <div className={`device${device === "mobile" ? " mobile" : ""}`}>
                <PublicQuestionnaireForm
                  key={`${previewKey}-${draft.settings.shuffle}`}
                  questionnaire={previewQuestionnaire}
                  preview={{ thankYou: draft.thankYouMessage }}
                />
              </div>
            </div>
            <p className="hint" style={{ textAlign: "center" }}>
              This is what customers see. Nothing you enter here is saved or sent.
            </p>
          </section>
        )}

        {tab === "report" && <ReportArea report={report} />}
        {tab === "customers" && selectedTeamId && (
          <CustomersView teamId={selectedTeamId} questionnaire={q} />
        )}

        <ShareDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          token={q.publicToken}
          title={draft.title}
          status={q.status}
          justPublished={justPublished}
          fromBuilder
          onNewLink={readOnly ? undefined : () => setConfirmNewLink(true)}
        />

        <AlertDialog open={confirmNewLink} onOpenChange={setConfirmNewLink}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Create a new link?</AlertDialogTitle>
              <AlertDialogDescription>
                The current link and QR code stop working straight away. Anyone holding
                them will see that the questionnaire isn&apos;t available. Use this if the
                link was shared somewhere it shouldn&apos;t have been.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmNewLink(false);
                  run(() => regenerateQuestionnaireLink(page.teamId, q.id));
                }}
              >
                Create new link
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}

function ReportArea({ report }: { report: QuestionnaireReportData | QuestionnairePageError | null }) {
  if (!report) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if ("message" in report) {
    return (
      <Alert variant="destructive">
        <ShieldOff className="h-4 w-4" />
        <AlertTitle>Results unavailable</AlertTitle>
        <AlertDescription>{report.message}</AlertDescription>
      </Alert>
    );
  }
  return <ReportView report={report} />;
}

function BackButton() {
  return (
    <Link href="/dashboard/questionnaires" className="back">
      <span aria-hidden="true" style={{ fontSize: 20, lineHeight: 1 }}>
        ←
      </span>{" "}
      All questionnaires
    </Link>
  );
}

/** Wraps a possibly-disabled control so its reason still shows on hover. */
function BlockedTooltip({
  reason,
  children,
}: {
  reason: string | null;
  children: React.ReactNode;
}) {
  if (!reason) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{children}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{reason}</TooltipContent>
    </Tooltip>
  );
}
