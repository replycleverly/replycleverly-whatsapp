"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { updateKnowledgeCtaAction } from "@/lib/knowledge/actions";
import type { KnowledgeRow } from "@/lib/knowledge/types";
import { pdfFromRow } from "./pdf-attachment-field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type CtaEditPanelProps = {
  teamId: string;
  /** The CTA row being edited; null closes the panel. */
  cta: KnowledgeRow | null;
  onClose: () => void;
  /** Called after a successful save so the list refreshes. */
  onSaved: () => void;
};

/**
 * Side panel to edit a CTA button's label, target, and "when to show" hint.
 * Mirrors {@link FaqEditPanel}: saves via `updateKnowledgeCtaAction`, which
 * completes inline (pure metadata — no Cloud Run, no embedding). All three
 * fields are mandatory, matching the add form.
 */
export function CtaEditPanel({ teamId, cta, onClose, onSaved }: CtaEditPanelProps) {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [contextHint, setContextHint] = useState("");
  const [saving, setSaving] = useState(false);

  const rowId = cta?.id ?? null;

  // Re-seed the form whenever a different CTA opens.
  useEffect(() => {
    if (!cta) return;
    setLabel(cta.displayData?.label ?? "");
    // A legacy PDF row's ctaUrl is the file's own link, so it needs a new URL.
    setUrl(pdfFromRow(cta) ? "" : (cta.ctaUrl ?? ""));
    setContextHint(cta.displayData?.contextHint ?? "");
  }, [cta]);

  function handleSave() {
    if (!rowId) return;
    if (!label.trim() || !url.trim() || !contextHint.trim()) {
      toast.error(
        "A button label, a URL, and 'when to show' are all required.",
      );
      return;
    }
    void (async () => {
      setSaving(true);
      const result = await updateKnowledgeCtaAction(teamId, rowId, {
        label,
        url,
        contextHint,
        pdf: null,
      });
      setSaving(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Call-to-action button saved.");
      onSaved();
      onClose();
    })();
  }

  return (
    <Sheet
      open={cta !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto border-border sm:max-w-md"
      >
        <SheetHeader>
          <SheetTitle className="font-display text-foreground">
            Edit CTA button
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            Update the button label, where it goes, and when the AI should
            offer it.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4 px-4 pb-6">
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label">
              Button Label <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="text"
              className="form-input"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Book a demo"
            />
          </div>

          <div className="form-group" style={{ margin: 0 }}>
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
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://..."
            />
            <div className="help-text" style={{ marginTop: 5 }}>
              A URL, phone number, or email address.
            </div>
          </div>

          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label">
              When to show <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="text"
              className="form-input"
              value={contextHint}
              onChange={(event) => setContextHint(event.target.value)}
              placeholder="e.g. Asks about booking"
            />
            <div className="help-text" style={{ marginTop: 5 }}>
              Tell the AI when this button is relevant.
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="kb-save-train-btn"
              style={{ padding: "10px 18px", justifyContent: "center" }}
              disabled={
                saving ||
                !label.trim() ||
                !url.trim() ||
                !contextHint.trim()
              }
              onClick={handleSave}
            >
              {saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />{" "}
                  Saving…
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
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
