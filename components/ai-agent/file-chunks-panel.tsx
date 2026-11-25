"use client";

import { Check, ImagePlus, Info, Loader2, Pencil, Search, Trash2, X } from "lucide-react";
import NextImage from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  deleteKnowledgeRowAction,
  listKnowledgeChunksPageAction,
  listTeamContentTypesAction,
  setKnowledgeChunkActiveAction,
  updateKnowledgeChunkContentAction,
  updateKnowledgeChunkContentTypeAction,
  updateKnowledgeChunkEnrichmentAction,
} from "@/lib/knowledge/actions";
import { uploadKnowledgeImageToR2 } from "@/lib/knowledge/upload-image-client";
import { ADMIN_DISABLED_MESSAGE } from "@/lib/knowledge/admin-approval";
import type { KnowledgeOffer, KnowledgeRow } from "@/lib/knowledge/types";
import { settleAction } from "./knowledge-base/kb-utils";
import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import {
  ChunkStatusPill,
  formatContentTypeLabel,
  PlanLockedNotice,
} from "./kb-shared";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const CHUNKS_PAGE_SIZE = 10;

type FileChunksPanelProps = {
  teamId: string;
  kbEntitlements: KnowledgeBaseEntitlements;
  /**
   * The SOURCE row whose chunks are shown; null closes the panel. Either an
   * uploaded document (FILE / FAQ_FILE) or a crawled URL (REFLINK) — both store
   * their extracted passages as child rows keyed by `file_ref_id`.
   */
  file: KnowledgeRow | null;
  onClose: () => void;
};

