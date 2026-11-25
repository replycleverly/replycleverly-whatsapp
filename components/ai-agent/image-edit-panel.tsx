"use client";

import { Loader2, Trash2 } from "lucide-react";
import NextImage from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  addKnowledgeImageAction,
  deleteKnowledgeRowAction,
  setKnowledgeChunkActiveAction,
  updateKnowledgeImageAction,
} from "@/lib/knowledge/actions";
import {
  replaceKnowledgeImageFile,
  uploadKnowledgeImageToR2,
} from "@/lib/knowledge/upload-image-client";
import { ADMIN_DISABLED_MESSAGE } from "@/lib/knowledge/admin-approval";
import {
  EXTRACTION_IN_PROGRESS_MESSAGE,
  EXTRACTION_TOO_LONG_MESSAGE,
  MAX_DESCRIPTION_CHARS,
} from "@/lib/knowledge/image-content";
import {
  describeTypes,
  formatLimitMb,
  type KnowledgeUploadLimits,
} from "@/lib/knowledge/upload-limits";
import type { KnowledgeRow } from "@/lib/knowledge/types";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type ImageEditPanelProps = {
  teamId: string;
  /** The platform's current image size cap and types, for the picker hint. */
  limits: KnowledgeUploadLimits;
  /** Whether the panel is open. */
  open: boolean;
  /** The IMAGE row being managed; null = creating a new one. */
  image: KnowledgeRow | null;
  onClose: () => void;
  /** Called after a successful save/replace/toggle/delete so the list refreshes. */
  onSaved: () => void;
};

const optional = (
  <span style={{ fontWeight: 400, color: "var(--text-muted)", fontSize: 11 }}>
    {" "}
    (optional)
  </span>
);

/**
 * Side panel to create or manage a single image item. On create the picture
 * uploads to R2 straight away with NO row and NO name required — the name is
 * only enforced on save, where `addKnowledgeImageAction` creates the row (so
 * cancelling leaves no orphan). On edit the picture replaces in place
 * immediately (`replaceKnowledgeImageAction`, stable object key) and Save
 * persists the metadata via `updateKnowledgeImageAction`.
 */
