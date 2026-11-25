"use client";

/**
 * Knowledge Base — small shared UI pieces used across the tab sections:
 * the info banner, progress overlays, and the per-item indexing status pill.
 * Renderless helpers live in kb-utils.ts; skeletons in ../kb-shared.tsx.
 */

import { Loader2 } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import {
  ADMIN_DISABLED_LABEL,
  ADMIN_DISABLED_MESSAGE,
} from "@/lib/knowledge/admin-approval";
import type { KnowledgeRow } from "@/lib/knowledge/types";

import { PRICING_URL } from "../kb-shared";
import { humanizeFailureReason, lockedNoticeFor } from "./kb-utils";

/** Mockup info banner shown at the top of each KB tab. */
export function KbInfo({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        background: "var(--accent-softest)",
        border: "1px solid var(--accent-border)",
        borderRadius: 10,
        padding: "13px 16px",
        marginBottom: 16,
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
      }}
    >
      <i
        className="ti ti-info-circle"
        style={{
          fontSize: 16,
          color: "var(--accent)",
          flexShrink: 0,
          marginTop: 1,
        }}
        aria-hidden
      />
      <div
        style={{ fontSize: 13.5, color: "var(--text-body)", lineHeight: 1.6 }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Manual "Refresh" button — re-checks Cloud Run indexing status when a live
 * update was missed. Only used by the cloud-run-backed sections (Files, FAQs,
 * Links). `flexShrink: 0` keeps it intact when it shares a row with a search
 * box that flexes down on small screens.
 */
export function KbRefreshButton({
  onRefresh,
  isRefreshing,
  style,
}: {
  onRefresh: () => void;
  isRefreshing: boolean;
  /** Per-placement overrides (e.g. matching a search input's height). */
  style?: CSSProperties;
}) {
  return (
    <button
      type="button"
      className="btn-secondary"
      onClick={onRefresh}
      disabled={isRefreshing}
      aria-label="Refresh indexing status"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        padding: "6px 12px",
        fontSize: 12.5,
        flexShrink: 0,
        cursor: isRefreshing ? "default" : "pointer",
        opacity: isRefreshing ? 0.6 : 1,
        ...style,
      }}
    >
      {isRefreshing ? (
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <i className="ti ti-refresh" style={{ fontSize: 14 }} aria-hidden />
      )}
      Refresh
    </button>
  );
}

/**
 * Backdrop + centered card shell for the blocking progress modals. The fixed
 * backdrop also prevents interaction with the drop zone and delete buttons
 * while an operation is in flight.
 */
function ProgressModalShell({ children }: { children: ReactNode }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0,0,0,0.45)",
        backdropFilter: "blur(2px)",
      }}
    >
      <div
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: "26px 30px",
          minWidth: 280,
          maxWidth: 360,
          textAlign: "center",
          boxShadow: "0 12px 40px rgba(0,0,0,0.35)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** Spinner progress modal (used for delete — no measurable progress). */
export function ProgressWindow({
  open,
  title,
  message,
}: {
  open: boolean;
  title: string;
  message?: string;
}) {
  if (!open) return null;
  return (
    <ProgressModalShell>
      <Loader2
        className="size-7 animate-spin"
        style={{ color: "var(--accent)", marginBottom: 14 }}
        aria-hidden
      />
      <div
        style={{
          fontSize: 15,
          fontWeight: 600,
          color: "var(--text-primary)",
          marginBottom: message ? 6 : 0,
        }}
      >
        {title}
      </div>
      {message ? (
        <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
          {message}
        </div>
      ) : null}
    </ProgressModalShell>
  );
}

/**
 * Metered progress modal for file uploads. Server actions give no byte-level
 * progress, so the bar is driven by completed-file count plus a smooth
 * intra-file climb (capped just short of the next milestone) so a single-file
 * upload still animates instead of jumping 0→100.
 */