export function FileChunksPanel({
  teamId,
  kbEntitlements,
  file,
  onClose,
}: FileChunksPanelProps) {
  const [items, setItems] = useState<KnowledgeRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  // The team's established content-type labels, offered as reassign options so
  // editors reuse a label instead of coining a near-duplicate.
  const [contentTypes, setContentTypes] = useState<string[]>([]);

  const fileId = file?.id ?? null;
  // A crawled page has no filename — its URL is the heading.
  const isLink = file?.docTag === "REFLINK";
  const fileName = isLink
    ? (file?.ctaUrl ?? file?.content ?? "Link")
    : (file?.uploadedContent?.title ?? file?.fileMeta?.name ?? "Document");
  // FAQ document uploads: chunks are pure Q&A pairs, rendered as question +
  // answer rather than raw text.
  const isFaqFile = file?.docTag === "FAQ_FILE";
  // Image / CTA / offer enrichment belongs to uploaded documents only. A
  // crawled page is a mirror of someone's website and a FAQ pair is a plain
  // Q&A — attaching rich media to either has no delivery path, so the whole
  // block is dropped and only edit / enable-disable / delete remain.
  const showEnrichment = !isFaqFile && !isLink;

  // Reset paging/search whenever a different file opens.
  useEffect(() => {
    setPage(1);
    setSearch("");
    setSearchInput("");
  }, [fileId]);

  // Debounce the search box into the applied `search`.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  /**
   * Load the current chunk page. `silent` re-reads WITHOUT toggling `loading`,
   * so in-place row updates (e.g. the enable/disable toggle) refresh the data
   * where it stands instead of swapping the whole list for the spinner. The
   * initial load and page/search changes stay non-silent.
   */
  const load = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!fileId) return;
      if (!opts.silent) setLoading(true);
      const result = await settleAction(
        () =>
          listKnowledgeChunksPageAction(teamId, fileId, {
            page,
            pageSize: CHUNKS_PAGE_SIZE,
            search,
          }),
        "Couldn't load this file's content. Please try again.",
      );
      if (!opts.silent) setLoading(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setItems(result.items);
      setTotal(result.totalCount);
    },
    [teamId, fileId, page, search],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** Re-read the team's content-type vocabulary (an edit can add/retire one). */
  const loadContentTypes = useCallback(async () => {
    if (!fileId) return;
    const result = await settleAction(
      () => listTeamContentTypesAction(teamId),
      "Couldn't load content types.",
    );
    if ("error" in result) return; // Non-blocking: the free-text path still works.
    setContentTypes(result.items);
  }, [teamId, fileId]);

  useEffect(() => {
    void loadContentTypes();
  }, [loadContentTypes]);

  const pageCount = Math.max(1, Math.ceil(total / CHUNKS_PAGE_SIZE));

  return (
    <Sheet open={file !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto border-border sm:max-w-xl">
        <SheetHeader>
          <SheetTitle
            className="font-display text-foreground"
            style={{ overflowWrap: "anywhere" }}
          >
            {fileName}
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            {isFaqFile
              ? "Q&A pairs the AI extracted from this document. Edit the wording, enable/disable, or delete a pair."
              : isLink
                ? "Content the AI extracted from this page. Edit the wording, enable/disable, or delete a piece."
                : "Extracted content the AI learned from this document. Edit the wording, enable/disable or delete a piece, and attach an image, CTA, or offer to it."}
          </SheetDescription>
        </SheetHeader>

        {/* The base SheetContent has no padding (only SheetHeader is inset with
            p-4), so the body would sit flush against the panel edges. Match the
            header's 16px horizontal inset and add bottom breathing room. */}
        <div
          style={{
            marginTop: 14,
            paddingInline: 16,
            paddingBottom: 20,
          }}
        >
          {/* Search */}
          <div style={{ position: "relative", marginBottom: 12 }}>
            <Search
              className="size-4"
              style={{
                position: "absolute",
                left: 10,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-dim)",
              }}
              aria-hidden
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search extracted content…"
              className="form-input"
              style={{ width: "100%", paddingLeft: 32 }}
            />
          </div>

          {loading ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 32,
                color: "var(--text-muted)",
              }}
            >
              <Loader2 className="size-5 animate-spin" aria-hidden />
            </div>
          ) : items.length === 0 ? (
            <div
              style={{
                padding: 28,
                textAlign: "center",
                fontSize: 13.5,
                color: "var(--text-muted)",
              }}
            >
              {search
                ? "No extracted content matches your search."
                : "No extracted content yet for this document."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {items.map((chunk) => (
                <ChunkCard
                  key={chunk.id}
                  teamId={teamId}
                  chunk={chunk}
                  kbEntitlements={kbEntitlements}
                  qaOnly={isFaqFile}
                  showEnrichment={showEnrichment}
                  contentTypes={contentTypes}
                  onChanged={() => load({ silent: true })}
                  onContentTypeChanged={async () => {
                    await load({ silent: true });
                    await loadContentTypes();
                  }}
                />
              ))}
            </div>
          )}

          {/* Pager */}
          {pageCount > 1 ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginTop: 14,
                fontSize: 13,
                color: "var(--text-muted)",
              }}
            >
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "6px 12px" }}
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span>
                Page {page} of {pageCount} · {total} item{total === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "6px 12px" }}
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ── One extracted-chunk card ──────────────────────────────────────────── */

/**
 * Split an extracted FAQ chunk into its question/answer. Cloud Run stores FAQ
 * document chunks as "Question: … | Answer: …" (fall back to "Q: …\nA: …" for
 * manual-style content). Returns null when the content doesn't match, so the
 * card can fall back to the raw-text rendering.
 */
function parseQaChunk(
  content: string | null,
): { question: string; answer: string } | null {
  const text = (content ?? "").trim();
  const piped = text.match(/^Question:\s*([\s\S]*?)\s*\|\s*Answer:\s*([\s\S]*)$/i);
  if (piped) return { question: piped[1].trim(), answer: piped[2].trim() };
  const lined = text.match(/^Q:\s*([\s\S]*?)\s*\nA:\s*([\s\S]*)$/i);
  if (lined) return { question: lined[1].trim(), answer: lined[2].trim() };
  return null;
}

