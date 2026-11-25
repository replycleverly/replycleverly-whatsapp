"use client";

/**
 * Knowledge Base — CTAs tab: add call-to-action buttons the AI can surface in
 * conversations, plus the saved-CTA list from the shared rows fetch. Rows can
 * be edited (side panel) and deleted (confirm dialog), like the other tabs.
 */

import { Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { addKnowledgeCtaAction } from "@/lib/knowledge/actions";
import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import type {
  KnowledgeDocTag,
  KnowledgeMutationResult,
  KnowledgeRow,
} from "@/lib/knowledge/types";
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

import { CtaEditPanel } from "../cta-edit-panel";
import { KbListSkeleton } from "../kb-shared";
import { formatCreatedAt } from "./kb-utils";
import { KbInfo, UploadsDisabledTooltip } from "./kb-widgets";

type CtasSectionProps = {
  teamId: string;
  /** Why adding new knowledge is refused right now, or null when it isn't.
   *  Disables this tab's add control; the banner above the tabs explains. */
  uploadsDisabledReason: string | null;
  ctas: KnowledgeRow[];
  isLoadingRows: boolean;
  busyTag: KnowledgeDocTag | null;
  runTagged: (
    tag: KnowledgeDocTag,
    fn: () => Promise<KnowledgeMutationResult>,
    onSuccess?: () => void,
  ) => Promise<void>;
  markDirty: (tab: KnowledgeBaseTab) => void;
  deleteRow: (rowId: string, tag: KnowledgeDocTag) => Promise<void>;
  /** Silent list refresh after an edit-panel save. */
  onRowsChanged: () => void;
};

export function CtasSection({
  teamId,
  uploadsDisabledReason,
  ctas,
  isLoadingRows,
  busyTag,
  runTagged,
  markDirty,
  deleteRow,
  onRowsChanged,
}: CtasSectionProps) {
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [ctaHint, setCtaHint] = useState("");
  // Row being edited in the side panel; null = closed.
  const [editCtaRow, setEditCtaRow] = useState<KnowledgeRow | null>(null);
  // Row pending delete confirmation (drives the confirm dialog).
  const [confirmDeleteCta, setConfirmDeleteCta] = useState<{
    id: string;
    label: string;
  } | null>(null);

  const canSave =
    ctaLabel.trim().length > 0 &&
    ctaUrl.trim().length > 0 &&
    ctaHint.trim().length > 0;

  return (
    <div>
      <AlertDialog
        open={confirmDeleteCta !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteCta(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              Delete CTA button?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &ldquo;{confirmDeleteCta?.label}&rdquo; will be removed and the
              AI will stop offering it in conversations. This can&rsquo;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[10px] border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = confirmDeleteCta;
                setConfirmDeleteCta(null);
                if (target) void deleteRow(target.id, "CTA_LINK");
              }}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CtaEditPanel
        teamId={teamId}
        cta={editCtaRow}
        onClose={() => setEditCtaRow(null)}
        onSaved={onRowsChanged}
      />
      <KbInfo>
        Add call-to-action buttons that your AI can share during conversations,
        including bookings, product pages, free trials, location maps, phone
        numbers, URLs, and more.
      </KbInfo>
      <div style={{ marginBottom: 6 }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr 1fr",
            gap: 8,
            alignItems: "end",
          }}
        >
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label">
              Button Label <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="text"
              className="form-input"
              value={ctaLabel}
              onChange={(event) => {
                setCtaLabel(event.target.value);
                markDirty("cta");
              }}
              placeholder="Book a demo"
              style={{ width: "100%", minWidth: 0 }}
            />
          </div>
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label">
              When to show <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="text"
              className="form-input"
              value={ctaHint}
              onChange={(event) => {
                setCtaHint(event.target.value);
                markDirty("cta");
              }}
              placeholder="e.g. Asks about booking"
              style={{
                width: "100%",
                minWidth: 0,
                fontSize: 13,
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            />
          </div>
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label">
              CTA{" "}
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 400,
                  color: "var(--text-muted)",
                }}
              >
                (Call to Action)
              </span>{" "}
              <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="url"
              className="form-input"
              value={ctaUrl}
              onChange={(event) => {
                setCtaUrl(event.target.value);
                markDirty("cta");
              }}
              placeholder="https://..."
              style={{ width: "100%", minWidth: 0 }}
            />
          </div>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: 12,
          }}
        >
          <UploadsDisabledTooltip reason={uploadsDisabledReason}>
            <button
              type="button"
              className="kb-save-train-btn"
              style={{ padding: "10px 18px", justifyContent: "center" }}
              disabled={
                busyTag === "CTA_LINK" || uploadsDisabledReason !== null
              }
              onClick={() => {
                // Stays clickable when incomplete so the user gets told WHY
                // nothing saves, instead of a silently dead button.
                if (!canSave) {
                  toast.info(
                    "Please fill in the button label, when to show, and a CTA URL before saving.",
                  );
                  return;
                }
                void runTagged(
                  "CTA_LINK",
                  () =>
                    addKnowledgeCtaAction(teamId, {
                      label: ctaLabel,
                      url: ctaUrl,
                      contextHint: ctaHint,
                      pdf: null,
                    }),
                  () => {
                    setCtaLabel("");
                    setCtaUrl("");
                    setCtaHint("");
                  },
                );
              }}
            >
              {busyTag === "CTA_LINK" ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden /> Saving…
                </>
              ) : (
                <>
                  <i
                    className="ti ti-device-floppy"
                    style={{ fontSize: 13 }}
                    aria-hidden
                  />{" "}
                  Save
                </>
              )}
            </button>
          </UploadsDisabledTooltip>
        </div>
        {/* AI trigger note */}
        <div
          style={{
            marginTop: 7,
            display: "flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <i
            className="ti ti-sparkles"
            style={{ fontSize: 12, color: "var(--accent)" }}
            aria-hidden
          />
          <span
            style={{
              fontSize: 13,
              color: "var(--text-muted)",
              fontStyle: "italic",
            }}
          >
            The AI will automatically trigger this CTA based on the
            conversation context.
          </span>
        </div>
      </div>

      {/* CTA list */}
      <div style={{ marginTop: 12 }}>
        {isLoadingRows ? (
          <KbListSkeleton rows={3} card />
        ) : ctas.length === 0 ? (
          <div
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: 24,
              textAlign: "center",
            }}
          >
            <i
              className="ti ti-cursor-text"
              style={{
                fontSize: 26,
                color: "var(--text-dim)",
                marginBottom: 8,
                display: "block",
              }}
              aria-hidden
            />
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: "var(--text-medium)",
                marginBottom: 3,
              }}
            >
              No CTAs added yet
            </div>
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
              Add a label, when to show it, and a URL above to get started.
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
            {ctas.map((cta) => (
              <div
                key={cta.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 16px",
                  borderBottom: "1px solid var(--border-soft)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <button
                    type="button"
                    className="kb-save-train-btn"
                    style={{
                      pointerEvents: "none",
                      marginBottom: 4,
                      padding: "6px 14px",
                      fontSize: 13,
                    }}
                  >
                    {cta.displayData?.label}
                  </button>
                  {cta.displayData?.contextHint ? (
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {cta.displayData.contextHint}
                    </div>
                  ) : null}
                  {formatCreatedAt(cta.createdAt) ? (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}
                    >
                      Added {formatCreatedAt(cta.createdAt)}
                    </div>
                  ) : null}
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: "6px 10px" }}
                    aria-label="Edit CTA"
                    onClick={() => setEditCtaRow(cta)}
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
                    aria-label="Remove CTA"
                    onClick={() =>
                      setConfirmDeleteCta({
                        id: cta.id,
                        label: cta.displayData?.label ?? "This CTA",
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