export function UploadProgressWindow({
  open,
  done,
  total,
}: {
  open: boolean;
  done: number;
  total: number;
}) {
  const floor = total > 0 ? (done / total) * 100 : 0;
  const ceiling = total > 0 ? ((done + 1) / total) * 100 - 2 : 98;
  const [pct, setPct] = useState(0);

  useEffect(() => {
    if (!open) {
      setPct(0);
      return;
    }
    const id = window.setInterval(() => {
      setPct((p) => {
        const base = Math.max(p, floor);
        if (base >= ceiling) return ceiling;
        return base + Math.max(0.6, (ceiling - base) * 0.08);
      });
    }, 180);
    return () => window.clearInterval(id);
  }, [open, floor, ceiling]);

  if (!open) return null;
  const display = Math.min(99, Math.round(Math.max(pct, floor)));
  const label =
    total > 1
      ? `Uploading files (${Math.min(done + 1, total)} of ${total})`
      : "Uploading file";

  return (
    <ProgressModalShell>
      <div
        style={{
          fontSize: 15,
          fontWeight: 600,
          color: "var(--text-primary)",
          marginBottom: 12,
        }}
      >
        {label}
      </div>
      <div
        role="progressbar"
        aria-valuenow={display}
        aria-valuemin={0}
        aria-valuemax={100}
        style={{
          height: 8,
          width: 240,
          maxWidth: "100%",
          background: "var(--bg-hover)",
          borderRadius: 999,
          overflow: "hidden",
          margin: "0 auto",
        }}
      >
        <div
          style={{
            width: `${display}%`,
            height: "100%",
            background: "var(--accent)",
            borderRadius: 999,
            transition: "width 0.2s ease",
          }}
        />
      </div>
      <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 8 }}>
        {display}%
      </div>
    </ProgressModalShell>
  );
}

/**
 * Per-item status pill: animated "Indexing…" for PENDING, green "Ready" for
 * SUCCESS, red "Failed" for FAILED. The Failed badge is clickable and toggles a
 * small popover showing WHY it failed (from the row's stored failure reason,
 * `uploadedContent.error` / `errorDetails.error`), run through
 * humanizeFailureReason so a raw provider response is never shown.
 */
