"use client";

import { Loader2 } from "lucide-react";
import type { CSSProperties } from "react";

import type { KnowledgeJobStatus } from "@/lib/knowledge/types";

/** Marketing pricing page — shown from plan-locked upgrade notices. */
export const PRICING_URL = "https://replycleverly.com/#pricing";

const PILL_BASE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontSize: 11.5,
  fontWeight: 600,
  padding: "3px 9px",
  borderRadius: 100,
  whiteSpace: "nowrap",
};

/**
 * Words that read wrong in Title Case. Content-type labels are stored
 * lowercase snake_case (`restaurant_faqs`), so "Faqs" would otherwise leak into
 * the UI.
 */
const CONTENT_TYPE_WORD_OVERRIDES: Record<string, string> = {
  faq: "FAQ",
  faqs: "FAQs",
  cta: "CTA",
  ctas: "CTAs",
  api: "API",
  url: "URL",
  urls: "URLs",
  sms: "SMS",
  id: "ID",
  qa: "Q&A",
};

/**
 * Turn a stored content-type label into display text: `menu_items` → "Menu
 * Items", `restaurant_faqs` → "Restaurant FAQs". Unknown labels are simply
 * title-cased — the vocabulary is team-defined by the extraction engine, so
 * this can never be an exhaustive map.
 */
export function formatContentTypeLabel(value: string): string {
  const cleaned = value.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .split(/\s+/)
    .map(
      (word) =>
        CONTENT_TYPE_WORD_OVERRIDES[word] ??
        word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

/**
 * Compact job-status pill for extracted chunks in the side panel. A lighter
 * sibling of the Files-tab StatusPill (no failure popover — chunks are the
 * output of a successful extraction).
 */
export function ChunkStatusPill({ status }: { status: KnowledgeJobStatus }) {
  if (status === "SUCCESS") {
    return (
      <span
        style={{
          ...PILL_BASE,
          color: "var(--success)",
          background: "rgba(34,197,94,0.12)",
        }}
      >
        <i className="ti ti-circle-check" style={{ fontSize: 13 }} aria-hidden />
        Trained
      </span>
    );
  }
  if (status === "FAILED") {
    return (
      <span
        style={{
          ...PILL_BASE,
          color: "var(--danger)",
          background: "rgba(239,68,68,0.12)",
        }}
      >
        <i className="ti ti-alert-triangle" style={{ fontSize: 13 }} aria-hidden />
        Failed
      </span>
    );
  }
  return (
    <span
      style={{
        ...PILL_BASE,
        color: "var(--text-muted)",
        background: "var(--bg-hover)",
      }}
    >
      <Loader2 className="size-3 animate-spin" aria-hidden /> Indexing
    </span>
  );
}

/**
 * Inline "upgrade to unlock" notice, shown in place of a plan-gated control
 * (attach image / CTA / offer) when the team's plan doesn't include it.
 */
export function PlanLockedNotice({
  title,
  minPlan,
}: {
  title: string;
  minPlan: string;
}) {
  return (
    <div
      style={{
        border: "1px dashed var(--border)",
        borderRadius: 10,
        padding: "12px 14px",
        background: "var(--bg-hover)",
        display: "flex",
        alignItems: "center",
        gap: 10,
      }}
    >
      <i
        className="ti ti-lock"
        style={{ fontSize: 18, color: "var(--text-dim)" }}
        aria-hidden
      />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-primary)",
          }}
        >
          {title}
        </div>
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Available on the {minPlan} plan and above.
        </div>
      </div>
      <a
        href={PRICING_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="btn-secondary"
        style={{ padding: "6px 12px", fontSize: 12.5, whiteSpace: "nowrap" }}
      >
        Upgrade
      </a>
    </div>
  );
}

/**
 * A single pulsing placeholder block in the KB palette. Used to build the
 * loading skeletons below so the shimmer colour matches the KB cards (rather
 * than the app-wide `bg-muted` Skeleton).
 */
export function KbSkeletonBlock({ style }: { style?: CSSProperties }) {
  return (
    <div
      aria-hidden
      className="animate-pulse"
      style={{
        background: "var(--bg-hover)",
        borderRadius: 6,
        ...style,
      }}
    />
  );
}

/**
 * Loading placeholder for the three KB stat cards (Total Documents / FAQs /
 * URLs). Mirrors the `.biz-kb-stats` grid so the layout doesn't jump when the
 * real counts arrive.
 */
export function KbStatsSkeleton() {
  return (
    <div className="biz-kb-stats" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div className="biz-kb-stat" key={i}>
          <KbSkeletonBlock
            style={{
              height: 22,
              width: "100%",
              maxWidth: 42,
              margin: "2px auto 8px",
            }}
          />
          {/* width/maxWidth, not a fixed width: a fixed 92px placeholder sets
              the card's min-content width and widens the whole stats row on
              narrow screens, which the real (wrapping) labels never do. */}
          <KbSkeletonBlock
            style={{ height: 11, width: "100%", maxWidth: 92, margin: "0 auto" }}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * Loading placeholder for the KB tab chips (AI Assist / Text / … / Upsell).
 * Mirrors the `.biz-kb-tabs` grid + `.biz-kb-tab` chip size so the bar doesn't
 * jump when the real chips render.
 */
export function KbChipsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="biz-kb-tabs" aria-hidden aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <KbSkeletonBlock key={i} style={{ height: 42, borderRadius: 11 }} />
      ))}
    </div>
  );
}

/**
 * Loading placeholder for a KB list (Links / FAQs / CTAs): a few shimmer rows.
 * When `card` is set it wraps itself in the standard KB list card (used where
 * the surrounding conditional doesn't already provide one, e.g. FAQs/CTAs);
 * otherwise it renders bare rows to sit inside an existing card (e.g. Links).
 */
export function KbListSkeleton({
  rows = 3,
  card = false,
}: {
  rows?: number;
  card?: boolean;
}) {
  const list = (
    <div aria-hidden aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "13px 16px",
            borderBottom:
              i === rows - 1 ? "none" : "1px solid var(--border-soft)",
          }}
        >
          <KbSkeletonBlock style={{ height: 13, flex: 1, maxWidth: 360 }} />
          <KbSkeletonBlock
            style={{ height: 20, width: 66, borderRadius: 100 }}
          />
        </div>
      ))}
    </div>
  );

  if (!card) return list;
  return (
    <div
      style={{
        background: "var(--bg-elevated)",
        border: "1px solid var(--border)",
        borderRadius: 10,
        overflow: "hidden",
      }}
    >
      {list}
    </div>
  );
}
