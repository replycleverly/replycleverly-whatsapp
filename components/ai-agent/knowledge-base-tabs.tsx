"use client";

/**
 * Knowledge Base — orchestrator. Owns the CROSS-TAB state only: the shared
 * rows fetch (stats + Text/Links/FAQs/CTAs lists), the busy/dirty pipeline,
 * the shared delete + file-upload flows with their blocking overlays, and the
 * realtime status subscription. Each tab's UI lives in its own component under
 * ./knowledge-base/ — self-paginating sections (Files / Images / Offers) own
 * their list state and reload when `refreshTick` bumps.
 *
 * Sections stay MOUNTED and are hidden via the `hidden` attribute when their
 * tab is not active, so per-tab form/list state survives tab switches exactly
 * like it did when all state lived in this file.
 */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  createKnowledgeFileUploadAction,
  deleteKnowledgeRowAction,
  fetchKnowledgeBootstrapAction,
  fetchKnowledgeRows,
  finalizeKnowledgeFileUploadAction,
  saveKnowledgeTextAction,
  uploadKnowledgeFileAction,
} from "@/lib/knowledge/actions";
import {
  DEFAULT_KNOWLEDGE_UPLOAD_LIMITS,
  PRESIGN_THRESHOLD_BYTES,
  type KnowledgeUploadLimits,
} from "@/lib/knowledge/upload-limits";
import type {
  KnowledgeDocTag,
  KnowledgeMutationResult,
  KnowledgeRow,
} from "@/lib/knowledge/types";
import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import {
  BASE_KNOWLEDGE_BASE,
  type KnowledgeBaseEntitlements,
} from "@/lib/plans/entitlements";
import { cn } from "@/lib/utils";

import { KbChipsSkeleton, KbStatsSkeleton } from "./kb-shared";
import { AiAssistSection } from "./knowledge-base/ai-assist-section";
import { CtasSection } from "./knowledge-base/ctas-section";
import { FaqsSection } from "./knowledge-base/faqs-section";
import { FilesSection } from "./knowledge-base/files-section";
import { ImagesSection } from "./knowledge-base/images-section";
import {
  ALL_TAGS,
  minPlanFor,
  settleAction,
  TAB_CAPABILITY,
  uploadFailureMessage,
} from "./knowledge-base/kb-utils";
import { useKnowledgeRealtime } from "./knowledge-base/use-knowledge-realtime";
import {
  LockedTabNotice,
  ProgressWindow,
  UploadProgressWindow,
  UploadsDisabledNotice,
} from "./knowledge-base/kb-widgets";
import { LinksSection } from "./knowledge-base/links-section";
import { OffersSection } from "./knowledge-base/offers-section";
import { TextSection } from "./knowledge-base/text-section";

type KnowledgeBaseTabsProps = {
  teamId: string;
  /** Resolved plan id for the org (e.g. "free", "starter"). */
  planId: string;
  /** Knowledge-base tab capabilities allowed by the resolved plan. */
  kbEntitlements: KnowledgeBaseEntitlements;
  knowledgeBaseTab: KnowledgeBaseTab;
  onKnowledgeBaseTabChange: (tab: KnowledgeBaseTab) => void;
};

const KB_TABS: { value: KnowledgeBaseTab; label: string; icon: string }[] = [
  { value: "ai-assist", label: "AI Assist", icon: "ti-sparkles" },
  { value: "text", label: "Text", icon: "ti-text-size" },
  { value: "files", label: "Files", icon: "ti-file-upload" },
  { value: "links", label: "Links", icon: "ti-link" },
  { value: "faqs", label: "FAQs", icon: "ti-help-circle" },
  { value: "cta", label: "CTAs", icon: "ti-cursor-text" },
  { value: "image", label: "Image", icon: "ti-photo" },
  { value: "offers", label: "Upsell / Offers", icon: "ti-tag" },
];