export function StatusPill({
  row,
  isFailedOpen,
  onToggleFailed,
}: {
  row: KnowledgeRow;
  isFailedOpen?: boolean;
  onToggleFailed?: (rowId: string) => void;
}) {
  const base = {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    fontSize: 11.5,
    fontWeight: 600,
    padding: "3px 9px",
    borderRadius: 100,
    whiteSpace: "nowrap" as const,
  };

  // The Failed popover is portalled to <body> so it can't be clipped by the
  // list wrapper's `overflow: hidden`. Track the trigger's position (fixed
  // coords, right-aligned + clamped on-screen) and keep it in sync while open.
  const FAIL_POPOVER_WIDTH = 250;
  const failBtnRef = useRef<HTMLButtonElement>(null);
  const failPopRef = useRef<HTMLDivElement>(null);
  const [failPos, setFailPos] = useState<{ top: number; left: number } | null>(
    null,
  );

  useEffect(() => {
    if (!isFailedOpen) {
      setFailPos(null);
      return;
    }
    const update = () => {
      const el = failBtnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(
          r.right - FAIL_POPOVER_WIDTH,
          window.innerWidth - FAIL_POPOVER_WIDTH - 8,
        ),
      );
      setFailPos({ top: r.bottom + 6, left });
    };
    update();
    // `true` → capture scroll on any ancestor so the popover tracks the row.
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [isFailedOpen]);

  // Dismiss on outside click / Escape. The popover is portalled to <body>, so a
  // click outside never bubbles through it — match against both the trigger and
  // the popover node explicitly.
  useEffect(() => {
    if (!isFailedOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (failBtnRef.current?.contains(target)) return;
      if (failPopRef.current?.contains(target)) return;
      onToggleFailed?.(row.id);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleFailed?.(row.id);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isFailedOpen, onToggleFailed, row.id]);

  // Switched off by the platform (is_admin_approved = false, written by the
  // admin app). It outranks the indexing state: whatever the job did, the item
  // is not answering customers, and the tenant should be told why rather than
  // shown a "Trained" pill on something that is off the air.
  if (row.isAdminApproved === false) {
    return (
      <span
        style={{
          ...base,
          color: "var(--text-muted)",
          background: "var(--bg-subtle, rgba(148,163,184,0.16))",
          cursor: "help",
        }}
        title={ADMIN_DISABLED_MESSAGE}
      >
        <i className="ti ti-ban" style={{ fontSize: 13 }} aria-hidden />
        {ADMIN_DISABLED_LABEL}
      </span>
    );
  }

  if (row.jobStatus === "SUCCESS") {
    return (
      <span
        style={{
          ...base,
          color: "var(--success)",
          background: "rgba(34,197,94,0.12)",
        }}
      >
        <i
          className="ti ti-circle-check"
          style={{ fontSize: 13 }}
          aria-hidden
        />
        Trained
      </span>
    );
  }

  if (row.jobStatus === "FAILED") {
    // Never render the stored reason as-is: rows failed before the indexer
    // started writing customer copy hold a raw provider response.
    const reason = humanizeFailureReason(row.uploadedContent?.error);
    return (
      <span style={{ position: "relative", display: "inline-flex" }}>
        <button
          ref={failBtnRef}
          type="button"
          title="Why did this fail?"
          aria-haspopup="dialog"
          aria-expanded={isFailedOpen ?? false}
          onClick={() => onToggleFailed?.(row.id)}
          style={{
            ...base,
            color: "var(--danger)",
            background: "rgba(239,68,68,0.12)",
            border: "none",
            cursor: "pointer",
          }}
        >
          <i
            className="ti ti-alert-triangle"
            style={{ fontSize: 13 }}
            aria-hidden
          />
          Failed
          <i
            className="ti ti-info-circle"
            style={{ fontSize: 12, marginLeft: 1 }}
            aria-hidden
          />
        </button>
        {isFailedOpen &&
          failPos &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={failPopRef}
              role="dialog"
              aria-label="Failure reason"
              style={{
                position: "fixed",
                top: failPos.top,
                left: failPos.left,
                zIndex: 1000,
                width: FAIL_POPOVER_WIDTH,
                background: "var(--bg-elevated)",
                border: "1px solid var(--border)",
                borderRadius: 10,
                boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
                padding: "11px 13px",
                textAlign: "left",
                whiteSpace: "normal",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginBottom: 5,
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "var(--danger)",
                  textTransform: "uppercase",
                  letterSpacing: ".04em",
                }}
              >
                <i
                  className="ti ti-alert-triangle"
                  style={{ fontSize: 13 }}
                  aria-hidden
                />
                Why this failed
                <button
                  type="button"
                  aria-label="Close"
                  title="Close"
                  onClick={() => onToggleFailed?.(row.id)}
                  style={{
                    marginLeft: "auto",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 18,
                    height: 18,
                    padding: 0,
                    border: "none",
                    borderRadius: 4,
                    background: "transparent",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    lineHeight: 1,
                  }}
                >
                  <i className="ti ti-x" style={{ fontSize: 13 }} aria-hidden />
                </button>
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  color: "var(--text-body)",
                  lineHeight: 1.55,
                  fontWeight: 400,
                }}
              >
                {reason}
              </div>
            </div>,
            document.body,
          )}
      </span>
    );
  }

  // PENDING (and any unknown) → indeterminate "Indexing" spinner in the row.
  return <IndexingPill />;
}

/**
 * Per-item "Indexing" spinner, shown INSIDE the item's row while it is being
 * trained.
 *
 * Deliberately indeterminate. Nothing in the pipeline reports partial progress
 * — the extraction service only ever reports the finished row — so any
 * percentage here would be a client-side animation dressed up as a
 * measurement, and it stalled at a fixed ceiling on anything slow. The real
 * completion signal arrives over Supabase Realtime (use-knowledge-realtime.ts)
 * and flips the row straight to Trained/Failed.
 */
