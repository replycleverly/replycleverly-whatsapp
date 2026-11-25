"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { updateKnowledgeFaqAction } from "@/lib/knowledge/actions";
import type { KnowledgeRow } from "@/lib/knowledge/types";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

import { parseFaqRow } from "./knowledge-base/kb-utils";

type FaqEditPanelProps = {
  teamId: string;
  /** The FAQ row being edited; null closes the panel. */
  faq: KnowledgeRow | null;
  onClose: () => void;
  /** Called after a successful save so the list refreshes. */
  onSaved: () => void;
};

/**
 * Side panel to edit a manual FAQ's question and answer. Mirrors
 * {@link ImageEditPanel}: saves via `updateKnowledgeFaqAction`, which
 * completes inline (no Cloud Run) and drops the answer cache.
 */
export function FaqEditPanel({
  teamId,
  faq,
  onClose,
  onSaved,
}: FaqEditPanelProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [saving, setSaving] = useState(false);

  const rowId = faq?.id ?? null;

  // Re-seed the form whenever a different FAQ opens.
  useEffect(() => {
    if (!faq) return;
    const parsed = parseFaqRow(faq);
    setQuestion(parsed.question);
    setAnswer(parsed.answer);
  }, [faq]);

  function handleSave() {
    if (!rowId) return;
    if (!question.trim() || !answer.trim()) {
      toast.error("Both a question and an answer are required.");
      return;
    }
    void (async () => {
      setSaving(true);
      const result = await updateKnowledgeFaqAction(
        teamId,
        rowId,
        question,
        answer,
      );
      setSaving(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      onSaved();
      toast.success("Saved.");
      onClose();
    })();
  }

  return (
    <Sheet open={faq !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto border-border sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-display text-foreground">
            Edit FAQ
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            The AI answers with this exact question-and-answer pair. Changes go
            live immediately.
          </SheetDescription>
        </SheetHeader>

        <div
          style={{
            // SheetContent has no padding of its own (only SheetHeader does),
            // so inset the body to match the header's 16px horizontal padding.
            padding: "0 16px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          {/* Question */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="faq-edit-question">
              Question <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              id="faq-edit-question"
              type="text"
              className="form-input"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="e.g. What are your opening hours?"
              style={{ width: "100%" }}
            />
          </div>

          {/* Answer */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="faq-edit-answer">
              Answer <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <textarea
              id="faq-edit-answer"
              className="form-input"
              rows={6}
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="e.g. We are open Monday to Friday, 9am to 6pm."
              style={{
                width: "100%",
                resize: "vertical",
                minHeight: 120,
                lineHeight: 1.6,
                fontSize: 13,
              }}
            />
          </div>

          <button
            type="button"
            className="kb-save-train-btn"
            style={{
              marginTop: 4,
              padding: "10px 14px",
              width: "100%",
              justifyContent: "center",
            }}
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? (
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
        </div>
      </SheetContent>
    </Sheet>
  );
}
