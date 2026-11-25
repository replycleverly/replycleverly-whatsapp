"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  addKnowledgeOfferAction,
  deleteKnowledgeRowAction,
  extractKnowledgePdfDatesAction,
  setKnowledgeOfferActiveAction,
  updateKnowledgeOfferAction,
} from "@/lib/knowledge/actions";
import { uploadKnowledgeImageToR2 } from "@/lib/knowledge/upload-image-client";
import { ADMIN_DISABLED_MESSAGE } from "@/lib/knowledge/admin-approval";
import type {
  KnowledgeOfferType,
  KnowledgePdfAttachment,
  KnowledgeRow,
} from "@/lib/knowledge/types";
import { cn } from "@/lib/utils";
import { PdfAttachmentField } from "./pdf-attachment-field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type OfferEditPanelProps = {
  teamId: string;
  /** Whether the panel is open. */
  open: boolean;
  /** The offer/upsell row being edited; null = creating a new one. */
  row: KnowledgeRow | null;
  /** Sub-tab type — the default kind for a new card (edit uses the row's kind). */
  defaultType: KnowledgeOfferType;
  onClose: () => void;
  /** Called after a successful save/delete/toggle so the list refreshes. */
  onSaved: () => void;
};

/** A PDF's file name without the extension — the default offer name. */
const pdfDisplayName = (pdf: KnowledgePdfAttachment) =>
  pdf.name.replace(/\.pdf$/i, "").trim();

const optional = (
  <span style={{ fontWeight: 400, color: "var(--text-muted)", fontSize: 11 }}>
    {" "}
    (optional)
  </span>
);

/**
 * Side panel to create or manage a single offer/upsell. Mirrors
 * {@link ImageEditPanel}: the image uploads to R2 straight away with no name
 * required (overwriting the same object key on replace) — the name is only
 * enforced on save, where Save persists all fields via
 * {@link addKnowledgeOfferAction} / {@link updateKnowledgeOfferAction}.
 */
