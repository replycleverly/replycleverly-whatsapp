"use client";

/**
 * Knowledge Base — FAQs tab: manual Q&A entry or a document upload (routed
 * through the shared file-upload pipeline — Q&A pairs are extracted
 * server-side), plus the trained-FAQ list from the shared rows fetch.
 */

import { Loader2, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { addKnowledgeFaqAction } from "@/lib/knowledge/actions";
import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import type {
  KnowledgeDocTag,
  KnowledgeMutationResult,
  KnowledgeRow,
} from "@/lib/knowledge/types";
import { cn } from "@/lib/utils";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";

import { FaqEditPanel } from "../faq-edit-panel";
import { FileChunksPanel } from "../file-chunks-panel";
import { KbListSkeleton } from "../kb-shared";
import {
  downloadCsv,
  FAQ_MODE_MANUAL,
  FAQ_MODE_UPLOAD,
  FAQ_SAMPLE_ROWS,
  formatBytes,
  formatCreatedAt,
  isRowOpenable,
  parseFaqRow,
  rowNotOpenableHint,
  rowsToCsv,
  type FaqMode,
} from "./kb-utils";
import {
  KbInfo,
  KbRefreshButton,
  StatusPill,
  UploadsDisabledTooltip,
} from "./kb-widgets";

type FaqsSectionProps = {
  teamId: string;
  /** Why adding new knowledge is refused right now, or null when it isn't.
   *  Disables both the manual Save & Train and the document drop zone; the
   *  banner above the tabs explains. */
  uploadsDisabledReason: string | null;
  /** Manual Q/A entries (FAQ rows without a file). */
  faqRows: KnowledgeRow[];
  /** FAQ-tab document uploads (FAQ-tagged source rows WITH a file). */
  faqFiles: KnowledgeRow[];
  /** Plan entitlements — forwarded to the extracted-chunks side panel. */
  entitlements: KnowledgeBaseEntitlements;
  isLoadingRows: boolean;
  busyTag: KnowledgeDocTag | null;
  runTagged: (
    tag: KnowledgeDocTag,
    fn: () => Promise<KnowledgeMutationResult>,
    onSuccess?: () => void,
  ) => Promise<void>;
  markDirty: (tab: KnowledgeBaseTab) => void;
  deleteRow: (rowId: string, tag: KnowledgeDocTag) => Promise<void>;
  /** Shared file-upload pipeline (same as the Files tab). */
  onFilesSelected: (files: FileList | null) => void;
  /** Silently re-read the shared rows (after an edit-panel save). */
  onRowsChanged: () => void;
  openFailedRowId: string | null;
  toggleFailedRow: (rowId: string) => void;
  /** Re-check Cloud Run indexing status (shared with the other cloud-run tabs). */
  onRefresh: () => void;
  isRefreshing: boolean;
};

export function FaqsSection({
  teamId,
  uploadsDisabledReason,
  faqRows,
  faqFiles,
  entitlements,
  isLoadingRows,
  busyTag,
  runTagged,
  markDirty,
  deleteRow,
  onFilesSelected,
  onRowsChanged,
  openFailedRowId,
  toggleFailedRow,
  onRefresh,
  isRefreshing,
}: FaqsSectionProps) {
  const [faqMode, setFaqMode] = useState<FaqMode>(FAQ_MODE_MANUAL);
  const [faqQuestion, setFaqQuestion] = useState("");
  const [faqAnswer, setFaqAnswer] = useState("");
  const faqFileInputRef = useRef<HTMLInputElement>(null);
  // FAQ row whose edit side panel is open (null = closed).
  const [editFaqRow, setEditFaqRow] = useState<KnowledgeRow | null>(null);
  // Uploaded FAQ document whose extracted-chunks side panel is open.
  const [openFaqFileRow, setOpenFaqFileRow] = useState<KnowledgeRow | null>(
    null,
  );
  // FAQ item pending delete confirmation (manual entry or uploaded document).
  const [confirmDeleteFaq, setConfirmDeleteFaq] = useState<{
    id: string;
    name: string;
    isFile: boolean;
  } | null>(null);
  // Sample-template dialog (upload mode) — shows the required file structure.
  const [isSampleOpen, setIsSampleOpen] = useState(false);

  return (
    <div>
      <AlertDialog
        open={confirmDeleteFaq !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteFaq(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              {confirmDeleteFaq?.isFile ? "Delete FAQ document?" : "Delete FAQ?"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &ldquo;{confirmDeleteFaq?.name}&rdquo; will be removed from your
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
                const target = confirmDeleteFaq;
                setConfirmDeleteFaq(null);
                // Document uploads are FAQ_FILE source rows; manual Q&A are FAQ.
                if (target)
                  void deleteRow(target.id, target.isFile ? "FAQ_FILE" : "FAQ");
              }}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FaqEditPanel
        teamId={teamId}
        faq={editFaqRow}
        onClose={() => setEditFaqRow(null)}
        onSaved={onRowsChanged}
      />

      <FileChunksPanel
        teamId={teamId}
        kbEntitlements={entitlements}
        file={openFaqFileRow}
        onClose={() => setOpenFaqFileRow(null)}
      />

      <KbInfo>
        Add FAQs to train your AI with exact question-and-answer pairs. Add them
        one by one or upload a spreadsheet. All FAQs are saved automatically.
      </KbInfo>

      {/* Mode toggle */}
      <div
        style={{
          display: "flex",
          gap: 10,
          marginBottom: 18,
        }}
      >
        <button
          type="button"
          className={cn("biz-sel-btn", faqMode === FAQ_MODE_MANUAL && "active")}
          style={{ fontSize: 13 }}
          onClick={() => setFaqMode(FAQ_MODE_MANUAL)}
        >
          <i className="ti ti-pencil" style={{ fontSize: 13 }} aria-hidden />{" "}
          Add Manually
        </button>
        <button
          type="button"
          className={cn("biz-sel-btn", faqMode === FAQ_MODE_UPLOAD && "active")}
          style={{ fontSize: 13 }}
          onClick={() => setFaqMode(FAQ_MODE_UPLOAD)}
        >
          <i
            className="ti ti-file-upload"
            style={{ fontSize: 13 }}
            aria-hidden
          />{" "}
          Upload Document
        </button>
      </div>

      {/* Manual entry */}
      {faqMode === FAQ_MODE_MANUAL && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr) auto",
              gap: 8,
              alignItems: "end",
            }}
          >
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label">
                Question <span style={{ color: "var(--danger)" }}>*</span>
              </label>
              <input
                type="text"
                className="form-input"
                value={faqQuestion}
                onChange={(event) => {
                  setFaqQuestion(event.target.value);
                  markDirty("faqs");
                }}
                placeholder="e.g. What are your opening hours?"
                style={{ width: "100%", minWidth: 0 }}
              />
            </div>
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label">
                Answer <span style={{ color: "var(--danger)" }}>*</span>
              </label>
              <input
                type="text"
                className="form-input"
                value={faqAnswer}
                onChange={(event) => {
                  setFaqAnswer(event.target.value);
                  markDirty("faqs");
                }}
                placeholder="e.g. Mon–Fri, 9am–6pm."
                style={{ width: "100%", minWidth: 0 }}
              />
            </div>
            <UploadsDisabledTooltip reason={uploadsDisabledReason}>
              <button
                type="button"
                className="kb-save-train-btn"
                style={{
                  alignSelf: "end",
                  padding: "9px 16px",
                  whiteSpace: "nowrap",
                  justifyContent: "center",
                }}
                disabled={busyTag === "FAQ" || uploadsDisabledReason !== null}
                onClick={() =>
                  runTagged(
                    "FAQ",
                    () => addKnowledgeFaqAction(teamId, faqQuestion, faqAnswer),
                    () => {
                      setFaqQuestion("");
                      setFaqAnswer("");
                    },
                  )
                }
              >
                {busyTag === "FAQ" ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />{" "}
                    Training…
                  </>
                ) : (
                  <>
                    <i
                      className="ti ti-device-floppy"
                      style={{ fontSize: 13 }}
                      aria-hidden
                    />{" "}
                    Save &amp; Train
                  </>
                )}
              </button>
            </UploadsDisabledTooltip>
          </div>
        </div>
      )}

      {/* Upload */}
      {faqMode === FAQ_MODE_UPLOAD && (
        <div style={{ marginBottom: 20 }}>
          <label
            htmlFor="kbFaqFileInput"
            title={uploadsDisabledReason ?? undefined}
            style={{
              display: "block",
              cursor: uploadsDisabledReason ? "not-allowed" : "pointer",
              // Kills click-to-browse AND drag-drop while the gate is shut, so
              // the drop target can't start an upload the server would refuse.
              pointerEvents: uploadsDisabledReason ? "none" : "auto",
              opacity: uploadsDisabledReason ? 0.6 : 1,
            }}
          >
            <input
              ref={faqFileInputRef}
              type="file"
              id="kbFaqFileInput"
              accept=".csv,.txt,.xlsx,.docx,.pdf"
              disabled={uploadsDisabledReason !== null}
              style={{ display: "none" }}
              onChange={(event) => {
                onFilesSelected(event.target.files);
                event.target.value = "";
              }}
            />
            <div
              className="biz-upload-zone"
              style={{ padding: 30 }}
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
                className="ti ti-file-spreadsheet"
                style={{
                  fontSize: 32,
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
                Drop file here or{" "}
                <span
                  style={{
                    color: "var(--accent)",
                    textDecoration: "underline",
                  }}
                >
                  browse to upload
                </span>
              </div>
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                CSV · XLSX · DOCX · DOC · PDF · TXT &nbsp;·&nbsp; Q&amp;A pairs
                extracted automatically
              </div>
            </div>
          </label>

          {/* Sample template — compact bar; the structure itself opens in a
              dialog (View sample) instead of rendering inline. */}
          <div
            style={{
              marginTop: 12,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "10px 14px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <i
                className="ti ti-table"
                style={{ fontSize: 13, color: "var(--accent)" }}
                aria-hidden
              />
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "var(--text-medium)",
                }}
              >
                Sample Template Format
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 13, color: "var(--text-muted)" }}>
                Your file must follow this structure
              </span>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "7px 12px" }}
                onClick={() => setIsSampleOpen(true)}
              >
                <i className="ti ti-eye" style={{ fontSize: 13 }} aria-hidden />{" "}
                View sample
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "7px 12px" }}
                onClick={() =>
                  downloadCsv(
                    "faq-sample-template.csv",
                    rowsToCsv(FAQ_SAMPLE_ROWS),
                  )
                }
              >
                <i
                  className="ti ti-download"
                  style={{ fontSize: 13 }}
                  aria-hidden
                />{" "}
                Download sample template
              </button>
            </div>
          </div>

          {/* Sample-template dialog — rows come from FAQ_SAMPLE_ROWS (the same
              source the CSV download uses) so preview and file never drift. */}
          <Dialog open={isSampleOpen} onOpenChange={setIsSampleOpen}>
            <DialogContent className="rounded-[20px] border-border sm:max-w-[560px]">
              <DialogHeader>
                <DialogTitle className="font-display text-foreground">
                  Sample Template Format
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  Your uploaded file must follow this structure: a Question
                  column and an Answer column, one Q&amp;A pair per row.
                </DialogDescription>
              </DialogHeader>
              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    background: "var(--accent-softest)",
                    borderBottom: "1px solid var(--accent-border)",
                    padding: "8px 14px",
                    gap: 10,
                  }}
                >
                  {FAQ_SAMPLE_ROWS[0].map((heading) => (
                    <span
                      key={heading}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: "var(--accent)",
                        textTransform: "uppercase",
                        letterSpacing: ".06em",
                      }}
                    >
                      {heading}
                    </span>
                  ))}
                </div>
                {FAQ_SAMPLE_ROWS.slice(1).map(([question, answer], index) => (
                  <div
                    key={question}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      padding: "9px 14px",
                      gap: 10,
                      borderBottom:
                        index === FAQ_SAMPLE_ROWS.length - 2
                          ? "none"
                          : "1px solid var(--border-soft)",
                      background: index % 2 === 1 ? "var(--bg-body)" : undefined,
                    }}
                  >
                    <span style={{ fontSize: 13, color: "var(--text-body)" }}>
                      {question}
                    </span>
                    <span style={{ fontSize: 13, color: "var(--text-muted)" }}>
                      {answer}
                    </span>
                  </div>
                ))}
              </div>
              <DialogFooter>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "7px 12px" }}
                  onClick={() =>
                    downloadCsv(
                      "faq-sample-template.csv",
                      rowsToCsv(FAQ_SAMPLE_ROWS),
                    )
                  }
                >
                  <i
                    className="ti ti-download"
                    style={{ fontSize: 13 }}
                    aria-hidden
                  />{" "}
                  Download sample template
                </button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {/* Uploaded FAQ documents — FAQ-tagged source files whose Q&A pairs are
          extracted server-side. A SUCCESS row opens its extracted-chunks side
          panel (same as the Files tab); pending/failed rows don't open.
          Shown only in Upload Document mode (manual mode lists Q&A entries). */}
      {faqMode === FAQ_MODE_UPLOAD && faqFiles.length > 0 ? (
        <div style={{ marginTop: 12 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 6,
            }}
          >
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: ".05em",
              }}
            >
              Uploaded FAQ documents
            </div>
            {/* Manual refresh — re-check Cloud Run indexing of uploaded FAQ files. */}
            <KbRefreshButton onRefresh={onRefresh} isRefreshing={isRefreshing} />
          </div>
          <div
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              overflow: "hidden",
            }}
          >
            {faqFiles.map((doc, index) => (
              <div
                key={doc.id}
                role="button"
                tabIndex={0}
                aria-disabled={!isRowOpenable(doc)}
                title={
                  isRowOpenable(doc)
                    ? "Click to view extracted Q&A chunks"
                    : rowNotOpenableHint(doc)
                }
                onClick={() => {
                  if (isRowOpenable(doc)) setOpenFaqFileRow(doc);
                }}
                onKeyDown={(e) => {
                  if (
                    (e.key === "Enter" || e.key === " ") &&
                    isRowOpenable(doc)
                  )
                    setOpenFaqFileRow(doc);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 16px",
                  cursor: isRowOpenable(doc) ? "pointer" : "default",
                  borderBottom:
                    index === faqFiles.length - 1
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
                      gap: 8,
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
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "6px 10px", flexShrink: 0 }}
                  aria-label="Remove FAQ document"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteFaq({
                      id: doc.id,
                      name:
                        doc.uploadedContent?.title ??
                        doc.fileMeta?.name ??
                        "this document",
                      isFile: true,
                    });
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* FAQ list — manual Q&A entries; shown only in Add Manually mode
          (Upload Document mode lists the uploaded FAQ documents instead). */}
      {faqMode === FAQ_MODE_MANUAL ? (
      <div style={{ marginTop: 12 }}>
        {isLoadingRows ? (
          <KbListSkeleton rows={3} card />
        ) : faqRows.length === 0 ? (
          <div
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: 28,
              textAlign: "center",
            }}
          >
            <i
              className="ti ti-help-circle"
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
              No FAQs added yet
            </div>
            <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
              Add a question and answer above or upload a document to get
              started.
            </div>
          </div>
        ) : (
          <div
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              overflow: "hidden",
            }}
          >
            {faqRows.map((faq) => {
              const { question, answer } = parseFaqRow(faq);
              return (
                <div
                  key={faq.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "12px 16px",
                    borderBottom: "1px solid var(--border-soft)",
                  }}
                >
                  {/* Question + answer, each on one ellipsized line. */}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      title={question}
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {question}
                    </div>
                    {answer ? (
                      <div
                        title={answer}
                        style={{
                          fontSize: 12.5,
                          color: "var(--text-muted)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          marginTop: 2,
                        }}
                      >
                        {answer}
                      </div>
                    ) : null}
                    {formatCreatedAt(faq.createdAt) ? (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "var(--text-dim)",
                          marginTop: 2,
                        }}
                      >
                        Added {formatCreatedAt(faq.createdAt)}
                      </div>
                    ) : null}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexShrink: 0,
                    }}
                  >
                    <StatusPill
                      row={faq}
                      isFailedOpen={openFailedRowId === faq.id}
                      onToggleFailed={toggleFailedRow}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "6px 10px" }}
                      aria-label="Edit FAQ"
                      disabled={!isRowOpenable(faq)}
                      title={
                        isRowOpenable(faq) ? undefined : rowNotOpenableHint(faq)
                      }
                      onClick={() => setEditFaqRow(faq)}
                    >
                      <i
                        className="ti ti-pencil"
                        style={{ fontSize: 14 }}
                        aria-hidden
                      />
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "6px 10px" }}
                      aria-label="Remove FAQ"
                      onClick={() =>
                        setConfirmDeleteFaq({
                          id: faq.id,
                          name: question,
                          isFile: false,
                        })
                      }
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      ) : null}
    </div>
  );
}
