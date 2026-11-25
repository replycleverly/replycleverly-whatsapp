"use client";

/**
 * Knowledge Base — Links tab: add a URL for crawling + the indexed-URL list.
 * The link rows come from the parent's shared rows fetch (REFLINK tag); this
 * section owns only its input + delete-confirmation state.
 */

import { Eye, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  addKnowledgeLinkAction,
  reindexKnowledgeLinkAction,
} from "@/lib/knowledge/actions";
import { formatCreatedAt } from "./kb-utils";
import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import type {
  KnowledgeDocTag,
  KnowledgeMutationResult,
  KnowledgeRow,
} from "@/lib/knowledge/types";
import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";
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

import { FileChunksPanel } from "../file-chunks-panel";
import { KbListSkeleton } from "../kb-shared";
import { isRowOpenable, rowNotOpenableHint } from "./kb-utils";
import {
  KbInfo,
  KbRefreshButton,
  StatusPill,
  UploadsDisabledTooltip,
} from "./kb-widgets";

type LinksSectionProps = {
  teamId: string;
  /** Why adding new knowledge is refused right now, or null when it isn't.
   *  Disables this tab's add control; the banner above the tabs explains. */
  uploadsDisabledReason: string | null;
  entitlements: KnowledgeBaseEntitlements;
  links: KnowledgeRow[];
  isLoadingRows: boolean;
  busyTag: KnowledgeDocTag | null;
  runTagged: (
    tag: KnowledgeDocTag,
    fn: () => Promise<KnowledgeMutationResult>,
    onSuccess?: () => void,
  ) => Promise<void>;
  markDirty: (tab: KnowledgeBaseTab) => void;
  deleteRow: (rowId: string, tag: KnowledgeDocTag) => Promise<void>;
  openFailedRowId: string | null;
  toggleFailedRow: (rowId: string) => void;
  /** Re-check Cloud Run indexing status (shared with the other cloud-run tabs). */
  onRefresh: () => void;
  isRefreshing: boolean;
};