export function ImageEditPanel({
  teamId,
  limits,
  open,
  image,
  onClose,
  onSaved,
}: ImageEditPanelProps) {
  const isEdit = image !== null;
  const rowId = image?.id ?? null;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  // Optional backlink (web URL or app deeplink) — the chat widget renders the
  // image as a clickable link to this destination.
  const [linkUrl, setLinkUrl] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("");
  const [isActive, setIsActive] = useState(true);
  // What we read off the picture, as the owner may now correct it. Only sent
  // on save once actually touched (`extractedTextDirty`) — posting an untouched
  // copy would overwrite a read that landed while the panel was open.
  const [extractedText, setExtractedText] = useState("");
  const [extractedTextDirty, setExtractedTextDirty] = useState(false);
  // Whether the picture is still being read. Held locally rather than derived
  // from the row on every render because replacing the file reopens the read
  // here, before the refreshed row comes back.
  const [readPending, setReadPending] = useState(false);
  // The stored R2 object key + a browser-usable preview (create mode keeps the
  // key in state until save; edit mode replaces in place).
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // Original file metadata captured at upload time (create mode) so the row
  // keeps storage-accounting info like the legacy upload path did.
  const [pendingMeta, setPendingMeta] = useState<{
    name: string;
    size: number;
    mime: string;
  } | null>(null);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Whether the delete confirmation dialog is open.
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Re-seed the form whenever the panel opens (for a row or a fresh item).
  useEffect(() => {
    if (!open) return;
    setName(image?.uploadedContent?.title ?? image?.content ?? "");
    setDescription(image?.uploadedContent?.desc ?? "");
    setLinkUrl(image?.ctaUrl ?? "");
    setPrice(image?.offer?.price ?? "");
    setCurrency(image?.offer?.currency ?? "");
    setIsActive(image?.isActive ?? true);
    setExtractedText(image?.extractedText ?? "");
    setExtractedTextDirty(false);
    setReadPending(
      image?.jobStatus === "PENDING" || image?.jobStatus === "PROCESSING",
    );
    setImageKey(image?.imageKey ?? null);
    setPreviewUrl(image?.imageUrl ?? null);
    setPendingMeta(null);
    setConfirmDeleteOpen(false);
  }, [
    open,
    image?.id,
    image?.uploadedContent?.title,
    image?.uploadedContent?.desc,
    image?.content,
    image?.ctaUrl,
    image?.offer?.price,
    image?.offer?.currency,
    image?.isActive,
    image?.extractedText,
    image?.jobStatus,
    image?.imageKey,
    image?.imageUrl,
  ]);

  function handleImagePickerClick() {
    if (deleting) return;
    fileInputRef.current?.click();
  }

  function handleImageSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    void (async () => {
      setUploading(true);
      if (rowId) {
        // Edit: swap the file on the existing row in place (same object key).
        // Large images (> 2.5 MB) PUT straight to R2 via a presigned URL.
        const result = await replaceKnowledgeImageFile(
          teamId,
          rowId,
          file,
          imageKey,
        );
        setUploading(false);
        if ("error" in result) {
          toast.error(result.error);
          return;
        }
        const updated = result.rows?.find((r) => r.id === rowId);
        if (updated?.imageUrl) setPreviewUrl(updated.imageUrl);
        // A different picture: the stored text describes the old one and is
        // about to be replaced by the new read, so it is not editable now.
        setReadPending(true);
        setExtractedTextDirty(false);
        onSaved();
        toast.success("Image updated.");
        return;
      }
      // Create: upload to R2 only — the row is created on save. Reuse the
      // object key so re-picking overwrites the same path. Large images (>
      // 2.5 MB) PUT straight to R2 via a presigned URL.
      const result = await uploadKnowledgeImageToR2(teamId, file, imageKey);
      setUploading(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setImageKey(result.objectKey);
      setPreviewUrl(result.url);
      setPendingMeta(result.meta);
    })();
  }

  async function handleToggleActive(next: boolean) {
    if (!rowId) {
      setIsActive(next);
      return;
    }
    setTogglingActive(true);
    const result = await setKnowledgeChunkActiveAction(teamId, rowId, next);
    setTogglingActive(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setIsActive(next);
    onSaved();
  }

  function handleSave() {
    if (!name.trim()) {
      toast.error("Enter a name for this item.");
      return;
    }
    if (!isEdit && !imageKey) {
      toast.error("Upload an image first.");
      return;
    }
    if (extractedTextDirty && extractedText.trim().length > MAX_DESCRIPTION_CHARS) {
      toast.error(EXTRACTION_TOO_LONG_MESSAGE);
      return;
    }
    void (async () => {
      setSaving(true);
      const fields = {
        name,
        description,
        price,
        currency,
        url: linkUrl,
        // Omitted unless edited here, so a plain metadata save never touches
        // the stored text.
        ...(extractedTextDirty ? { extractedText } : {}),
      };
      const result = rowId
        ? await updateKnowledgeImageAction(teamId, rowId, fields)
        : await addKnowledgeImageAction(teamId, {
            ...fields,
            imageKey,
            imageMeta: pendingMeta,
          });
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

  // Runs the actual deletion once the user confirms in the dialog. The dialog
  // stays open (with a spinner) until the request settles so no other action
  // can race it.
  function handleConfirmDelete() {
    if (!rowId || !image) return;
    void (async () => {
      setDeleting(true);
      const result = await deleteKnowledgeRowAction(teamId, rowId, image.docTag);
      setDeleting(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setConfirmDeleteOpen(false);
      onSaved();
      toast.success("Deleted.");
      onClose();
    })();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // Block closing the panel while a delete is in flight.
        if (!next && !deleting) onClose();
      }}
    >
      <SheetContent className="w-full overflow-y-auto border-border sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-display text-foreground">
            {isEdit ? "Edit image" : "New image"}
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            The AI references the image, name, description and price when
            responding to customers; the link makes the image clickable in chat.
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
          {/* Active toggle (existing rows only) */}
          {isEdit ? (
            <label
              className="rc-toggle"
              title={
                image?.isAdminApproved === false
                  ? ADMIN_DISABLED_MESSAGE
                  : "Enable / disable"
              }
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                alignSelf: "flex-end",
              }}
            >
              <input
                type="checkbox"
                checked={isActive}
                disabled={
                  togglingActive ||
                  deleting ||
                  (image?.isAdminApproved === false && !isActive)
                }
                onChange={(event) =>
                  void handleToggleActive(event.target.checked)
                }
              />
              <span className="rc-toggle-slider" />
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {isActive ? "Active" : "Inactive"}
              </span>
            </label>
          ) : null}

          {/* Image + upload/replace */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label">
              Image{" "}
              {isEdit ? null : <span style={{ color: "var(--danger)" }}>*</span>}
            </label>
            <div
              role="button"
              tabIndex={deleting ? -1 : 0}
              aria-disabled={deleting}
              title="Click to upload / replace the image"
              onClick={handleImagePickerClick}
              onKeyDown={(event) => {
                if (deleting) return;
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
                cursor: deleting ? "not-allowed" : "pointer",
                opacity: deleting ? 0.5 : 1,
              }}
            >
              {previewUrl ? (
                <NextImage
                  src={previewUrl}
                  alt={name || "Knowledge image"}
                  fill
                  unoptimized
                  style={{ objectFit: "cover" }}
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
            <div
              style={{
                fontSize: 12,
                color: "var(--text-muted)",
                marginTop: 6,
              }}
            >
              Click the box to {previewUrl ? "replace" : "upload"} the image
              ({describeTypes(limits.allowedImageTypes).join("/")}, max{" "}
              {formatLimitMb(limits.maxImageBytes)}).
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

          {/* Name */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="image-edit-name">
              Name <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              id="image-edit-name"
              type="text"
              className="form-input"
              value={name}
              disabled={deleting}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Grilled Salmon"
              style={{ width: "100%" }}
            />
          </div>

          {/* Description */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="image-edit-description">
              Description {optional}
            </label>
            <input
              id="image-edit-description"
              type="text"
              className="form-input"
              value={description}
              disabled={deleting}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="e.g. Pan-seared with lemon butter"
              style={{ width: "100%" }}
            />
          </div>

          {/* Link URL — optional backlink; clicking the image in chat opens it. */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="image-edit-link-url">
              Link URL{" "}
              <span
                style={{
                  fontWeight: 400,
                  color: "var(--text-muted)",
                  fontSize: 11,
                }}
              >
                (optional: clicking the image in chat opens this link)
              </span>
            </label>
            <input
              id="image-edit-link-url"
              type="url"
              className="form-input"
              value={linkUrl}
              disabled={deleting}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder="https://example.com/product"
              style={{ width: "100%" }}
            />
          </div>

          {/* Price + Currency */}
          <div style={{ display: "flex", gap: 10 }}>
            <div className="form-group" style={{ margin: 0, flex: 1 }}>
              <label className="form-label" htmlFor="image-edit-price">
                Price {optional}
              </label>
              <input
                id="image-edit-price"
                type="text"
                inputMode="decimal"
                className="form-input"
                value={price}
                disabled={deleting}
                onChange={(event) => setPrice(event.target.value)}
                placeholder="e.g. 85.00"
                style={{ width: "100%" }}
              />
            </div>
            <div className="form-group" style={{ margin: 0, width: 90 }}>
              <label className="form-label" htmlFor="image-edit-currency">
                Currency
              </label>
              <input
                id="image-edit-currency"
                type="text"
                className="form-input"
                value={currency}
                disabled={deleting}
                onChange={(event) => setCurrency(event.target.value)}
                placeholder="USD"
                maxLength={5}
                style={{ width: "100%", textTransform: "uppercase" }}
              />
            </div>
          </div>

          {/* What we read out of the picture — the other half of what the AI
              searches, and editable because a wrong or thin read is exactly
              what the owner is best placed to fix. Only on an existing item:
              nothing has been read yet while the row is still being created. */}
          {isEdit ? (
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="image-edit-extracted">
                Text in this image{" "}
                <span
                  style={{
                    fontWeight: 400,
                    color: "var(--text-muted)",
                    fontSize: 11,
                  }}
                >
                  (what the AI read from the picture — you can correct it)
                </span>
              </label>
              {/* The reason sits on the wrapper: a disabled textarea emits no
                  pointer events, so a title on the control itself never shows. */}
              <div title={readPending ? EXTRACTION_IN_PROGRESS_MESSAGE : undefined}>
                <textarea
                  id="image-edit-extracted"
                  className="form-input"
                  value={extractedText}
                  disabled={readPending || deleting}
                  onChange={(event) => {
                    setExtractedText(event.target.value);
                    setExtractedTextDirty(true);
                  }}
                  placeholder={
                    readPending
                      ? ""
                      : "Nothing readable was found in this picture — describe what it shows so the AI can answer from it."
                  }
                  style={{
                    width: "100%",
                    minHeight: 132,
                    fontSize: 13,
                    lineHeight: 1.55,
                    resize: "vertical",
                  }}
                />
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 10,
                  fontSize: 12,
                  color: "var(--text-muted)",
                  marginTop: 6,
                }}
              >
                <span
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    flex: 1,
                  }}
                >
                  {readPending ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      {EXTRACTION_IN_PROGRESS_MESSAGE}
                    </>
                  ) : (
                    "Saved with the name and description above as what customers' questions are matched against."
                  )}
                </span>
                <span
                  style={{
                    whiteSpace: "nowrap",
                    color:
                      extractedText.trim().length > MAX_DESCRIPTION_CHARS
                        ? "var(--danger)"
                        : "var(--text-muted)",
                  }}
                >
                  {extractedText.trim().length.toLocaleString("en-US")} /{" "}
                  {MAX_DESCRIPTION_CHARS.toLocaleString("en-US")}
                </span>
              </div>
            </div>
          ) : null}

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
                disabled={deleting || saving || uploading || togglingActive}
                onClick={() => setConfirmDeleteOpen(true)}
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
              disabled={saving || uploading || deleting}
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
                  {isEdit ? "Save" : "Add"}
                </>
              )}
            </button>
          </div>
        </div>

        <AlertDialog
          open={confirmDeleteOpen}
          onOpenChange={(next) => {
            // Keep the dialog open while the delete request is in flight.
            if (!deleting) setConfirmDeleteOpen(next);
          }}
        >
          <AlertDialogContent className="rounded-[20px] border-border">
            <AlertDialogHeader>
              <AlertDialogTitle className="font-display text-foreground">
                Delete image?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground">
                &ldquo;{name || "This image"}&rdquo; will be removed from your
                knowledge base and the AI will stop using it. This can&rsquo;t
                be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                className="rounded-[10px] border-border"
                disabled={deleting}
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  // Prevent the dialog's default close-on-click so the spinner
                  // stays visible until the request settles.
                  event.preventDefault();
                  handleConfirmDelete();
                }}
                disabled={deleting}
                className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
              >
                {deleting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />{" "}
                    Deleting…
                  </>
                ) : (
                  "Delete"
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