function ChunkCard({
  teamId,
  chunk,
  kbEntitlements,
  qaOnly,
  showEnrichment,
  contentTypes,
  onChanged,
  onContentTypeChanged,
}: {
  teamId: string;
  chunk: KnowledgeRow;
  kbEntitlements: KnowledgeBaseEntitlements;
  /** FAQ-document chunk: render as Question/Answer instead of raw text. */
  qaOnly: boolean;
  /** Show the image / CTA / offer block (uploaded documents only). */
  showEnrichment: boolean;
  /** The team's existing labels, offered as reassign options. */
  contentTypes: string[];
  onChanged: () => Promise<void> | void;
  onContentTypeChanged: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Inline text editing of the extracted passage (null = not editing).
  const [draft, setDraft] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  // Structured Q&A view for FAQ-document chunks (raw text as fallback).
  const qa = qaOnly ? parseQaChunk(chunk.content) : null;
  // Switched off by the platform: the toggle may still turn the chunk OFF, but
  // turning it back ON is refused server-side, so don't offer it.
  const adminLocked = chunk.isAdminApproved === false;

  const run = useCallback(
    async (action: () => Promise<{ error?: string } | unknown>) => {
      setBusy(true);
      // settleAction: a throw used to skip setBusy(false), leaving this chunk
      // card disabled for the rest of the session with nothing shown.
      const result = (await settleAction(
        async () => (await action()) ?? {},
        "Couldn't update this item. Please try again.",
      )) as { error?: string } | undefined;
      setBusy(false);
      if (result && "error" in result && result.error) {
        toast.error(result.error);
        return false;
      }
      await onChanged();
      return true;
    },
    [onChanged],
  );

  const toggleActive = () =>
    run(() =>
      setKnowledgeChunkActiveAction(teamId, chunk.id, !chunk.isActive),
    );

  const doDelete = async () => {
    const ok = await run(() =>
      deleteKnowledgeRowAction(teamId, chunk.id, chunk.docTag),
    );
    if (ok) toast.success("Content removed.");
  };

  const saveContent = async () => {
    if (draft === null) return;
    const ok = await run(() =>
      updateKnowledgeChunkContentAction(teamId, chunk.id, draft),
    );
    if (ok) {
      setDraft(null);
      toast.success("Content updated.");
    }
  };

  const onImagePicked = (files: FileList | null) => {
    const image = files?.[0];
    if (!image) return;
    void run(async () => {
      // Upload the bytes first (streamed ≤ 2.5 MB, presigned direct-to-R2 above
      // that), then attach the returned object key to this chunk.
      const uploaded = await uploadKnowledgeImageToR2(teamId, image);
      if ("error" in uploaded) return uploaded;
      const r = await updateKnowledgeChunkEnrichmentAction(teamId, chunk.id, {
        imageUrl: uploaded.objectKey,
      });
      if (!("error" in r)) toast.success("Image attached.");
      return r;
    });
  };

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: 12,
        padding: 14,
        background: "var(--bg-elevated)",
        opacity: chunk.isActive ? 1 : 0.6,
      }}
    >
      {/* Header: index + status + toggle + delete */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            #{(chunk.chunkIndex ?? 0) + 1}
          </span>
          <ChunkStatusPill status={chunk.jobStatus} />
          <ChunkContentType
            teamId={teamId}
            chunk={chunk}
            contentTypes={contentTypes}
            onSaved={onContentTypeChanged}
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 10px" }}
            aria-label="Edit content"
            title="Edit content"
            disabled={busy || draft !== null}
            onClick={() => setDraft(chunk.content ?? "")}
          >
            <Pencil className="size-4" />
          </button>
          <label
            className="rc-toggle"
            title={
              adminLocked
                ? ADMIN_DISABLED_MESSAGE
                : chunk.isActive
                  ? "Enabled"
                  : "Disabled"
            }
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={chunk.isActive}
              disabled={busy || (adminLocked && !chunk.isActive)}
              onChange={toggleActive}
            />
            <span className="rc-toggle-slider" />
          </label>
          {confirmDelete ? (
            <span style={{ display: "inline-flex", gap: 6 }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "4px 8px", fontSize: 12 }}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                style={{
                  padding: "4px 8px",
                  fontSize: 12,
                  borderRadius: 8,
                  border: "none",
                  background: "var(--danger)",
                  color: "#fff",
                  cursor: "pointer",
                }}
                disabled={busy}
                onClick={doDelete}
              >
                Delete
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "6px 10px" }}
              aria-label="Delete content"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      </div>

      {/* Extracted text — editable in place; FAQ chunks otherwise render as a
          structured Q&A pair. The editor always shows the RAW stored text, so a
          Q&A pair stays in the "Question: … | Answer: …" form the parser reads. */}
      {draft !== null ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <textarea
            className="form-input"
            style={{
              width: "100%",
              minHeight: 132,
              fontSize: 13,
              lineHeight: 1.55,
              resize: "vertical",
            }}
            value={draft}
            disabled={busy}
            autoFocus
            aria-label="Extracted content"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              // Enter inserts newlines here, so commit on the usual modifier.
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                void saveContent();
              }
            }}
          />
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "6px 12px", fontSize: 12.5 }}
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="kb-save-train-btn"
              style={{ padding: "6px 12px", fontSize: 12.5 }}
              disabled={busy || !draft.trim()}
              onClick={() => void saveContent()}
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Check className="size-3.5" aria-hidden />
              )}{" "}
              Save
            </button>
            {qaOnly ? (
              <span style={{ fontSize: 11.5, color: "var(--text-dim)" }}>
                Keep the “Question: … | Answer: …” format.
              </span>
            ) : null}
          </div>
        </div>
      ) : qa ? (
        <div
          style={{
            fontSize: 13,
            lineHeight: 1.55,
            maxHeight: 160,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>
            {qa.question}
          </div>
          <div style={{ color: "var(--text-muted)", whiteSpace: "pre-wrap" }}>
            {qa.answer}
          </div>
        </div>
      ) : (
        <div
          style={{
            fontSize: 13,
            lineHeight: 1.55,
            color: "var(--text-body)",
            whiteSpace: "pre-wrap",
            maxHeight: 160,
            overflowY: "auto",
          }}
        >
          {chunk.content?.trim() || "(no text)"}
        </div>
      )}

      {/* Enrichment: image / CTA / offer — uploaded documents only. */}
      {showEnrichment ? (
      <div
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: "1px solid var(--border-soft)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {/* Image */}
        {kbEntitlements.image ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <ChunkImage url={chunk.imageUrl} />
            <div style={{ display: "flex", gap: 8 }}>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  onImagePicked(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "6px 12px", fontSize: 12.5 }}
                disabled={busy}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImagePlus className="size-4" style={{ marginRight: 6 }} />
                {chunk.imageUrl ? "Replace image" : "Attach image"}
              </button>
              {chunk.imageUrl ? (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "6px 10px", fontSize: 12.5 }}
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      updateKnowledgeChunkEnrichmentAction(teamId, chunk.id, {
                        imageUrl: null,
                      }),
                    )
                  }
                >
                  <X className="size-4" />
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <PlanLockedNotice title="Attach an image" minPlan="Growth" />
        )}

        {/* CTA */}
        {kbEntitlements.cta ? (
          <CtaField
            initial={chunk.ctaUrl ?? ""}
            busy={busy}
            onSave={(ctaUrl) =>
              run(() =>
                updateKnowledgeChunkEnrichmentAction(teamId, chunk.id, {
                  ctaUrl: ctaUrl || null,
                }),
              )
            }
          />
        ) : (
          <PlanLockedNotice title="Attach a CTA" minPlan="Growth" />
        )}

        {/* Offer */}
        {kbEntitlements.upsell ? (
          <OfferField
            initial={chunk.offer}
            busy={busy}
            onSave={(offer) =>
              run(() =>
                updateKnowledgeChunkEnrichmentAction(teamId, chunk.id, {
                  offer,
                }),
              )
            }
          />
        ) : (
          <PlanLockedNotice title="Attach an offer" minPlan="Growth" />
        )}
      </div>
      ) : null}
    </div>
  );
}