export function OfferEditPanel({
  teamId,
  open,
  row,
  defaultType,
  onClose,
  onSaved,
}: OfferEditPanelProps) {
  const isEdit = row !== null;
  const rowId = row?.id ?? null;

  const [type, setType] = useState<KnowledgeOfferType>(defaultType);
  const [name, setName] = useState("");
  const [heading, setHeading] = useState("");
  const [subheading, setSubheading] = useState("");
  const [description, setDescription] = useState("");
  const [terms, setTerms] = useState("");
  const [price, setPrice] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [pdf, setPdf] = useState<KnowledgePdfAttachment | null>(null);
  const [isActive, setIsActive] = useState(true);
  // The stored R2 object key (or external URL) + a browser-usable preview.
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Re-seed the form whenever the panel opens (for a row or a fresh card).
  useEffect(() => {
    if (!open) return;
    setType(row?.offer?.type ?? defaultType);
    setName(row?.uploadedContent?.title ?? "");
    setHeading(row?.offer?.heading ?? "");
    setSubheading(row?.offer?.subheading ?? "");
    setDescription(row?.uploadedContent?.desc ?? "");
    setTerms(row?.offer?.terms ?? "");
    setPrice(row?.offer?.price ?? "");
    setStartDate(row?.startDate ?? "");
    setEndDate(row?.endDate ?? "");
    setCtaLabel(row?.offer?.ctaLabel ?? "");
    const attached = row?.filePath
      ? { objectKey: row.filePath, name: row.fileMeta?.name ?? "PDF" }
      : null;
    setPdf(attached);
    // A PDF offer's ctaUrl is the file's own link — the PDF chip stands in for it.
    setCtaUrl(attached ? "" : (row?.offer?.ctaUrl ?? ""));
    setIsActive(row?.isActive ?? true);
    setImageKey(row?.imageKey ?? null);
    setPreviewUrl(row?.imageUrl ?? null);
  }, [
    open,
    row?.id,
    row?.offer?.type,
    row?.uploadedContent?.title,
    row?.uploadedContent?.desc,
    row?.offer?.heading,
    row?.offer?.subheading,
    row?.offer?.terms,
    row?.offer?.price,
    row?.offer?.ctaLabel,
    row?.offer?.ctaUrl,
    row?.filePath,
    row?.fileMeta?.name,
    row?.startDate,
    row?.endDate,
    row?.isActive,
    row?.imageKey,
    row?.imageUrl,
    row?.docTag,
    defaultType,
  ]);

  const kind = type === "upsell" ? "upsell" : "offer";

  function handleImagePickerClick() {
    fileInputRef.current?.click();
  }

  function handleImageSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    void (async () => {
      setUploading(true);
      // Reuse the existing R2 object key so a replace overwrites the same path.
      // Large images (> 2.5 MB) PUT straight to R2 via a presigned URL.
      const result = await uploadKnowledgeImageToR2(teamId, file, imageKey);
      setUploading(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setImageKey(result.objectKey);
      setPreviewUrl(result.url);
    })();
  }

  async function handleToggleActive(next: boolean) {
    if (!rowId) {
      setIsActive(next);
      return;
    }
    setTogglingActive(true);
    const result = await setKnowledgeOfferActiveAction(teamId, rowId, next);
    setTogglingActive(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setIsActive(next);
    onSaved();
  }

  // A freshly attached PDF: default the name to its file name and prefill the
  // schedule from the dates printed in it — never overwriting what's typed.
  function handlePdfUploaded(attached: KnowledgePdfAttachment) {
    setName((current) => current.trim() || pdfDisplayName(attached));
    void (async () => {
      const result = await extractKnowledgePdfDatesAction(
        teamId,
        attached.objectKey,
      );
      if (!("ok" in result) || !result.ok) return;
      const { startDate: start, endDate: end } = result;
      if (!start && !end) return;
      setStartDate((current) => current || start || "");
      setEndDate((current) => current || end || "");
      toast.success(
        "Filled the dates from the PDF — please double-check them.",
      );
    })();
  }

  function handleSave() {
    if (!name.trim() && !pdf) {
      toast.error("Enter a name for this item.");
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      toast.error("The end date must be on or after the start date.");
      return;
    }
    const input = {
      title: name,
      description,
      price,
      imageUrl: imageKey,
      startDate,
      endDate,
      ctaLabel,
      ctaUrl,
      pdf,
      terms,
      heading,
      subheading,
      type,
    };
    void (async () => {
      setSaving(true);
      const result = rowId
        ? await updateKnowledgeOfferAction(teamId, rowId, input)
        : await addKnowledgeOfferAction(teamId, input);
      setSaving(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      onSaved();
      toast.success(rowId ? "Saved." : "Added.");
      onClose();
    })();
  }

  function handleDelete() {
    if (!rowId || !row) return;
    void (async () => {
      setDeleting(true);
      const result = await deleteKnowledgeRowAction(teamId, rowId, row.docTag);
      setDeleting(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      onSaved();
      toast.success("Deleted.");
      onClose();
    })();
  }

  const noun = kind === "upsell" ? "upsell" : "offer";

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full overflow-y-auto border-border sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-display text-foreground">
            {isEdit ? `Edit ${noun}` : `New ${noun}`}
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            The AI surfaces active {noun}s to customers within their schedule
            window. Upload an image, set the details, then save.
          </SheetDescription>
        </SheetHeader>

        <div
          style={{
            padding: "0 16px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          {/* Type + Active */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", gap: 5 }}>
              <button
                type="button"
                className={cn("biz-sel-btn", type === "upsell" && "active")}
                style={{ fontSize: 11, minWidth: 58, padding: "5px 10px" }}
                onClick={() => setType("upsell")}
              >
                Upsell
              </button>
              <button
                type="button"
                className={cn("biz-sel-btn", type === "offer" && "active")}
                style={{ fontSize: 11, minWidth: 58, padding: "5px 10px" }}
                onClick={() => setType("offer")}
              >
                Offer
              </button>
            </div>
            {isEdit ? (
              // The spinner lives OUTSIDE .rc-toggle — that class is a fixed
              // 38x21 box whose slider is absolutely positioned over the whole
              // label, so a child would land on top of the switch.
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label
                  className="rc-toggle"
                  title={
                    row?.isAdminApproved === false
                      ? ADMIN_DISABLED_MESSAGE
                      : togglingActive
                        ? "Updating…"
                        : "Enable / disable"
                  }
                  style={{
                    // A disabled input makes label activation a no-op, but the
                    // slider still shows a pointer cursor and hover state.
                    // Killing pointer events makes "in flight" unambiguous.
                    pointerEvents: togglingActive ? "none" : undefined,
                    opacity: togglingActive ? 0.5 : 1,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isActive}
                    disabled={
                      togglingActive ||
                      (row?.isAdminApproved === false && !isActive)
                    }
                    onChange={(event) =>
                      void handleToggleActive(event.target.checked)
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
                {/* The write is a server round-trip, so show it is in flight. */}
                {togglingActive ? (
                  <Loader2
                    className="size-3.5 animate-spin"
                    style={{ color: "var(--text-muted)" }}
                    aria-hidden
                  />
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Image + replace */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label">Image / PDF {optional}</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              <div>
                <div
                  role="button"
                  tabIndex={0}
                  title="Click to upload / replace the image"
                  onClick={handleImagePickerClick}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleImagePickerClick();
                    }
                  }}
                  style={{
                    position: "relative",
                    width: 160,
                    height: 160,
                    borderRadius: 12,
                    border: "1px solid var(--border)",
                    background: "var(--bg-hover)",
                    overflow: "hidden",
                    cursor: "pointer",
                  }}
                >
                  {previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewUrl}
                      alt={name || "Offer image"}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                        width: "100%",
                        height: "100%",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 12,
                        color: "var(--text-muted)",
                      }}
                    >
                      <i
                        className="ti ti-photo-plus"
                        style={{ fontSize: 22, color: "var(--text-dim)" }}
                        aria-hidden
                      />
                      Upload
                    </div>
                  )}
                  {uploading ? (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        background: "rgba(0,0,0,0.45)",
                        color: "#fff",
                      }}
                    >
                      <Loader2 className="size-6 animate-spin" aria-hidden />
                    </div>
                  ) : null}
                </div>
                {previewUrl && !uploading ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ marginTop: 6, padding: "4px 10px", fontSize: 12 }}
                    onClick={() => {
                      setImageKey(null);
                      setPreviewUrl(null);
                    }}
                  >
                    Remove image
                  </button>
                ) : null}
              </div>
              {/* The PDF replaces the CTA URL as the button's target. */}
              <PdfAttachmentField
                teamId={teamId}
                value={pdf}
                onChange={setPdf}
                onUploaded={handlePdfUploaded}
                variant="tile"
              />
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              style={{ display: "none" }}
              onChange={(event) => {
                handleImageSelected(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          {/* Name (required unless a PDF is attached) + Heading */}
          <div className="grid grid-cols-1 gap-3.5">
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-name">
                Name{" "}
                {pdf ? (
                  optional
                ) : (
                  <span style={{ color: "var(--danger)" }}>*</span>
                )}
              </label>
              <input
                id="offer-name"
                type="text"
                className="form-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={
                  pdf ? pdfDisplayName(pdf) : "e.g. Summer Sale 2026"
                }
                style={{ width: "100%", minWidth: 0 }}
              />
            </div>
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-heading">
                Heading {optional}
              </label>
              <input
                id="offer-heading"
                type="text"
                className="form-input"
                value={heading}
                onChange={(event) => setHeading(event.target.value)}
                placeholder="e.g. Get 20% off this summer!"
                style={{ width: "100%", minWidth: 0 }}
              />
            </div>
          </div>

          {/* Sub-heading */}
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label" htmlFor="offer-subheading">
              Sub-heading {optional}
            </label>
            <input
              id="offer-subheading"
              type="text"
              className="form-input"
              value={subheading}
              onChange={(event) => setSubheading(event.target.value)}
              placeholder="e.g. Limited time offer"
              style={{ width: "100%", minWidth: 0 }}
            />
          </div>

          {/* Price */}
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label" htmlFor="offer-price">
              Price {optional}
            </label>
            <input
              id="offer-price"
              type="text"
              inputMode="decimal"
              className="form-input"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              placeholder="e.g. 85.00"
              style={{ width: "100%", minWidth: 0 }}
            />
          </div>

          {/* Description */}
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label" htmlFor="offer-description">
              Description {optional}
            </label>
            <textarea
              id="offer-description"
              className="form-input"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Describe the offer in detail…"
              style={{
                width: "100%",
                minWidth: 0,
                resize: "vertical",
                lineHeight: 1.6,
                minHeight: 60,
              }}
            />
          </div>

          {/* Terms */}
          <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
            <label className="form-label" htmlFor="offer-terms">
              T&amp;C {optional}
            </label>
            <textarea
              id="offer-terms"
              className="form-input"
              rows={4}
              value={terms}
              onChange={(event) => setTerms(event.target.value)}
              placeholder={
                "• Valid until 31 Aug 2026\n• One per customer\n• Cannot be combined with other offers"
              }
              style={{
                width: "100%",
                minWidth: 0,
                resize: "vertical",
                lineHeight: 1.7,
                minHeight: 90,
                fontSize: 13,
              }}
            />
          </div>

          {/* Dates (optional) */}
          <div className="grid grid-cols-1 gap-3.5">
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-start">
                Start Date {optional}
              </label>
              <input
                id="offer-start"
                type="date"
                className="form-input"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                style={{
                  width: "100%",
                  minWidth: 0,
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              />
            </div>
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-end">
                End Date {optional}
              </label>
              <input
                id="offer-end"
                type="date"
                className="form-input"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                style={{
                  width: "100%",
                  minWidth: 0,
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              />
            </div>
          </div>

          {/* CTA */}
          <div className="grid grid-cols-1 gap-3.5">
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-cta-label">
                CTA Button Label {optional}
              </label>
              <input
                id="offer-cta-label"
                type="text"
                className="form-input"
                value={ctaLabel}
                onChange={(event) => setCtaLabel(event.target.value)}
                placeholder="e.g. Claim Offer"
                style={{ width: "100%", minWidth: 0 }}
              />
            </div>
            <div className="form-group" style={{ margin: 0, minWidth: 0 }}>
              <label className="form-label" htmlFor="offer-cta-url">
                CTA URL {optional}
              </label>
              {pdf ? (
                <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                  Using the attached PDF above.
                </div>
              ) : (
                <input
                  id="offer-cta-url"
                  type="url"
                  className="form-input"
                  value={ctaUrl}
                  onChange={(event) => setCtaUrl(event.target.value)}
                  placeholder="https://example.com/offer"
                  style={{ width: "100%", minWidth: 0 }}
                />
              )}
            </div>
          </div>

          {/* Actions */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingTop: 12,
              borderTop: "1px solid var(--border-soft)",
            }}
          >
            {isEdit ? (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "9px 14px" }}
                disabled={deleting}
                onClick={handleDelete}
              >
                {deleting ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Trash2 className="size-4" />
                )}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="kb-save-train-btn"
              style={{ padding: "9px 18px" }}
              disabled={saving}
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
                  {isEdit ? "Save" : "Add"}
                </>
              )}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
