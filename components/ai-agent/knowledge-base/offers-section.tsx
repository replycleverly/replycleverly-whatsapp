"use client";

/**
 * Knowledge Base — Upsell / Offers tab: two server-paginated sub-tab lists
 * (Offers = PROMO, Upsells = UPSELL) with search + schedule-window filters.
 * A card click opens the OfferEditPanel, which calls the offer actions
 * directly; `onSaved` reloads the current page. Fully self-contained.
 */

import { Loader2 } from "lucide-react";
import NextImage from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { listKnowledgeOffersPageAction } from "@/lib/knowledge/actions";
import type { KnowledgeOfferType, KnowledgeRow } from "@/lib/knowledge/types";

import {
  formatCreatedAt,
  isRowOpenable,
  rowNotOpenableHint,
  settleAction,
} from "./kb-utils";
import { OfferEditPanel } from "../offer-edit-panel";
import { KbInfo, UploadsDisabledTooltip } from "./kb-widgets";

const OFFERS_PAGE_SIZE = 12;

export function OffersSection({
  teamId,
  uploadsDisabledReason,
}: {
  teamId: string;
  /** Why adding new knowledge is refused right now, or null when it isn't.
   *  Disables "Add Offer/Upsell" (the panel is add + edit, so an existing one
   *  can still be opened and corrected); the banner above the tabs explains. */
  uploadsDisabledReason: string | null;
}) {
  const [offersTab, setOffersTab] = useState<KnowledgeOfferType>("offer");
  const [offerItems, setOfferItems] = useState<KnowledgeRow[]>([]);
  const [offerTotal, setOfferTotal] = useState(0);
  const [offerPage, setOfferPage] = useState(1);
  const [offerSearchInput, setOfferSearchInput] = useState("");
  const [offerSearch, setOfferSearch] = useState("");
  const [offerDateFrom, setOfferDateFrom] = useState("");
  const [offerDateTo, setOfferDateTo] = useState("");
  const [offersLoading, setOffersLoading] = useState(false);
  // The panel: open + the row being edited (null row = creating a new one).
  const [offerPanelOpen, setOfferPanelOpen] = useState(false);
  const [offerPanelRow, setOfferPanelRow] = useState<KnowledgeRow | null>(null);
  // Monotonic request id so a slow earlier fetch (e.g. the initial one) can't
  // clobber a newer sub-tab's result when they resolve out of order.
  const offersReqId = useRef(0);

  const loadOffersPage = useCallback(async () => {
    const reqId = ++offersReqId.current;
    setOffersLoading(true);
    const result = await settleAction(
      () =>
        listKnowledgeOffersPageAction(teamId, {
          type: offersTab,
          page: offerPage,
          pageSize: OFFERS_PAGE_SIZE,
          search: offerSearch,
          dateFrom: offerDateFrom || null,
          dateTo: offerDateTo || null,
        }),
      "Couldn't load your offers. Please try again.",
    );
    // Ignore a stale response superseded by a newer load.
    if (reqId !== offersReqId.current) return;
    setOffersLoading(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setOfferItems(result.items);
    setOfferTotal(result.totalCount);
  }, [teamId, offersTab, offerPage, offerSearch, offerDateFrom, offerDateTo]);

  // Debounce the Offers search box.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setOfferSearch(offerSearchInput.trim());
      setOfferPage(1);
    }, 350);
    return () => window.clearTimeout(id);
  }, [offerSearchInput]);

  useEffect(() => {
    void loadOffersPage();
  }, [loadOffersPage]);

  const offersPageCount = Math.max(1, Math.ceil(offerTotal / OFFERS_PAGE_SIZE));

  return (
    <div>
      <KbInfo>
        Add upsell opportunities or special offers. The AI only surfaces active
        ones to customers within their schedule window. Click any card to manage
        it.
      </KbInfo>

      {/* Sub-tabs: Offers / Upsells */}
      <div
        style={{
          display: "flex",
          gap: 6,
          marginBottom: 14,
          borderBottom: "1px solid var(--border-soft)",
        }}
      >
        {(
          [
            { value: "offer", label: "Offers" },
            { value: "upsell", label: "Upsells" },
          ] as { value: KnowledgeOfferType; label: string }[]
        ).map((sub) => (
          <button
            key={sub.value}
            type="button"
            onClick={() => {
              if (sub.value === offersTab) return;
              setOffersTab(sub.value);
              setOfferPage(1);
              // Drop the previous sub-tab's cards so they don't linger while
              // the new type loads (avoids showing an offer under Upsells).
              setOfferItems([]);
            }}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "8px 12px",
              fontSize: 13,
              fontWeight: 600,
              color:
                offersTab === sub.value
                  ? "var(--text-primary)"
                  : "var(--text-muted)",
              borderBottom:
                offersTab === sub.value
                  ? "2px solid var(--accent)"
                  : "2px solid transparent",
              marginBottom: -1,
            }}
          >
            {sub.label}
          </button>
        ))}
      </div>

      {/* Toolbar: Add + search + date-range filter */}
      <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
        <UploadsDisabledTooltip reason={uploadsDisabledReason}>
          <button
            type="button"
            className="btn-secondary w-full justify-center sm:w-auto"
            style={{ padding: "9px 16px" }}
            disabled={uploadsDisabledReason !== null}
            onClick={() => {
              setOfferPanelRow(null);
              setOfferPanelOpen(true);
            }}
          >
            <i className="ti ti-plus" style={{ fontSize: 14 }} aria-hidden />{" "}
            Add {offersTab === "upsell" ? "Upsell" : "Offer"}
          </button>
        </UploadsDisabledTooltip>
        <div className="relative w-full min-w-0 sm:min-w-[180px] sm:flex-1">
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
            value={offerSearchInput}
            onChange={(e) => setOfferSearchInput(e.target.value)}
            placeholder="Search by name…"
            className="form-input"
            style={{ width: "100%", paddingLeft: 34 }}
          />
        </div>
        <div className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto sm:items-center">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:block">
            <span className="sm:sr-only">Active from</span>
            <input
              type="date"
              aria-label="Active from"
              value={offerDateFrom}
              onChange={(e) => {
                setOfferDateFrom(e.target.value);
                setOfferPage(1);
              }}
              className="form-input"
              style={{ padding: "8px 10px" }}
            />
          </label>
          <span className="hidden text-[13px] text-muted-foreground sm:inline">
            –
          </span>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:block">
            <span className="sm:sr-only">Active to</span>
            <input
              type="date"
              aria-label="Active to"
              value={offerDateTo}
              onChange={(e) => {
                setOfferDateTo(e.target.value);
                setOfferPage(1);
              }}
              className="form-input"
              style={{ padding: "8px 10px" }}
            />
          </label>
          {offerDateFrom || offerDateTo ? (
            <button
              type="button"
              className="btn-secondary col-span-2 justify-center sm:col-span-1"
              style={{ padding: "6px 10px", fontSize: 12 }}
              onClick={() => {
                setOfferDateFrom("");
                setOfferDateTo("");
                setOfferPage(1);
              }}
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {/* List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {offersLoading && offerItems.length === 0 ? (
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
        ) : offerItems.length === 0 ? (
          <p
            style={{
              textAlign: "center",
              fontSize: 13,
              color: "var(--text-muted)",
            }}
          >
            {offerSearch || offerDateFrom || offerDateTo
              ? `No ${offersTab === "upsell" ? "upsells" : "offers"} match your filters.`
              : `No ${offersTab === "upsell" ? "upsells" : "offers"} yet. Click “Add ${offersTab === "upsell" ? "Upsell" : "Offer"}” to create one.`}
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
              gap: 12,
            }}
          >
            {offerItems.map((item) => (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                aria-disabled={!isRowOpenable(item)}
                onClick={() => {
                  if (!isRowOpenable(item)) return;
                  setOfferPanelRow(item);
                  setOfferPanelOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (!isRowOpenable(item)) return;
                    setOfferPanelRow(item);
                    setOfferPanelOpen(true);
                  }
                }}
                title={
                  isRowOpenable(item)
                    ? "Click to manage"
                    : rowNotOpenableHint(item)
                }
                style={{
                  position: "relative",
                  overflow: "hidden",
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "var(--bg-elevated)",
                  cursor: isRowOpenable(item) ? "pointer" : "default",
                  opacity: item.isActive ? 1 : 0.6,
                }}
              >
                {item.imageUrl ? (
                  <div
                    style={{
                      position: "relative",
                      width: "100%",
                      aspectRatio: "16 / 9",
                    }}
                  >
                    <NextImage
                      src={item.imageUrl}
                      alt={item.uploadedContent?.title ?? "Offer"}
                      fill
                      unoptimized
                      style={{ objectFit: "cover" }}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      aspectRatio: "16 / 9",
                      width: "100%",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text-dim)",
                    }}
                  >
                    <i
                      className="ti ti-tag"
                      style={{ fontSize: 26 }}
                      aria-hidden
                    />
                  </div>
                )}
                <div style={{ padding: "8px 10px" }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text-primary)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {item.uploadedContent?.title ?? "Untitled"}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      marginTop: 2,
                      color: item.isActive ? "#22a66e" : "var(--text-muted)",
                    }}
                  >
                    {item.isActive ? "● Active" : "○ Inactive"}
                    {item.startDate || item.endDate ? (
                      <span style={{ color: "var(--text-muted)" }}>
                        {" · "}
                        {item.startDate ?? "…"} → {item.endDate ?? "…"}
                      </span>
                    ) : null}
                  </div>
                  {formatCreatedAt(item.createdAt) ? (
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}
                    >
                      Added {formatCreatedAt(item.createdAt)}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pager */}
        {offersPageCount > 1 ? (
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
              disabled={offerPage <= 1}
              onClick={() => setOfferPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>
              Page {offerPage} of {offersPageCount} · {offerTotal}{" "}
              {offersTab === "upsell" ? "upsell" : "offer"}
              {offerTotal === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "6px 12px" }}
              disabled={offerPage >= offersPageCount}
              onClick={() =>
                setOfferPage((p) => Math.min(offersPageCount, p + 1))
              }
            >
              Next
            </button>
          </div>
        ) : null}
      </div>

      <OfferEditPanel
        teamId={teamId}
        open={offerPanelOpen}
        row={offerPanelRow}
        defaultType={offersTab}
        onClose={() => {
          setOfferPanelOpen(false);
          setOfferPanelRow(null);
        }}
        onSaved={loadOffersPage}
      />
    </div>
  );
}
