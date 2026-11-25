"use client";

/**
 * Knowledge Base — Text tab. The editable text state lives in the parent
 * (KnowledgeBaseTabs) because it is seeded from the shared rows fetch and
 * saved through the shared applyResult/dirty pipeline.
 */

import { Loader2 } from "lucide-react";

import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";

import { formatCreatedAt } from "./kb-utils";
import { KbInfo, UploadsDisabledTooltip } from "./kb-widgets";

type TextSectionProps = {
  /** Why saving new knowledge is refused right now, or null when it isn't. */
  uploadsDisabledReason: string | null;
  isLoadingRows: boolean;
  knowledgeText: string;
  setKnowledgeText: (value: string) => void;
  isSavingText: boolean;
  onSave: () => void;
  markDirty: (tab: KnowledgeBaseTab) => void;
  /** ISO createdAt of the saved TEXT row (the row is replaced on each save, so
   *  this IS the last-saved time); null when no text is saved yet. */
  savedAt: string | null;
};

export function TextSection({
  uploadsDisabledReason,
  isLoadingRows,
  knowledgeText,
  setKnowledgeText,
  isSavingText,
  onSave,
  markDirty,
  savedAt,
}: TextSectionProps) {
  return (
    <div>
      <KbInfo>
        Add business information, policies, FAQs, product details, pricing,
        workflows, and operational guidelines so the AI can respond accurately
        using your business knowledge.
      </KbInfo>
      {/* Inline override: .form-group caps at 640px globally (globals.css),
          but the content textarea should span the full tab width. */}
      <div className="form-group" style={{ maxWidth: "none" }}>
        <label
          className="form-label"
          htmlFor="kbTextArea"
          style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
        >
          Add your content below
          {!isLoadingRows && formatCreatedAt(savedAt) ? (
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: "var(--text-dim)",
              }}
            >
              Last saved {formatCreatedAt(savedAt)}
            </span>
          ) : null}
          {isLoadingRows && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                fontWeight: 500,
                color: "var(--text-muted)",
              }}
            >
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Loading your saved content…
            </span>
          )}
        </label>
        <textarea
          id="kbTextArea"
          className="form-input"
          rows={14}
          value={knowledgeText}
          onChange={(event) => {
            setKnowledgeText(event.target.value);
            markDirty("text");
          }}
          placeholder={
            "- Business information and overview\n- Policies (return, shipping, cancellation, refund)\n- FAQs and common customer questions\n- Product details and descriptions\n- Pricing and plans\n- Workflows and operational guidelines\n- Any other information the AI should use to respond accurately"
          }
          style={{
            resize: "vertical",
            minHeight: 220,
            lineHeight: 1.7,
            fontSize: 13,
          }}
          disabled={isLoadingRows}
        />
        <div
          style={{
            marginTop: 8,
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <i
            className="ti ti-sparkles"
            style={{ fontSize: 13, color: "var(--accent)" }}
            aria-hidden
          />
          <span
            style={{
              fontSize: 13,
              color: "var(--text-muted)",
              fontStyle: "italic",
            }}
          >
            More accurate business information improves AI response quality.
          </span>
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        <UploadsDisabledTooltip reason={uploadsDisabledReason}>
          <button
            type="button"
            className="kb-save-train-btn"
            disabled={
              isSavingText || isLoadingRows || uploadsDisabledReason !== null
            }
            onClick={onSave}
          >
            {isSavingText ? (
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
                Save &amp; Train
              </>
            )}
          </button>
        </UploadsDisabledTooltip>
      </div>
    </div>
  );
}