/* ── AI-detected content type (view + reassign) ─────────────────────────── */

/** Sentinel for the "type a new label" option in the reassign dropdown. */
const CUSTOM_TYPE_OPTION = "__custom__";
/** Sentinel for the "Not classified" (empty) option — Radix Select forbids "". */
const UNCLASSIFIED_OPTION = "__unclassified__";

/**
 * Shows the label the extraction engine gave this chunk, with an explanation on
 * hover, and lets an editor correct it. The label is a retrieval hint: the
 * widget classifies the customer's question into one of the team's labels and
 * pulls that bucket first, so a mis-detected chunk is reachable only by the
 * semantic fallback until it's reassigned.
 */
function ChunkContentType({
  teamId,
  chunk,
  contentTypes,
  onSaved,
}: {
  teamId: string;
  chunk: KnowledgeRow;
  contentTypes: string[];
  onSaved: () => Promise<void> | void;
}) {
  const current = chunk.extractedContentType?.trim() ?? "";
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(current);
  const [custom, setCustom] = useState("");

  const openEditor = () => {
    setSelected(current);
    setCustom("");
    setEditing(true);
  };

  const save = async () => {
    const value = selected === CUSTOM_TYPE_OPTION ? custom : selected;
    if (!value.trim()) {
      toast.error("Choose or enter a content type.");
      return;
    }
    setBusy(true);
    const result = await settleAction(
      () => updateKnowledgeChunkContentTypeAction(teamId, chunk.id, value),
      "Couldn't update the content type. Please try again.",
    );
    setBusy(false);
    if (result && "error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    setEditing(false);
    toast.success("Content type updated.");
    await onSaved();
  };

  if (editing) {
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
        }}
      >
        <Select
          value={selected === "" ? UNCLASSIFIED_OPTION : selected}
          disabled={busy}
          onValueChange={(v) =>
            setSelected(v === UNCLASSIFIED_OPTION ? "" : v)
          }
        >
          <SelectTrigger
            className="form-input"
            style={{ fontSize: 12, padding: "3px 8px", height: 28 }}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {/* An unclassified chunk has nothing to preselect. */}
            {current ? null : (
              <SelectItem value={UNCLASSIFIED_OPTION}>Not classified</SelectItem>
            )}
            {contentTypes.map((type) => (
              <SelectItem key={type} value={type}>
                {formatContentTypeLabel(type)}
              </SelectItem>
            ))}
            {/* A label only this chunk carries won't be in the team list yet. */}
            {current && !contentTypes.includes(current) ? (
              <SelectItem value={current}>
                {formatContentTypeLabel(current)}
              </SelectItem>
            ) : null}
            <SelectItem value={CUSTOM_TYPE_OPTION}>New content type…</SelectItem>
          </SelectContent>
        </Select>

        {selected === CUSTOM_TYPE_OPTION ? (
          <input
            type="text"
            className="form-input"
            style={{ fontSize: 12, padding: "3px 8px", height: 28, width: 150 }}
            placeholder="e.g. Delivery Policy"
            value={custom}
            disabled={busy}
            autoFocus
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : null}

        <button
          type="button"
          className="btn-secondary"
          style={{ padding: "4px 8px", fontSize: 12 }}
          aria-label="Save content type"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Check className="size-3.5" aria-hidden />
          )}
        </button>
        <button
          type="button"
          className="btn-secondary"
          style={{ padding: "4px 8px", fontSize: 12 }}
          aria-label="Cancel"
          disabled={busy}
          onClick={() => setEditing(false)}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </span>
    );
  }

  const label = current ? formatContentTypeLabel(current) : "Not classified";

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            {/* Focusable so the explanation is reachable by keyboard, not just
                on hover (Radix opens the tooltip on focus too). */}
            <span
              tabIndex={0}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11.5,
                fontWeight: 600,
                padding: "3px 9px",
                borderRadius: 100,
                whiteSpace: "nowrap",
                cursor: "help",
                color: current ? "var(--accent)" : "var(--text-muted)",
                background: current ? "var(--accent-soft)" : "var(--bg-hover)",
              }}
            >
              <Info className="size-3" aria-hidden />
              {label}
            </span>
          </TooltipTrigger>
          <TooltipContent style={{ maxWidth: 260 }}>
            {current
              ? `The AI filed this under “${label}”. It looks here first when a customer asks about that topic. Change it if this content belongs somewhere else.`
              : "The AI hasn't filed this under a topic yet, so it's only found by general search. Pick one to make it easier to match."}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <button
        type="button"
        aria-label="Change content type"
        title="Change content type"
        onClick={openEditor}
        style={{
          display: "inline-flex",
          alignItems: "center",
          padding: 3,
          border: "none",
          background: "transparent",
          color: "var(--text-dim)",
          cursor: "pointer",
        }}
      >
        <Pencil className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/** Thumbnail: the attached image, or a neutral dummy placeholder. */