export function IndexingPill() {
  return (
    <span
      role="status"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize: 11.5,
        fontWeight: 600,
        color: "var(--text-muted)",
        whiteSpace: "nowrap",
      }}
    >
      <Loader2 className="size-3 animate-spin" aria-hidden /> Indexing
    </span>
  );
}

/** Upgrade notice rendered in the content area for a locked tab. */
export function LockedTabNotice({ tab }: { tab: KnowledgeBaseTab }) {
  const { title, body } = lockedNoticeFor(tab);
  return (
    <div
      style={{
        maxWidth: 700,
        background: "var(--bg-elevated)",
        border: "1px solid var(--border)",
        borderRadius: 14,
        padding: "26px 24px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          width: 46,
          height: 46,
          borderRadius: 12,
          background: "var(--accent-soft)",
          border: "1px solid var(--accent-border)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 12,
        }}
      >
        <i
          className="ti ti-lock"
          style={{ fontSize: 20, color: "var(--accent)" }}
          aria-hidden
        />
      </div>
      <div
        style={{
          fontSize: 15,
          fontWeight: 700,
          color: "var(--text-primary)",
          fontFamily: "'Bricolage Grotesque', sans-serif",
          marginBottom: 6,
        }}
      >
        {title}
      </div>
      <p
        style={{
          fontSize: 13.5,
          color: "var(--text-body)",
          lineHeight: 1.6,
          margin: "0 auto 16px",
          maxWidth: 460,
        }}
      >
        {body}
      </p>
      <a
        href={PRICING_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="btn-accent"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          fontSize: 13.5,
          padding: "9px 18px",
          textDecoration: "none",
        }}
      >
        <i className="ti ti-rocket" style={{ fontSize: 14 }} aria-hidden />{" "}
        Upgrade plan
      </a>
    </div>
  );
}

/**
 * Banner shown across every KB tab while this business may not add knowledge —
 * either its own upload switch is off or the platform-wide one is. `reason` is
 * the SAME string the server actions return when they refuse, so the
 * explanation on screen and the explanation a direct call gets are one string,
 * not two that can drift.
 *
 * Amber, not red: nothing is broken and nothing was lost. Existing knowledge
 * keeps answering customers, and editing and deleting still work — the banner
 * says so, because the first thing a customer assumes when uploads stop is that
 * their AI has gone quiet.
 */
export function UploadsDisabledNotice({ reason }: { reason: string }) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        background: "rgba(255,184,0,0.12)",
        border: "1px solid var(--accent-border)",
        borderLeft: "4px solid var(--accent)",
        borderRadius: 10,
        padding: "12px 14px",
        marginBottom: 16,
      }}
    >
      <i
        className="ti ti-lock"
        style={{
          fontSize: 17,
          color: "var(--accent)",
          flexShrink: 0,
          marginTop: 1,
        }}
        aria-hidden
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 13.5,
            fontWeight: 700,
            color: "var(--text-primary)",
            fontFamily: "'Bricolage Grotesque', sans-serif",
          }}
        >
          Adding new knowledge is paused
        </div>
        <div
          style={{
            fontSize: 13,
            color: "var(--text-body)",
            lineHeight: 1.55,
            marginTop: 2,
          }}
        >
          {reason} You can still edit and remove what you already have.
        </div>
      </div>
    </div>
  );
}

/**
 * Wraps a control that is disabled by the KB-upload gate so it can still say
 * why. Pass `reason = null` when uploads are allowed and the child renders
 * untouched — no tooltip, no extra element in the tree.
 *
 * The TooltipTrigger goes on a WRAPPING span rather than the control: a
 * disabled button emits no pointer events, so a trigger placed on it never
 * fires. The span is focusable for the same reason keyboard users need it —
 * Radix opens on focus, and a hover-only explanation is no explanation.
 */
export function UploadsDisabledTooltip({
  reason,
  children,
}: {
  reason: string | null;
  children: ReactNode;
}) {
  if (!reason) return <>{children}</>;
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            style={{ display: "inline-flex", cursor: "not-allowed" }}
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent style={{ maxWidth: 280 }}>{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