export function KnowledgeBaseTabs({
  teamId,
  planId,
  kbEntitlements,
  knowledgeBaseTab,
  onKnowledgeBaseTabChange,
}: KnowledgeBaseTabsProps) {
  // Fall back to the locked base set if entitlements weren't supplied.
  const entitlements: KnowledgeBaseEntitlements =
    kbEntitlements ?? BASE_KNOWLEDGE_BASE;

  /** True when the resolved plan allows the given KB tab. */
  const isTabAllowed = useCallback(
    (tab: KnowledgeBaseTab) => entitlements[TAB_CAPABILITY[tab]],
    [entitlements],
  );

  const [rows, setRows] = useState<KnowledgeRow[]>([]);
  const [isLoadingRows, setIsLoadingRows] = useState(true);

  /**
   * Why this business may not add knowledge right now (its own upload switch is
   * off, or the platform-wide one is), or null when it may. This is the
   * AFFORDANCE only — every ingestion action re-checks the same rule server-side
   * and returns this same sentence, so a stale value here costs a round trip
   * and a toast, never a write that should have been refused.
   *
   * Starts null (controls enabled) so the panel never flashes a "paused" banner
   * at a business whose uploads are fine.
   */
  const [uploadsDisabledReason, setUploadsDisabledReason] = useState<
    string | null
  >(null);

  // The platform's file/image limits, for the hints in the upload panels. Starts
  // on the code defaults so the hint is never blank; replaced by the live values
  // once read. Display only — every upload action validates server-side.
  const [uploadLimits, setUploadLimits] = useState<KnowledgeUploadLimits>(
    DEFAULT_KNOWLEDGE_UPLOAD_LIMITS,
  );
  const [busyTag, setBusyTag] = useState<KnowledgeDocTag | null>(null);
  // File-upload progress: drives the blocking progress window + drop-zone lock.
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [uploadDone, setUploadDone] = useState(0);
  // Id of the knowledge row currently being deleted (drives the delete window).
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);

  // Bumped to tell the self-paginating sections (Files / Images) to reload —
  // by the indexing poller, the manual Refresh button, and post-upload.
  const [refreshTick, setRefreshTick] = useState(0);
  const bumpRefreshTick = useCallback(() => setRefreshTick((t) => t + 1), []);

  // Per-tab "dirty" flag: set when the user edits a tab's input but has NOT yet
  // clicked Save & Train. If they switch tabs while dirty, an amber banner asks
  // them to Save & Train; saving (or dismissing) clears it.
  const [dirtyTab, setDirtyTab] = useState<KnowledgeBaseTab | null>(null);
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);

  /** Mark the given tab dirty (called from each input's onChange/select). */
  const markDirty = useCallback((tab: KnowledgeBaseTab) => {
    setDirtyTab(tab);
  }, []);

  /** Clear the dirty flag + warning after a successful Save & Train. */
  const clearDirty = useCallback(() => {
    setDirtyTab(null);
    setShowUnsavedWarning(false);
  }, []);

  // Failed-reason popover: id of the row whose failure reason is open.
  const [openFailedRowId, setOpenFailedRowId] = useState<string | null>(null);

  /** Toggle the Failed-reason popover for a row (one open at a time). */
  const toggleFailedRow = useCallback((rowId: string) => {
    setOpenFailedRowId((current) => (current === rowId ? null : rowId));
  }, []);

  // Text tab — seeded from the shared rows fetch, so the state lives here.
  const [knowledgeText, setKnowledgeText] = useState("");
  const [isSavingText, setIsSavingText] = useState(false);

  const byTag = useCallback(
    (tag: KnowledgeDocTag) => rows.filter((row) => row.docTag === tag),
    [rows],
  );

  const loadRows = useCallback(async () => {
    setIsLoadingRows(true);
    // A throw here used to skip every setIsLoadingRows(false) below, leaving
    // the whole tab stuck on its skeleton with no explanation.
    const result = await settleAction(
      () => fetchKnowledgeRows(teamId, ALL_TAGS),
      "Couldn't load your knowledge base. Please refresh.",
    );
    if ("error" in result) {
      toast.error(result.error);
      setIsLoadingRows(false);
      return;
    }
    setRows(result.rows);
    const textRow = result.rows.find((row) => row.docTag === "TEXT");
    setKnowledgeText(textRow?.content ?? "");
    setIsLoadingRows(false);
  }, [teamId]);

  // Everything the panel opens with — the upload gate, the platform's upload
  // limits and the shared rows — arrives in ONE server round trip (they used to
  // be three actions, which Next.js runs one at a time).
  useEffect(() => {
    let cancelled = false;
    setIsLoadingRows(true);
    void (async () => {
      const boot = await settleAction(
        () => fetchKnowledgeBootstrapAction(teamId, ALL_TAGS),
        "Couldn't load your knowledge base. Please refresh.",
      );
      if (cancelled) return;
      if ("error" in boot) {
        toast.error(boot.error);
        setIsLoadingRows(false);
        return;
      }
      // A failed gate read leaves the controls enabled: the server is the
      // authority, and locking the panel because a status check hiccuped would
      // be a worse lie than letting the action refuse.
      setUploadsDisabledReason(
        boot.gate && !boot.gate.allowed ? boot.gate.reason : null,
      );
      // A failed limits read keeps the defaults already on screen.
      if (boot.limits) setUploadLimits(boot.limits);
      if ("error" in boot.rows) {
        toast.error(boot.rows.error);
      } else {
        setRows(boot.rows.rows);
        const textRow = boot.rows.rows.find((row) => row.docTag === "TEXT");
        setKnowledgeText(textRow?.content ?? "");
      }
      setIsLoadingRows(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  /**
   * Silent refresh (no loading flicker): re-reads the shared rows WITHOUT
   * toggling `isLoadingRows`, so the stats row and the upload-type tab chips
   * keep their rendered state instead of flashing back to their skeletons.
   * Used by the indexing poller and the manual Refresh button so items visibly
   * move Indexing → Ready/Failed and the uploaded content reloads.
   */
  const refreshRowsSilently = useCallback(async () => {
    // Stays silent on failure by design, but still goes through settleAction so
    // a throw resolves instead of escaping into its (discarded) callers.
    const result = await settleAction(
      () => fetchKnowledgeRows(teamId, ALL_TAGS),
      "Refresh failed.",
    );
    if ("error" in result) return;
    setRows(result.rows);
  }, [teamId]);

  // Manual reload — re-reads rows + tells the paginated sections to reload.
  // A fallback to re-check status if a realtime event was missed (e.g. the tab
  // was backgrounded or the socket dropped during processing).
  // Intentionally uses the SILENT refresh (not loadRows) so ONLY the uploaded
  // content reloads: loadRows flips `isLoadingRows`, which swaps the tab bar
  // for its skeleton chips — making the upload-type chips visibly "refresh"
  // rather than the content. Applies across every tab.
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      bumpRefreshTick();
      await refreshRowsSilently();
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshRowsSilently, bumpRefreshTick]);

  // Live status updates (replaces the old PENDING poller). The Cloud Run
  // extraction service broadcasts a Supabase Realtime event carrying the row's
  // doc_id + job_status when a document finishes processing — SUCCESS or FAILED.
  // On each event we re-read rows so items visibly move Indexing → Trained/Failed
  // and the extracted content reloads. Event-driven: no interval, no safety cap.
  const handleDocProcessed = useCallback(() => {
    void refreshRowsSilently();
    bumpRefreshTick();
  }, [refreshRowsSilently, bumpRefreshTick]);
  useKnowledgeRealtime(handleDocProcessed);

  // If the currently active tab is locked for this plan, fall back to "text"
  // (always allowed) so the panel never lands on a gated tab.
  useEffect(() => {
    if (!isTabAllowed(knowledgeBaseTab)) {
      onKnowledgeBaseTabChange("text");
    }
  }, [knowledgeBaseTab, isTabAllowed, onKnowledgeBaseTabChange]);

  function applyResult(result: KnowledgeMutationResult): boolean {
    if ("error" in result) {
      toast.error(result.error);
      return false;
    }
    if (result.rows && result.rows.length > 0) {
      setRows((current) => {
        const returnedTags = new Set(result.rows!.map((row) => row.docTag));
        const kept = current.filter((row) => !returnedTags.has(row.docTag));
        return [...kept, ...result.rows!];
      });
    } else {
      // An empty `rows` array means the refreshed docTag now has no items
      // (e.g. the last/only row of that tag was just deleted). The tag-set
      // merge above can't prune stale rows from an empty set, so reload the
      // full list to drop them. Also covers the no-`rows` case.
      void loadRows();
    }
    toast.success(result.success);
    return true;
  }

  async function handleSaveText() {
    setIsSavingText(true);
    const result = await settleAction(
      () => saveKnowledgeTextAction(teamId, knowledgeText),
      "Couldn't save your text. Please try again.",
    );
    setIsSavingText(false);
    if (applyResult(result)) {
      // Text is offloaded to Cloud Run server-side; the poller refreshes the
      // status pill. Clear this tab's dirty flag.
      clearDirty();
    }
  }

  /**
   * Shared funnel for every section's add/save mutation. `fn` is routed
   * through settleAction because a throw here used to skip `setBusyTag(null)`
   * entirely, leaving that tab's controls disabled until a page reload.
   */
  async function runTagged(
    tag: KnowledgeDocTag,
    fn: () => Promise<KnowledgeMutationResult>,
    onSuccess?: () => void,
  ) {
    setBusyTag(tag);
    const result = await settleAction(
      fn,
      "Couldn't save that. Please try again.",
    );
    setBusyTag(null);
    if (applyResult(result)) {
      // Processing is triggered server-side at write time; the poller continues
      // from the PENDING row and refreshes its status pill.
      clearDirty();
      onSuccess?.();
    }
  }

  /**
   * Delete a knowledge row of ANY sourceType (TEXT/FAQ/REFLINK/CTA/OFFER/
   * FILE/IMAGE) and ANY jobStatus (PENDING/SUCCESS/FAILED). Optimistically
   * removes the row from the list by id so it disappears immediately — this
   * works even when it's the last row of its docTag (where a tag-scoped
   * refresh returns an empty list) — then reconciles with the server result.
   */
  async function deleteRow(rowId: string, tag: KnowledgeDocTag) {
    // Ignore repeat clicks while a delete is already in flight.
    if (deletingRowId) return;
    setDeletingRowId(rowId);
    setBusyTag(tag);
    setRows((current) => current.filter((row) => row.id !== rowId));
    // settleAction, so a throw still clears deletingRowId below — otherwise the
    // "ignore repeat clicks" guard above stays latched and every later delete
    // on the page is silently dropped.
    const result = await settleAction(
      () => deleteKnowledgeRowAction(teamId, rowId, tag),
      "Couldn't delete that item. Please try again.",
    );
    setBusyTag(null);
    setDeletingRowId(null);
    if ("error" in result) {
      toast.error(result.error);
      // Restore the authoritative list so the row reappears on failure.
      void loadRows();
      return;
    }
    // Reconcile with the server (also prunes any related rows it refreshed).
    applyResult(result);
  }

  /**
   * Direct-to-R2 upload for a single large file (> the presign threshold).
   * Three hops, all metadata-only with our server:
   *   1. createKnowledgeFileUploadAction → presigned PUT URL (+ object key),
   *      after server-side validation and quota checks.
   *   2. PUT the raw file straight to R2 at that URL (the only large transfer,
   *      and it never touches Vercel).
   *   3. finalizeKnowledgeFileUploadAction → server confirms the object landed
   *      and writes the knowledge source row, which the R2-event indexing
   *      pipeline then picks up exactly like a streamed upload.
   * Throws on any failure so the caller's per-file catch surfaces it.
   */
  async function uploadFileDirectToR2(
    file: File,
    docTag: "FILE" | "FAQ_FILE",
  ) {
    const type = file.type || "application/octet-stream";
    const created = await createKnowledgeFileUploadAction(teamId, {
      name: file.name,
      size: file.size,
      type,
    });
    if ("error" in created) {
      // Validation / quota / permission / presign failure — surface and stop.
      toast.error(created.error);
      return;
    }

    const putResponse = await fetch(created.uploadUrl, {
      method: "PUT",
      // Must match the Content-Type the URL was signed with, or R2 rejects it.
      headers: { "Content-Type": created.contentType },
      body: file,
    });
    if (!putResponse.ok) {
      throw new Error(
        `Direct upload failed (${putResponse.status} ${putResponse.statusText}).`,
      );
    }

    const result = await finalizeKnowledgeFileUploadAction(teamId, {
      objectKey: created.objectKey,
      name: file.name,
      size: file.size,
      type,
      docTag,
    });
    applyResult(result);
  }

  /** Shared upload pipeline (Files tab drop-zone + FAQs document upload).
   *  `docTag` tags the source row: FAQs-tab uploads pass "FAQ_FILE" so the
   *  document (and its extracted Q&A chunks) lives under the FAQ tab, not Files. */
  function handleFilesSelected(
    files: FileList | null,
    docTag: "FILE" | "FAQ_FILE" = "FILE",
  ) {
    if (!files || files.length === 0) return;
    // Ignore new selections/drops while an upload is already running.
    if (isUploadingFiles) return;
    const list = Array.from(files);
    void (async () => {
      setBusyTag("FILE");
      setIsUploadingFiles(true);
      setUploadTotal(list.length);
      setUploadDone(0);
      try {
        for (const file of list) {
          // Per-file try/catch, for two reasons. applyResult only surfaces
          // errors the action RETURNS ({ error }); an action that THROWS —
          // the request never got there (offline), the platform rejected the
          // body as too large, the server 500'd — bypasses it entirely.
          // Without this the rejection escaped the `void`-discarded promise as
          // an unhandled rejection: the spinner cleared and the file simply
          // never appeared, with nothing shown to the user. Catching per file
          // also stops one bad file from silently abandoning the rest of a
          // multi-file selection.
          try {
            if (file.size > PRESIGN_THRESHOLD_BYTES) {
              // Large file: upload straight to R2 via a presigned URL so the
              // bytes never pass through Vercel's ~4.5 MB serverless body cap
              // (which a Server Action can't lift). We only exchange metadata
              // with our server — the file itself PUTs directly to R2.
              await uploadFileDirectToR2(file, docTag);
            } else {
              // Small file: stream through the Server Action as before.
              const payload = new FormData();
              payload.set("file", file);
              payload.set("docTag", docTag);
              const result = await uploadKnowledgeFileAction(teamId, payload);
              applyResult(result);
            }
          } catch (error) {
            toast.error(uploadFailureMessage(file, error));
          } finally {
            setUploadDone((done) => done + 1);
          }
        }
      } finally {
        setBusyTag(null);
        setIsUploadingFiles(false);
        // In `finally` so a failed upload still refreshes the list and clears
        // the dirty flag — these used to sit after the try and were skipped
        // entirely whenever an upload threw.
        clearDirty();
        bumpRefreshTick();
      }
      // File processing continues server-side (R2 → Cloud Run, or inline for
      // legacy types); the realtime subscription flips the pills.
    })();
  }

  const files = byTag("FILE");
  const links = byTag("REFLINK");
  const ctas = byTag("CTA_LINK");
  // FAQ rows split by docTag: manual Q/A entries are FAQ; FAQ-tab document
  // uploads are FAQ_FILE source rows WITH a file (their extracted chunk rows
  // are excluded from this fetch entirely).
  const faqRows = byTag("FAQ");
  const faqFiles = byTag("FAQ_FILE");

  const docCount = files.length + faqFiles.length + byTag("TEXT").length;
  const faqCount = faqRows.length;
  const urlCount = links.length;

  const activeTabLocked = !isTabAllowed(knowledgeBaseTab);

  /**
   * Tab-switch handler that warns (without blocking) when the current tab has
   * unsaved input. Switching away from a dirty tab raises the amber banner; the
   * banner persists until the user clicks Save & Train (clearDirty) or returns
   * to the dirty tab and saves. Switching back to the dirty tab hides it again.
   */
  function handleTabChange(next: KnowledgeBaseTab) {
    if (dirtyTab && next !== dirtyTab) {
      setShowUnsavedWarning(true);
    } else if (next === dirtyTab) {
      setShowUnsavedWarning(false);
    }
    onKnowledgeBaseTabChange(next);
  }

  // Tabs the user has opened so far — a section is not mounted (so it fetches
  // nothing) until its tab is first shown.
  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<KnowledgeBaseTab>>(
    () => new Set([knowledgeBaseTab]),
  );
  useEffect(() => {
    setOpenedTabs((current) =>
      current.has(knowledgeBaseTab)
        ? current
        : new Set(current).add(knowledgeBaseTab),
    );
  }, [knowledgeBaseTab]);
  const hasBeenOpened = (tab: KnowledgeBaseTab) => openedTabs.has(tab);

  /** True when `tab` is the visible (active + not plan-locked) section. */
  const isSectionVisible = (tab: KnowledgeBaseTab) =>
    knowledgeBaseTab === tab && !activeTabLocked;

  return (
    <div data-plan={planId}>
      <UploadProgressWindow
        open={isUploadingFiles}
        done={uploadDone}
        total={uploadTotal}
      />
      <ProgressWindow
        open={deletingRowId !== null}
        title="Deleting"
        message="Removing this item from your knowledge base…"
      />

      {/* Stats row — skeleton until the initial rows fetch resolves so the
          counts don't flash 0 → real value. */}
      {isLoadingRows ? (
        <KbStatsSkeleton />
      ) : (
        <div className="biz-kb-stats">
          <div className="biz-kb-stat">
            <div className="biz-kb-stat-num">{docCount}</div>
            <div className="biz-kb-stat-lbl">Total Documents</div>
          </div>
          <div className="biz-kb-stat">
            <div className="biz-kb-stat-num">{faqCount}</div>
            <div className="biz-kb-stat-lbl">FAQs Trained</div>
          </div>
          <div className="biz-kb-stat">
            <div className="biz-kb-stat-num">{urlCount}</div>
            <div className="biz-kb-stat-lbl">URLs Indexed</div>
          </div>
        </div>
      )}

      {/* Upload gate — shown on every tab while this business may not add
          knowledge. Carries the same sentence the server actions return. */}
      {uploadsDisabledReason ? (
        <UploadsDisabledNotice reason={uploadsDisabledReason} />
      ) : null}

      {/* Unsaved-changes warning — shown (without blocking) when the user
          switches away from a tab with unsaved input. Clears on Save & Train. */}
      {showUnsavedWarning && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            background: "rgba(255,184,0,0.12)",
            border: "1px solid var(--accent-border)",
            borderLeft: "4px solid var(--accent)",
            borderRadius: 10,
            padding: "12px 14px",
            marginBottom: 16,
          }}
        >
          <i
            className="ti ti-alert-triangle"
            style={{
              fontSize: 17,
              color: "var(--accent)",
              flexShrink: 0,
              marginTop: 1,
            }}
            aria-hidden
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: "var(--text-primary)",
                fontFamily: "'Bricolage Grotesque', sans-serif",
              }}
            >
              You have unsaved changes
            </div>
            <div
              style={{
                fontSize: 13,
                color: "var(--text-body)",
                lineHeight: 1.55,
                marginTop: 2,
              }}
            >
              Please click Save &amp; Train to update the knowledge base before
              moving forward.
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setShowUnsavedWarning(false)}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              color: "var(--text-muted)",
              padding: 2,
              flexShrink: 0,
              lineHeight: 1,
            }}
          >
            <i className="ti ti-x" style={{ fontSize: 15 }} aria-hidden />
          </button>
        </div>
      )}

      {/* Tab bar — skeleton chips while the initial rows fetch resolves. */}
      {isLoadingRows ? (
        <KbChipsSkeleton count={KB_TABS.length} />
      ) : (
        <div className="biz-kb-tabs">
          {KB_TABS.map((tab) => {
            const locked = !isTabAllowed(tab.value);
            return (
              <button
                key={tab.value}
                type="button"
                className={cn(
                  "biz-kb-tab",
                  knowledgeBaseTab === tab.value && "active",
                  locked && "is-locked",
                )}
                aria-disabled={locked}
                title={
                  locked
                    ? `Available on the ${minPlanFor(TAB_CAPABILITY[tab.value])} plan and above`
                    : undefined
                }
                style={
                  locked ? { opacity: 0.55, cursor: "not-allowed" } : undefined
                }
                onClick={() => {
                  // Locked tabs open the upgrade notice instead of the panel.
                  handleTabChange(tab.value);
                }}
              >
                <i
                  className={cn("ti", locked ? "ti-lock" : tab.icon)}
                  aria-hidden
                />{" "}
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Locked tab → upgrade notice; the matching section stays hidden. */}
      {activeTabLocked ? <LockedTabNotice tab={knowledgeBaseTab} /> : null}

      {/* A section mounts the first time its tab is opened and then STAYS
          mounted (list/form state survives tab switches); only the active one
          is shown. Mounting them all up front fired every tab's list fetch —
          files, images, offers — on open, each a separate queued server call. */}
      <div hidden={!isSectionVisible("ai-assist")}>
        {hasBeenOpened("ai-assist") ? (
          <>
            <AiAssistSection />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("text")}>
        {hasBeenOpened("text") ? (
          <>
            <TextSection
              uploadsDisabledReason={uploadsDisabledReason}
              isLoadingRows={isLoadingRows}
              knowledgeText={knowledgeText}
              setKnowledgeText={setKnowledgeText}
              isSavingText={isSavingText}
              onSave={() => void handleSaveText()}
              markDirty={markDirty}
              savedAt={byTag("TEXT")[0]?.createdAt ?? null}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("files")}>
        {hasBeenOpened("files") ? (
          <>
            <FilesSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
              limits={uploadLimits}
              entitlements={entitlements}
              refreshTick={refreshTick}
              isUploadingFiles={isUploadingFiles}
              onFilesSelected={handleFilesSelected}
              deleteRow={deleteRow}
              openFailedRowId={openFailedRowId}
              toggleFailedRow={toggleFailedRow}
              onRefresh={() => void handleManualRefresh()}
              isRefreshing={isRefreshing}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("links")}>
        {hasBeenOpened("links") ? (
          <>
            <LinksSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
              entitlements={entitlements}
              links={links}
              isLoadingRows={isLoadingRows}
              busyTag={busyTag}
              runTagged={runTagged}
              markDirty={markDirty}
              deleteRow={deleteRow}
              openFailedRowId={openFailedRowId}
              toggleFailedRow={toggleFailedRow}
              onRefresh={() => void handleManualRefresh()}
              isRefreshing={isRefreshing}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("faqs")}>
        {hasBeenOpened("faqs") ? (
          <>
            <FaqsSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
              faqRows={faqRows}
              faqFiles={faqFiles}
              entitlements={entitlements}
              isLoadingRows={isLoadingRows}
              busyTag={busyTag}
              runTagged={runTagged}
              markDirty={markDirty}
              deleteRow={deleteRow}
              onFilesSelected={(files) => handleFilesSelected(files, "FAQ_FILE")}
              onRowsChanged={() => void refreshRowsSilently()}
              openFailedRowId={openFailedRowId}
              toggleFailedRow={toggleFailedRow}
              onRefresh={() => void handleManualRefresh()}
              isRefreshing={isRefreshing}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("cta")}>
        {hasBeenOpened("cta") ? (
          <>
            <CtasSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
              ctas={ctas}
              isLoadingRows={isLoadingRows}
              busyTag={busyTag}
              runTagged={runTagged}
              markDirty={markDirty}
              deleteRow={deleteRow}
              onRowsChanged={() => void refreshRowsSilently()}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("image")}>
        {hasBeenOpened("image") ? (
          <>
            <ImagesSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
              limits={uploadLimits}
              refreshTick={refreshTick}
              deleteRow={deleteRow}
            />
          </>
        ) : null}
      </div>

      <div hidden={!isSectionVisible("offers")}>
        {hasBeenOpened("offers") ? (
          <>
            <OffersSection
              teamId={teamId}
              uploadsDisabledReason={uploadsDisabledReason}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