export function LinksSection({
  teamId,
  uploadsDisabledReason,
  entitlements,
  links,
  isLoadingRows,
  busyTag,
  runTagged,
  markDirty,
  deleteRow,
  openFailedRowId,
  toggleFailedRow,
  onRefresh,
  isRefreshing,
}: LinksSectionProps) {
  const [newLink, setNewLink] = useState("");
  // Link (REFLINK) pending delete confirmation (drives its confirm dialog).
  const [confirmDeleteLink, setConfirmDeleteLink] = useState<{
    id: string;
    name: string;
  } | null>(null);
  // Crawled page whose extracted-content side panel is open (null = closed).
  const [openLinkRow, setOpenLinkRow] = useState<KnowledgeRow | null>(null);
  // Link whose manual re-crawl is in flight, so only THAT row's button spins
  // (busyTag is tab-wide and would spin every row at once).
  const [reindexingId, setReindexingId] = useState<string | null>(null);

  async function reindexLink(rowId: string) {
    if (reindexingId) return;
    setReindexingId(rowId);
    try {
      // Goes through the shared funnel so the returned rows are merged in and
      // the pill flips to "Indexing…" straight away; the realtime
      // knowledge_doc_processed event carries it the rest of the way.
      await runTagged("REFLINK", () =>
        reindexKnowledgeLinkAction(teamId, rowId),
      );
    } finally {
      setReindexingId(null);
    }
  }

  return (
    <div>
      <AlertDialog
        open={confirmDeleteLink !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteLink(null);
        }}
      >
        <AlertDialogContent className="rounded-[20px] border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-foreground">
              Delete link?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &ldquo;{confirmDeleteLink?.name}&rdquo; will be removed from your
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
                const target = confirmDeleteLink;
                setConfirmDeleteLink(null);
                if (target) void deleteRow(target.id, "REFLINK");
              }}
              className="rounded-[10px] bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FileChunksPanel
        teamId={teamId}
        kbEntitlements={entitlements}
        file={openLinkRow}
        onClose={() => setOpenLinkRow(null)}
      />

      <KbInfo>
        Add website URLs for the AI to scan and index. It will crawl and
        extract content from these pages to train on. Great for documentation
        sites, help centres, and product pages. Every website is refreshed
        automatically each morning at 10:00 (Qatar time), so changes on your
        site reach the AI the same day.
        {/* Owners routinely expect one URL to pull in a whole site; saying so
            up front saves a support round trip when only that page trains. */}
        <div style={{ marginTop: 8 }}>
          <strong style={{ fontWeight: 600 }}>
            Each URL is indexed on its own. The AI reads only the page you add
            and does not follow the links on it. To include another page, add
            it as a separate URL.
          </strong>
        </div>
      </KbInfo>
      <div>
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flex: 1,
              background: "var(--bg-input)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "0 12px",
            }}
          >
            <i
              className="ti ti-world"
              style={{ fontSize: 14, color: "var(--text-dim)" }}
              aria-hidden
            />
            <input
              type="text"
              inputMode="url"
              value={newLink}
              onChange={(event) => {
                setNewLink(event.target.value);
                markDirty("links");
              }}
              placeholder="yourwebsite.com/help (https:// optional)"
              style={{
                flex: 1,
                background: "none",
                border: "none",
                outline: "none",
                color: "var(--text-primary)",
                fontSize: 13,
                padding: "9px 0",
              }}
            />
          </div>
          <UploadsDisabledTooltip reason={uploadsDisabledReason}>
            <button
              type="button"
              className="kb-save-train-btn"
              style={{ fontSize: 12.5, padding: "9px 14px" }}
              disabled={busyTag === "REFLINK" || uploadsDisabledReason !== null}
              onClick={() =>
                runTagged(
                  "REFLINK",
                  () => addKnowledgeLinkAction(teamId, newLink),
                  () => setNewLink(""),
                )
              }
            >
              {busyTag === "REFLINK" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />{" "}
                  Training…
                </>
              ) : (
                <>
                  <i
                    className="ti ti-device-floppy"
                    style={{ fontSize: 12 }}
                    aria-hidden
                  />{" "}
                  Save &amp; Train
                </>
              )}
            </button>
          </UploadsDisabledTooltip>
        </div>

        {/* Manual refresh — re-check Cloud Run indexing status. Right-aligned
            above the list; wraps naturally on small screens. */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: 12,
          }}
        >
          <KbRefreshButton onRefresh={onRefresh} isRefreshing={isRefreshing} />
        </div>

        <div
          style={{
            background: "var(--bg-elevated)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            overflow: "hidden",
            marginTop: 12,
          }}
        >
          {isLoadingRows ? (
            <KbListSkeleton rows={3} />
          ) : links.length === 0 ? (
            <div style={{ padding: 22, textAlign: "center" }}>
              <i
                className="ti ti-link"
                style={{
                  fontSize: 26,
                  color: "var(--text-dim)",
                  marginBottom: 7,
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
                No URLs indexed yet
              </div>
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                Add URLs above to start indexing your website content.
              </div>
            </div>
          ) : (
            links.map((link) => (
              <div
                key={link.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "12px 16px",
                  borderBottom: "1px solid var(--border-soft)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: 13,
                      color: "var(--text-primary)",
                    }}
                  >
                    {link.ctaUrl ?? link.content}
                  </div>
                  {formatCreatedAt(link.createdAt) ? (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}
                    >
                      Added {formatCreatedAt(link.createdAt)}
                      {/* The daily re-crawl keeps this moving, so it answers
                          "is what the AI knows about this page current?".
                          Absent until the first successful index. */}
                      {formatCreatedAt(link.lastIndexedAt)
                        ? ` · Last indexed ${formatCreatedAt(link.lastIndexedAt)}`
                        : null}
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
                    row={link}
                    isFailedOpen={openFailedRowId === link.id}
                    onToggleFailed={toggleFailedRow}
                  />
                  {/* Manual re-crawl. The nightly job already refreshes every
                      link, so this is for "I just changed that page and want
                      the AI to know now". Disabled while the row is mid-index
                      (including a re-index someone else started). */}
                  {(() => {
                    const isIndexing =
                      link.jobStatus === "PENDING" ||
                      link.jobStatus === "PROCESSING";
                    const isBusy = reindexingId === link.id;
                    const blocked = isIndexing || reindexingId !== null;
                    return (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          padding: "6px 10px",
                          cursor: blocked ? "not-allowed" : "pointer",
                          opacity: blocked ? 0.45 : 1,
                        }}
                        aria-label="Re-index URL"
                        disabled={blocked}
                        title={
                          isIndexing
                            ? "Already indexing…"
                            : "Re-index this URL to pick up page changes"
                        }
                        onClick={() => void reindexLink(link.id)}
                      >
                        <RefreshCw
                          className={
                            isBusy ? "size-4 animate-spin" : "size-4"
                          }
                        />
                      </button>
                    );
                  })()}
                  {/* Opening the extracted content is an explicit action on
                      this button — the row itself is not clickable, so the
                      trash sitting beside it can't be hit by accident. */}
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{
                      padding: "6px 10px",
                      cursor: isRowOpenable(link) ? "pointer" : "not-allowed",
                      opacity: isRowOpenable(link) ? 1 : 0.45,
                    }}
                    aria-label="View extracted content"
                    disabled={!isRowOpenable(link)}
                    title={
                      isRowOpenable(link)
                        ? "View extracted content"
                        : rowNotOpenableHint(link)
                    }
                    onClick={() => setOpenLinkRow(link)}
                  >
                    <Eye className="size-4" />
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: "6px 10px" }}
                    aria-label="Remove URL"
                    onClick={() =>
                      setConfirmDeleteLink({
                        id: link.id,
                        name: link.ctaUrl ?? link.content ?? "this link",
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
