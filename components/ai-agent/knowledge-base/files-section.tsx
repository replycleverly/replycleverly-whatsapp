"use client";

/**
 * Knowledge Base — Files tab: drop-zone upload, server-paginated + searchable
 * file list with per-item status pills, the extracted-chunks side panel, and
 * the delete confirmation. Owns its list state; the parent triggers reloads
 * (poller / manual refresh / post-upload) by bumping `refreshTick`.
 */

import { Eye, Loader2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { listKnowledgeFilesPageAction } from "@/lib/knowledge/actions";
import type { KnowledgeDocTag, KnowledgeRow } from "@/lib/knowledge/types";
import {
  describeTypes,
  formatLimitMb,
  type KnowledgeUploadLimits,
} from "@/lib/knowledge/upload-limits";
import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";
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

import { FileChunksPanel } from "../file-chunks-panel";
import {
  formatBytes,
  formatCreatedAt,
  isRowOpenable,
  settleAction,
} from "./kb-utils";
import { KbInfo, KbRefreshButton, StatusPill } from "./kb-widgets";

type FilesSectionProps = {
  teamId: string;
  /** Why uploads are refused right now, or null when they aren't. Locks the
   *  drop zone the same way an in-flight upload does; the banner above the tabs
   *  carries the explanation. */
  uploadsDisabledReason: string | null;
  /** The platform's current size cap and allowed types, for the drop-zone hint. */
  limits: KnowledgeUploadLimits;
  entitlements: KnowledgeBaseEntitlements;
  /** Bumped by the parent (poller / manual refresh / upload) to reload the list. */
  refreshTick: number;
  isUploadingFiles: boolean;
  onFilesSelected: (files: FileList | null) => void;
  deleteRow: (rowId: string, tag: KnowledgeDocTag) => Promise<void>;
  openFailedRowId: string | null;
  toggleFailedRow: (rowId: string) => void;
  /** Re-check Cloud Run indexing status (shared with the other cloud-run tabs). */
  onRefresh: () => void;
  isRefreshing: boolean;
};

const FILES_PAGE_SIZE = 10;

export function FilesSection({
  teamId,
  uploadsDisabledReason,
  limits,
  entitlements,
  refreshTick,
  isUploadingFiles,
  onFilesSelected,
  deleteRow,
  openFailedRowId,
  toggleFailedRow,
  onRefresh,
  isRefreshing,
}: FilesSectionProps) {
  const [fileItems, setFileItems] = useState<KnowledgeRow[]>([]);
  const [fileTotal, setFileTotal] = useState(0);
  const [filePage, setFilePage] = useState(1);
  const [fileSearchInput, setFileSearchInput] = useState("");
  const [fileSearch, setFileSearch] = useState("");
  const [filesLoading, setFilesLoading] = useState(false);
  // Source row whose extracted-chunks side panel is open (null = closed).
  const [openFileRow, setOpenFileRow] = useState<KnowledgeRow | null>(null);
  // File pending delete confirmation (drives the confirm dialog before delete).
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const loadFilesPage = useCallback(async () => {
    setFilesLoading(true);
    const result = await settleAction(
      () =>
        listKnowledgeFilesPageAction(teamId, {
          page: filePage,
          pageSize: FILES_PAGE_SIZE,
          search: fileSearch,
        }),
      "Couldn't load your files. Please try again.",
    );
    setFilesLoading(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setFileItems(result.items);
    setFileTotal(result.totalCount);
  }, [teamId, filePage, fileSearch]);

  // Debounce the Files search box.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setFileSearch(fileSearchInput.trim());
      setFilePage(1);
    }, 350);
    return () => window.clearTimeout(id);
  }, [fileSearchInput]);

  // Reload on paging/search changes AND whenever the parent bumps refreshTick
  // (indexing poller, manual Refresh, post-upload).
  useEffect(() => {
    void loadFilesPage();
  }, [loadFilesPage, refreshTick]);

  const filesPageCount = Math.max(1, Math.ceil(fileTotal / FILES_PAGE_SIZE));

  /** The drop zone is inert while an upload is running OR while the gate is
   *  shut — two different reasons, one identical lock. */
  const uploadLocked = isUploadingFiles || uploadsDisabledReason !== null;

  return (
    <div>
      <AlertDialog
        open={confirmDeleteFile !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteFile(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              Delete file?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &ldquo;{confirmDeleteFile?.name}&rdquo; will be removed from your
              knowledge base and the AI will stop using it. This can&rsquo;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[10px] border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = confirmDeleteFile;
                setConfirmDeleteFile(null);
                if (target) {
                  void (async () => {
                    await deleteRow(target.id, "FILE");
                    await loadFilesPage();
                  })();
                }
              }}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FileChunksPanel
        teamId={teamId}
        kbEntitlements={entitlements}
        file={openFileRow}
        onClose={() => setOpenFileRow(null)}
      />

      <KbInfo>
        Upload business documents, policies, menus, catalogs, SOPs, FAQs,
        spreadsheets, and operational files so the AI can learn and respond
        using your business knowledge.
      </KbInfo>
      {/* Real file input wrapped in label for reliable cross-browser click */}
      <label
        htmlFor="kbFileInput"
        title={uploadsDisabledReason ?? undefined}
        style={{
          display: "block",
          marginBottom: 16,
          cursor: uploadLocked ? "not-allowed" : "pointer",
          // Locks both click-to-browse and drag-drop while uploading — and the
          // same way while the KB-upload gate is shut, so the drop target can't
          // start an upload the server would only refuse.
          pointerEvents: uploadLocked ? "none" : "auto",
          opacity: uploadLocked ? 0.6 : 1,
        }}
      >
        <input
          type="file"
          id="kbFileInput"
          multiple
          disabled={uploadLocked}
          accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.gif"
          style={{ display: "none" }}
          onChange={(event) => {
            onFilesSelected(event.target.files);
            event.target.value = "";
          }}
        />
        <div
          className="biz-upload-zone"
          style={{ padding: "36px 20px", cursor: "pointer" }}
          onDragOver={(event) => {
            event.preventDefault();
            event.currentTarget.style.borderColor = "var(--accent)";
            event.currentTarget.style.background = "var(--accent-softest)";
          }}
          onDragLeave={(event) => {
            event.currentTarget.style.borderColor = "";
            event.currentTarget.style.background = "";
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.currentTarget.style.borderColor = "";
            event.currentTarget.style.background = "";
            onFilesSelected(event.dataTransfer.files);
          }}
        >
          <i
            className="ti ti-cloud-upload"
            style={{
              fontSize: 36,
              color: "var(--text-dim)",
              marginBottom: 10,
              display: "block",
            }}
            aria-hidden
          />
          <div
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text-medium)",
              marginBottom: 5,
            }}
          >
            Drop files here or{" "}
            <span
              style={{
                color: "var(--accent)",
                textDecoration: "underline",
              }}
            >
              browse to upload
            </span>
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
            Supports {describeTypes(limits.allowedFileTypes).join(" · ")} · Max{" "}
            {formatLimitMb(limits.maxFileBytes)} per file
          </div>
        </div>
      </label>


      {/* Manual refresh on top of the search box, right-aligned. The button
          matches the search input's height (same padding/font as .form-input)
          for a consistent row. */}
      <div style={{ marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <KbRefreshButton
            onRefresh={onRefresh}
            isRefreshing={isRefreshing}
            style={{ padding: "10px 14px", fontSize: 14 }}
          />
        </div>
        <div style={{ position: "relative", marginTop: 10 }}>
          <i
            className="ti ti-search"
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-dim)",
              fontSize: 15,
            }}
            aria-hidden
          />
          <input
            type="text"
            value={fileSearchInput}
            onChange={(e) => setFileSearchInput(e.target.value)}
            placeholder="Search files by name…"
            className="form-input"
            style={{ width: "100%", paddingLeft: 34 }}
          />
        </div>
      </div>

      <div
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          overflow: "hidden",
          marginTop: 12,
          marginBottom: 12,
        }}
      >
        {filesLoading && fileItems.length === 0 ? (
          <div
            style={{
              padding: 28,
              display: "flex",
              justifyContent: "center",
              color: "var(--text-muted)",
            }}
          >
            <Loader2 className="size-5 animate-spin" aria-hidden />
          </div>
        ) : fileItems.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center" }}>
            <i
              className="ti ti-files"
              style={{
                fontSize: 28,
                color: "var(--text-dim)",
                marginBottom: 8,
                display: "block",
              }}
              aria-hidden
            />
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                color: "var(--text-medium)",
                marginBottom: 4,
              }}
            >
              {fileSearch
                ? "No files match your search"
                : "No files uploaded yet"}
            </div>
            <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
              The AI automatically processes and references the content when
              responding to customer conversations.
            </div>
          </div>
        ) : (
          fileItems.map((doc, index) => (
            <div
              key={doc.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "12px 16px",
                borderBottom:
                  index === fileItems.length - 1
                    ? "none"
                    : "1px solid var(--border-soft)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {doc.uploadedContent?.title ?? doc.fileMeta?.name ?? "File"}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    display: "flex",
                    alignItems: "center",
                    flexWrap: "wrap",
                    columnGap: 8,
                    rowGap: 4,
                    marginTop: 3,
                  }}
                >
                  {formatBytes(doc.fileMeta?.size)}
                  {formatCreatedAt(doc.createdAt) ? (
                    <span style={{ whiteSpace: "nowrap" }}>
                      Added {formatCreatedAt(doc.createdAt)}
                    </span>
                  ) : null}
                  <StatusPill
                    row={doc}
                    isFailedOpen={openFailedRowId === doc.id}
                    onToggleFailed={toggleFailedRow}
                  />
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                {/* Details (extracted chunks) — only for successfully processed
                    files; PENDING/FAILED rows have nothing to open, so the eye
                    is hidden and the status pill is the only interaction. */}
                {isRowOpenable(doc) ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: "6px 10px" }}
                    aria-label="View details"
                    title="View extracted content"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenFileRow(doc);
                    }}
                  >
                    <Eye className="size-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "6px 10px" }}
                  aria-label="Remove file"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteFile({
                      id: doc.id,
                      name:
                        doc.uploadedContent?.title ??
                        doc.fileMeta?.name ??
                        "this file",
                    });
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pager */}
      {filesPageCount > 1 ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            maxWidth: 700,
            marginBottom: 16,
            fontSize: 13,
            color: "var(--text-muted)",
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 12px" }}
            disabled={filePage <= 1}
            onClick={() => setFilePage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <span>
            Page {filePage} of {filesPageCount} · {fileTotal} file
            {fileTotal === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 12px" }}
            disabled={filePage >= filesPageCount}
            onClick={() => setFilePage((p) => Math.min(filesPageCount, p + 1))}
          >
            Next
          </button>
        </div>
      ) : null}

      {/* Files index automatically on upload (server-side: R2 → Cloud Run,
          or inline for legacy types). The status pills below reflect
          progress — no manual "Train" step is needed. */}
    </div>
  );
}
