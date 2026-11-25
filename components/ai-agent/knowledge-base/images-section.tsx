"use client";

/**
 * Knowledge Base — Image tab: server-paginated + searchable property cards
 * (name, price, description, link URL, active state) with per-card
 * enable/disable, edit and delete; add + edit run through the ImageEditPanel
 * side panel. Owns its list state; the parent triggers reloads by bumping
 * `refreshTick` (manual Refresh).
 */

import { Loader2, Trash2 } from "lucide-react";
import NextImage from "next/image";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  listKnowledgeImagesPageAction,
  setKnowledgeChunkActiveAction,
} from "@/lib/knowledge/actions";
import { ADMIN_DISABLED_MESSAGE } from "@/lib/knowledge/admin-approval";
import type { KnowledgeDocTag, KnowledgeRow } from "@/lib/knowledge/types";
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

import type { KnowledgeUploadLimits } from "@/lib/knowledge/upload-limits";
import { ImageEditPanel } from "../image-edit-panel";
import {
  formatCreatedAt,
  isRowOpenable,
  rowNotOpenableHint,
  settleAction,
} from "./kb-utils";
import { KbInfo, UploadsDisabledTooltip } from "./kb-widgets";

type ImagesSectionProps = {
  teamId: string;
  /** Why adding new knowledge is refused right now, or null when it isn't.
   *  Disables "Add Image" (the panel is add + edit, so an existing image can
   *  still be opened and corrected); the banner above the tabs explains. */
  uploadsDisabledReason: string | null;
  /** The platform's current image size cap and types, for the upload hint. */
  limits: KnowledgeUploadLimits;
  /** Bumped by the parent (manual Refresh) to reload the list. */
  refreshTick: number;
  deleteRow: (rowId: string, tag: KnowledgeDocTag) => Promise<void>;
};

const IMAGES_PAGE_SIZE = 12;

