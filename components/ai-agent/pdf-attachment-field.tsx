"use client";

import { FileText, Loader2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import type {
  KnowledgePdfAttachment,
  KnowledgeRow,
} from "@/lib/knowledge/types";
import { uploadKnowledgePdfToR2 } from "@/lib/knowledge/upload-pdf-client";

/** The PDF a saved offer / CTA row carries, or null when it has none. */
export function pdfFromRow(
  row: KnowledgeRow | null,
): KnowledgePdfAttachment | null {
  if (!row?.filePath) return null;
  return { objectKey: row.filePath, name: row.fileMeta?.name ?? "PDF" };
}

type PdfAttachmentFieldProps = {
  teamId: string;
  value: KnowledgePdfAttachment | null;
  onChange: (next: KnowledgePdfAttachment | null) => void;
  /** Called once with a freshly uploaded PDF, after `onChange` (not on remove). */
  onUploaded?: (pdf: KnowledgePdfAttachment) => void;
  /**
   * "button" (default) is the compact control CTA rows use; "tile" is a 160px
   * square that sits beside the image tile in the offer panel.
   */
  variant?: "button" | "tile";
  /** Disables picking a file (the chip's remove button stays usable). */
  disabled?: boolean;
  /** Why `disabled` is on — shown as the button's tooltip. */
  disabledReason?: string | null;
};

/**
 * "Upload a PDF" control for an offer / CTA button target. Shows the picker
 * button, or — once a PDF is chosen — a chip with its name and a remove button.
 * The upload goes to R2 straight away (row-less); the owning form persists the
 * returned key on save, and the server re-verifies it there.
 */
export function PdfAttachmentField({
  teamId,
  value,
  onChange,
  onUploaded,
  variant = "button",
  disabled = false,
  disabledReason = null,
}: PdfAttachmentFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  async function handleSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    const result = await uploadKnowledgePdfToR2(teamId, file);
    setUploading(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    onChange(result);
    onUploaded?.(result);
  }

  if (variant === "tile") {
    const tileStyle = {
      position: "relative",
      width: 160,
      height: 160,
      borderRadius: 12,
      border: "1px solid var(--border)",
      background: "var(--bg-hover)",
      overflow: "hidden",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      padding: 10,
      fontSize: 12,
      color: "var(--text-muted)",
    } as const;
    return (
      <div>
        {value ? (
          <div style={tileStyle}>
            <FileText
              className="size-6"
              style={{ color: "var(--text-dim)" }}
              aria-hidden
            />
            <span
              title={value.name}
              style={{
                maxWidth: "100%",
                overflow: "hidden",
                textOverflow: "ellipsis",
                display: "-webkit-box",
                WebkitLineClamp: 3,
                WebkitBoxOrient: "vertical",
                textAlign: "center",
                wordBreak: "break-word",
                color: "var(--text-primary)",
              }}
            >
              {value.name}
            </span>
            <button
              type="button"
              aria-label="Remove PDF"
              title="Remove PDF"
              onClick={() => onChange(null)}
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: 2,
                color: "var(--text-muted)",
              }}
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : (
          <span title={disabled ? (disabledReason ?? undefined) : undefined}>
            <div
              role="button"
              tabIndex={disabled || uploading ? -1 : 0}
              aria-disabled={disabled || uploading}
              title="Click to upload a PDF"
              onClick={() => {
                if (!disabled && !uploading) inputRef.current?.click();
              }}
              onKeyDown={(event) => {
                if (disabled || uploading) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              style={{
                ...tileStyle,
                cursor: disabled || uploading ? "not-allowed" : "pointer",
                opacity: disabled ? 0.6 : 1,
              }}
            >
              {uploading ? (
                <Loader2 className="size-6 animate-spin" aria-hidden />
              ) : (
                <>
                  <i
                    className="ti ti-file-type-pdf"
                    style={{ fontSize: 22, color: "var(--text-dim)" }}
                    aria-hidden
                  />
                  Upload PDF
                </>
              )}
            </div>
          </span>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          style={{ display: "none" }}
          onChange={(event) => {
            void handleSelected(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
    );
  }

  return (
    <div>
      {value ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid var(--border)",
            background: "var(--bg-hover)",
            fontSize: 13,
            minWidth: 0,
          }}
        >
          <FileText
            className="size-4"
            style={{ flexShrink: 0, color: "var(--text-dim)" }}
            aria-hidden
          />
          <span
            title={value.name}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "var(--text-primary)",
            }}
          >
            {value.name}
          </span>
          <button
            type="button"
            aria-label="Remove PDF"
            title="Remove PDF"
            onClick={() => onChange(null)}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: 2,
              color: "var(--text-muted)",
            }}
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : (
        // A disabled button emits no pointer events, so the tooltip sits on the
        // wrapper.
        <span title={disabled ? (disabledReason ?? undefined) : undefined}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 12px", fontSize: 12 }}
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? (
              <>
                <Loader2 className="size-3.5 animate-spin" aria-hidden />{" "}
                Uploading…
              </>
            ) : (
              <>
                <i
                  className="ti ti-file-type-pdf"
                  style={{ fontSize: 14 }}
                  aria-hidden
                />{" "}
                Upload PDF instead
              </>
            )}
          </button>
        </span>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={(event) => {
          void handleSelected(event.target.files);
          event.target.value = "";
        }}
      />
    </div>
  );
}