function ChunkImage({ url }: { url: string | null }) {
  if (url) {
    return (
      <NextImage
        src={url}
        alt=""
        width={64}
        height={64}
        unoptimized
        style={{
          width: 64,
          height: 64,
          objectFit: "cover",
          borderRadius: 8,
          border: "1px solid var(--border)",
        }}
      />
    );
  }
  return (
    <div
      style={{
        width: 64,
        height: 64,
        borderRadius: 8,
        border: "1px dashed var(--border)",
        background: "var(--bg-hover)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--text-dim)",
      }}
      aria-label="No image"
    >
      <ImagePlus className="size-5" aria-hidden />
    </div>
  );
}

function CtaField({
  initial,
  busy,
  onSave,
}: {
  initial: string;
  busy: boolean;
  onSave: (ctaUrl: string) => void;
}) {
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  const dirty = value.trim() !== initial.trim();
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <input
        type="url"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="CTA link (https://…)"
        className="form-input"
        style={{ flex: 1 }}
      />
      <button
        type="button"
        className="btn-secondary"
        style={{ padding: "6px 12px", fontSize: 12.5 }}
        disabled={busy || !dirty}
        onClick={() => onSave(value.trim())}
      >
        Save
      </button>
    </div>
  );
}

function OfferField({
  initial,
  busy,
  onSave,
}: {
  initial: KnowledgeOffer | null;
  busy: boolean;
  onSave: (offer: KnowledgeOffer | null) => void;
}) {
  const [heading, setHeading] = useState(initial?.heading ?? "");
  const [subheading, setSubheading] = useState(initial?.subheading ?? "");
  const [price, setPrice] = useState(initial?.price ?? "");

  useEffect(() => {
    setHeading(initial?.heading ?? "");
    setSubheading(initial?.subheading ?? "");
    setPrice(initial?.price ?? "");
  }, [initial]);

  const save = () => {
    if (!heading.trim() && !subheading.trim() && !price.trim()) {
      onSave(null);
      return;
    }
    onSave({
      heading: heading.trim() || null,
      subheading: subheading.trim() || null,
      price: price.trim() || null,
      ctaLabel: initial?.ctaLabel ?? null,
      ctaUrl: initial?.ctaUrl ?? null,
      terms: initial?.terms ?? null,
      type: initial?.type ?? "upsell",
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)" }}>
        Offer
      </div>
      <input
        type="text"
        value={heading}
        onChange={(e) => setHeading(e.target.value)}
        placeholder="Offer heading"
        className="form-input"
      />
      <input
        type="text"
        value={subheading}
        onChange={(e) => setSubheading(e.target.value)}
        placeholder="Short description"
        className="form-input"
      />
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="text"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="Price (e.g. 45 QAR)"
          className="form-input"
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="btn-secondary"
          style={{ padding: "6px 12px", fontSize: 12.5 }}
          disabled={busy}
          onClick={save}
        >
          Save
        </button>
      </div>
    </div>
  );
}