export function ImagesSection({
  teamId,
  uploadsDisabledReason,
  limits,
  refreshTick,
  deleteRow,
}: ImagesSectionProps) {
  const [imageItems, setImageItems] = useState<KnowledgeRow[]>([]);
  const [imageTotal, setImageTotal] = useState(0);
  const [imagePage, setImagePage] = useState(1);
  const [imageSearchInput, setImageSearchInput] = useState("");
  const [imageSearch, setImageSearch] = useState("");
  const [imagesLoading, setImagesLoading] = useState(false);
  // The side panel handles add + edit (openImageRow null = new).
  const [openImageRow, setOpenImageRow] = useState<KnowledgeRow | null>(null);
  const [imagePanelOpen, setImagePanelOpen] = useState(false);
  // Image row whose card Active toggle is being persisted (disables it).
  const [togglingImageId, setTogglingImageId] = useState<string | null>(null);
  // Image (IMAGE) pending delete confirmation (drives its confirm dialog).
  const [confirmDeleteImage, setConfirmDeleteImage] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const loadImagesPage = useCallback(async () => {
    setImagesLoading(true);
    const result = await settleAction(
      () =>
        listKnowledgeImagesPageAction(teamId, {
          page: imagePage,
          pageSize: IMAGES_PAGE_SIZE,
          search: imageSearch,
        }),
      "Couldn't load your images. Please try again.",
    );
    setImagesLoading(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setImageItems(result.items);
    setImageTotal(result.totalCount);
  }, [teamId, imagePage, imageSearch]);

  // Debounce the Image search box.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setImageSearch(imageSearchInput.trim());
      setImagePage(1);
    }, 350);
    return () => window.clearTimeout(id);
  }, [imageSearchInput]);

  // Reload on paging/search changes AND whenever the parent bumps refreshTick.
  useEffect(() => {
    void loadImagesPage();
  }, [loadImagesPage, refreshTick]);

  const imagesPageCount = Math.max(1, Math.ceil(imageTotal / IMAGES_PAGE_SIZE));

  /** Enable/disable an IMAGE item from its card toggle (optimistic update). */
  function handleToggleImageActive(image: KnowledgeRow, next: boolean) {
    void (async () => {
      setTogglingImageId(image.id);
      const result = await settleAction(
        () => setKnowledgeChunkActiveAction(teamId, image.id, next),
        "Couldn't update this image. Please try again.",
      );
      setTogglingImageId(null);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setImageItems((current) =>
        current.map((row) =>
          row.id === image.id ? { ...row, isActive: next } : row,
        ),
      );
    })();
  }

  return (
    <div>
      <AlertDialog
        open={confirmDeleteImage !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteImage(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              Delete image?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &ldquo;{confirmDeleteImage?.name}&rdquo; will be removed from your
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
                const target = confirmDeleteImage;
                setConfirmDeleteImage(null);
                if (target)
                  void deleteRow(target.id, "IMAGE").then(() =>
                    loadImagesPage(),
                  );
              }}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ImageEditPanel
        teamId={teamId}
        limits={limits}
        open={imagePanelOpen}
        image={openImageRow}
        onClose={() => {
          setImagePanelOpen(false);
          setOpenImageRow(null);
        }}
        onSaved={loadImagesPage}
      />

      <KbInfo>
        Upload product photos, menus, or any visuals the AI can reference
        during conversations. Click a card to manage it.
      </KbInfo>

      {/* Toolbar: Add + search */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <UploadsDisabledTooltip reason={uploadsDisabledReason}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "9px 16px" }}
            disabled={uploadsDisabledReason !== null}
            onClick={() => {
              setOpenImageRow(null);
              setImagePanelOpen(true);
            }}
          >
            <i className="ti ti-plus" style={{ fontSize: 14 }} aria-hidden /> Add
            Image
          </button>
        </UploadsDisabledTooltip>
        <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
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
            value={imageSearchInput}
            onChange={(e) => setImageSearchInput(e.target.value)}
            placeholder="Search images by name…"
            className="form-input"
            style={{ width: "100%", paddingLeft: 34 }}
          />
        </div>
      </div>

      {/* Image list */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {imagesLoading && imageItems.length === 0 ? (
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              padding: 28,
              color: "var(--text-muted)",
            }}
          >
            <Loader2 className="size-5 animate-spin" aria-hidden />
          </div>
        ) : imageItems.length === 0 ? (
          <p
            style={{
              textAlign: "center",
              fontSize: 13,
              color: "var(--text-muted)",
            }}
          >
            {imageSearch
              ? "No images match your search."
              : "No images yet. Click “Add Image” to create one."}
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))",
              gap: 12,
            }}
          >
            {imageItems.map((image) => (
              <div
                key={image.id}
                role="button"
                tabIndex={0}
                aria-disabled={!isRowOpenable(image)}
                onClick={() => {
                  if (!isRowOpenable(image)) return;
                  setOpenImageRow(image);
                  setImagePanelOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (!isRowOpenable(image)) return;
                    setOpenImageRow(image);
                    setImagePanelOpen(true);
                  }
                }}
                title={
                  isRowOpenable(image)
                    ? "Click to edit"
                    : rowNotOpenableHint(image)
                }
                style={{
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "var(--bg-elevated)",
                  cursor: isRowOpenable(image) ? "pointer" : "default",
                  opacity: image.isActive ? 1 : 0.6,
                }}
              >
                {image.imageUrl ? (
                  <div
                    style={{
                      position: "relative",
                      width: "100%",
                      aspectRatio: "4 / 3",
                    }}
                  >
                    <NextImage
                      src={image.imageUrl}
                      alt={image.uploadedContent?.title ?? "Knowledge image"}
                      fill
                      unoptimized
                      style={{ objectFit: "cover" }}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      aspectRatio: "4 / 3",
                      width: "100%",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text-dim)",
                    }}
                  >
                    <i
                      className="ti ti-photo"
                      style={{ fontSize: 26 }}
                      aria-hidden
                    />
                  </div>
                )}
                {/* Properties */}
                <div
                  style={{
                    flex: 1,
                    padding: "8px 10px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {image.uploadedContent?.title ?? "Untitled"}
                    </span>
                    {image.offer?.price ? (
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: "var(--accent)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {[image.offer.currency, image.offer.price]
                          .filter(Boolean)
                          .join(" ")}
                      </span>
                    ) : null}
                  </div>
                  {image.uploadedContent?.desc ? (
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {image.uploadedContent.desc}
                    </div>
                  ) : null}
                  {image.ctaUrl ? (
                    <div
                      title={image.ctaUrl}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11,
                        color: "var(--text-muted)",
                        minWidth: 0,
                      }}
                    >
                      <i
                        className="ti ti-link"
                        style={{ fontSize: 12, flexShrink: 0 }}
                        aria-hidden
                      />
                      <span
                        style={{
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {image.ctaUrl}
                      </span>
                    </div>
                  ) : null}
                  {formatCreatedAt(image.createdAt) ? (
                    <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                      Added {formatCreatedAt(image.createdAt)}
                    </div>
                  ) : null}
                </div>
                {/* Actions: enable/disable + edit + delete */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 10px",
                    borderTop: "1px solid var(--border-soft)",
                  }}
                >
                  <label
                    className="rc-toggle"
                    title={
                      image.isAdminApproved === false
                        ? ADMIN_DISABLED_MESSAGE
                        : image.isActive
                          ? "Disable"
                          : "Enable"
                    }
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={image.isActive}
                      disabled={
                        togglingImageId === image.id ||
                        (image.isAdminApproved === false && !image.isActive)
                      }
                      onChange={(e) =>
                        handleToggleImageActive(image, e.target.checked)
                      }
                    />
                    <span className="rc-toggle-slider" />
                    <span
                      style={{
                        fontSize: 11,
                        color: image.isActive
                          ? "#22a66e"
                          : "var(--text-muted)",
                      }}
                    >
                      {image.isActive ? "Active" : "Inactive"}
                    </span>
                  </label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "4px 6px" }}
                      aria-label="Edit image"
                      disabled={!isRowOpenable(image)}
                      title={
                        isRowOpenable(image)
                          ? undefined
                          : rowNotOpenableHint(image)
                      }
                      onClick={() => {
                        setOpenImageRow(image);
                        setImagePanelOpen(true);
                      }}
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
                      style={{ padding: "4px 6px" }}
                      aria-label="Delete image"
                      onClick={() =>
                        setConfirmDeleteImage({
                          id: image.id,
                          name: image.uploadedContent?.title ?? "this image",
                        })
                      }
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pager */}
        {imagesPageCount > 1 ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 13,
              color: "var(--text-muted)",
            }}
          >
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "6px 12px" }}
              disabled={imagePage <= 1}
              onClick={() => setImagePage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>
              Page {imagePage} of {imagesPageCount} · {imageTotal} image
              {imageTotal === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "6px 12px" }}
              disabled={imagePage >= imagesPageCount}
              onClick={() =>
                setImagePage((p) => Math.min(imagesPageCount, p + 1))
              }
            >
              Next
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
