/**
 * Knowledge Base — shared constants, types, and pure helpers.
 *
 * Everything here is renderless: entitlement/tab maps, CSV + PDF builders for
 * client-side exports, and small formatters. UI pieces live in kb-widgets.tsx;
 * per-tab panels live in the sibling *-section.tsx files.
 */

import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import type { KnowledgeDocTag, KnowledgeRow } from "@/lib/knowledge/types";
import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";

/** Maps each KB tab to the entitlement capability that unlocks it. */
export const TAB_CAPABILITY: Record<
  KnowledgeBaseTab,
  keyof KnowledgeBaseEntitlements
> = {
  "ai-assist": "aiAssist",
  text: "text",
  files: "files",
  links: "links",
  faqs: "faqs",
  cta: "cta",
  image: "image",
  offers: "upsell",
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Assistant message flagged as a knowledge-base conflict (not saved). */
  conflict?: boolean;
  /** The existing knowledge detail the new info contradicts. */
  conflictsWith?: string;
  /** Assistant message whose taught detail was persisted to the AI's memory. */
  saved?: boolean;
  /** Assistant message whose wording correction was saved as a binding guardrail. */
  savedGuardrail?: boolean;
};

export const ALL_TAGS: KnowledgeDocTag[] = [
  "TEXT",
  "FILE",
  "REFLINK",
  "CTA_LINK",
  "FAQ",
  "FAQ_FILE",
  "IMAGE",
];

export const FAQ_MODE_MANUAL = "manual" as const;
export const FAQ_MODE_UPLOAD = "upload" as const;
export type FaqMode = typeof FAQ_MODE_MANUAL | typeof FAQ_MODE_UPLOAD;

export const CHAT_WELCOME: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "Hi there! 👋 I am your ReplyCleverly AI assistant.\n\nI am here to help you " +
    "think through how your AI agent should communicate with customers. Ask me " +
    "about different scenarios, tone, handling complaints, or anything else.\n\n" +
    "What would you like to explore?",
};

/** Default failure copy when the indexer didn't store a specific reason. */
export const DEFAULT_FAILURE_REASON =
  "Couldn't index this item. It may be unreadable or the site blocks " +
  "automated access.";

/**
 * Why a Server Action THREW rather than returning an `{ error }` result.
 *
 * A thrown action means the call never completed: the platform rejected the
 * request before the action ran, the request never left the browser, or the
 * server errored. None of that reaches the `{ error }` branch the actions use
 * for handled failures, so it has to be classified from the exception.
 */
type ActionFailureKind = "size" | "network" | "unknown";

function classifyActionFailure(error: unknown): ActionFailureKind {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (/body exceeded|body size|413|too large|entity too large/i.test(raw)) {
    return "size";
  }
  if (/fetch|network|failed to fetch|load failed|networkerror/i.test(raw)) {
    return "network";
  }
  return "unknown";
}

/**
 * Message for a failed upload, naming the file it applies to.
 *
 * The size case is called out because it is the one the user can act on, and
 * the raw framework text ("Body exceeded 1 MB limit", plus a link to the
 * Next.js config docs) means nothing to them.
 */
export function uploadFailureMessage(file: File, error: unknown): string {
  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
  switch (classifyActionFailure(error)) {
    case "size":
      return `"${file.name}" is too large to upload (${sizeMb} MB). Try a smaller file.`;
    case "network":
      return `Couldn't upload "${file.name}". Check your connection and try again.`;
    default:
      return `Couldn't upload "${file.name}". Please try again.`;
  }
}

/** Message for any other action that threw; `fallback` names the operation. */
export function actionFailureMessage(error: unknown, fallback: string): string {
  switch (classifyActionFailure(error)) {
    case "size":
      return "That file is too large. Try a smaller one.";
    case "network":
      return "Network problem. Check your connection and try again.";
    default:
      return fallback;
  }
}

/**
 * Run a Server Action, converting a THROWN failure into the same `{ error }`
 * shape the actions already return for handled failures.
 *
 * Without this, a throw propagates out of the calling handler: the `setBusy…`
 * / `setLoading…` reset that follows the `await` never runs, so the tab or
 * button stays disabled for the rest of the session, and (because these
 * handlers are fired as discarded promises) nothing is shown to the user.
 * Funnelling through one helper keeps every existing `if ("error" in result)`
 * and `applyResult(result)` call site working unchanged.
 */
export async function settleAction<T extends object>(
  run: () => Promise<T>,
  fallback: string,
): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (error) {
    // Keep the real cause in the console; the toast gets the readable version.
    console.error("[knowledge-base] action threw:", error);
    return { error: actionFailureMessage(error, fallback) };
  }
}

/** Shown when the extraction service was overloaded and gave up retrying. */
const SERVICE_BUSY_REASON =
  "The document service was busy and couldn't process this item. " +
  "Please try again in a few minutes.";

/** Shown when the item took longer than the extraction service allows. */
const TIMED_OUT_REASON =
  "This item took too long to process. Try a smaller file, or split it " +
  "into separate uploads.";

/**
 * Signatures of a raw API/SDK error rather than copy written for a customer.
 * Mirrors `looks_like_raw_sdk_error` in the indexer
 * (cloud-run/knowledge-doc-handler/modules/error_messages.py).
 */
const RAW_ERROR_MARKERS = [
  "'error':",
  '"error":',
  "'status':",
  '"status":',
  "Traceback (most recent call last)",
];
const LEADING_STATUS_CODE = /^\s*[45]\d{2}\b/;

/**
 * Convert a stored failure reason into something safe to show the customer.
 *
 * The indexer now writes customer copy to `error_details.error` and keeps the
 * raw text in `error_details.detail`, but rows failed before that change still
 * hold a stringified provider response — e.g.
 * `503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is ...'}}`.
 * Dumping that into the Failed popover exposes provider internals and means
 * nothing to the reader, so anything matching the raw-error shape is replaced.
 *
 * Reasons that don't look machine-generated are handler-authored copy
 * (unsupported file type, document too large, ...) and pass through unchanged.
 */
export function humanizeFailureReason(
  reason: string | null | undefined,
): string {
  const text = (reason ?? "").trim();
  if (!text) return DEFAULT_FAILURE_REASON;

  const isRaw =
    LEADING_STATUS_CODE.test(text) ||
    RAW_ERROR_MARKERS.some((marker) => text.includes(marker)) ||
    /\b(UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|INTERNAL|FAILED_PRECONDITION|PERMISSION_DENIED|INVALID_ARGUMENT)\b/.test(
      text,
    );
  if (!isRaw) return text;

  if (/\b(UNAVAILABLE|RESOURCE_EXHAUSTED)\b/.test(text) || /^\s*(429|503)\b/.test(text)) {
    return SERVICE_BUSY_REASON;
  }
  if (/\bDEADLINE_EXCEEDED\b/.test(text) || /^\s*(408|504)\b/.test(text)) {
    return TIMED_OUT_REASON;
  }
  return DEFAULT_FAILURE_REASON;
}

/**
 * Build a CSV string from rows, quoting/escaping every cell so values
 * containing commas, quotes, or newlines stay intact.
 */
export function rowsToCsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
}

/** Trigger a client-side download of `csv` as `fileName` via a Blob URL. */
export function downloadCsv(fileName: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/** Escape a string for inclusion inside a PDF text-show literal `( … )`. */
function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Wrap a single logical line to roughly `maxChars` characters per line so long
 * messages don't overflow the page width. Word-aware, with a hard split for
 * tokens longer than the limit.
 */
function wrapLine(line: string, maxChars: number): string[] {
  if (line.length === 0) return [""];
  const words = line.split(/\s+/);
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        out.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxChars) {
        out.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars) {
      if (current) out.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) out.push(current);
  return out.length > 0 ? out : [""];
}

/**
 * Build a minimal, valid multi-page PDF (Helvetica ~11pt) from a plain-text
 * transcript and return it as a Blob. Dependency-free: assembles the PDF object
 * graph and cross-reference table by hand. Long lines wrap to page width and
 * content paginates onto new pages when a page fills.
 */
export function buildTextPdfBlob(text: string): Blob {
  const fontSize = 11;
  const leading = 15; // line height in pt
  const pageWidth = 595; // A4 in pt
  const pageHeight = 842;
  const marginX = 50;
  const marginTop = 792; // first baseline from bottom
  const marginBottom = 50;
  const maxCharsPerLine = 90; // ~ usable width at 11pt Helvetica
  const linesPerPage = Math.floor((marginTop - marginBottom) / leading);

  // 1) Wrap the transcript into render-ready lines.
  const wrapped: string[] = [];
  for (const rawLine of text.split("\n")) {
    for (const piece of wrapLine(rawLine, maxCharsPerLine)) {
      wrapped.push(piece);
    }
  }
  if (wrapped.length === 0) wrapped.push("");

  // 2) Paginate.
  const pages: string[][] = [];
  for (let i = 0; i < wrapped.length; i += linesPerPage) {
    pages.push(wrapped.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([""]);

  // 3) Build PDF objects. Layout:
  //    1: Catalog, 2: Pages, 3: Font, 4..: per-page Page + Contents pairs.
  const objects: string[] = [];
  const fontObjId = 3;
  const firstPageObjId = 4;
  const pageObjIds: number[] = [];

  for (let p = 0; p < pages.length; p += 1) {
    pageObjIds.push(firstPageObjId + p * 2);
  }

  // Object 1: Catalog
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  // Object 2: Pages
  objects[2] = `<< /Type /Pages /Kids [${pageObjIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pages.length} >>`;
  // Object 3: Font
  objects[fontObjId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  pages.forEach((pageLines, index) => {
    const pageObjId = firstPageObjId + index * 2;
    const contentObjId = pageObjId + 1;

    let stream = "BT\n";
    stream += `/F1 ${fontSize} Tf\n`;
    stream += `${leading} TL\n`;
    stream += `${marginX} ${marginTop} Td\n`;
    pageLines.forEach((line, lineIndex) => {
      if (lineIndex > 0) stream += "T*\n";
      stream += `(${escapePdfText(line)}) Tj\n`;
    });
    stream += "ET";

    objects[pageObjId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      `/Resources << /Font << /F1 ${fontObjId} 0 R >> >> ` +
      `/Contents ${contentObjId} 0 R >>`;
    objects[contentObjId] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  // 4) Serialize with a byte-accurate xref table.
  const totalObjects = objects.length - 1; // index 0 unused
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id <= totalObjects; id += 1) {
    offsets[id] = pdf.length;
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${totalObjects + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let id = 1; id <= totalObjects; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  pdf +=
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: "application/pdf" });
}

/** Trigger a client-side download of `blob` as `fileName` via an object URL. */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export const FAQ_SAMPLE_ROWS: readonly (readonly string[])[] = [
  ["Question", "Answer"],
  ["What are your opening hours?", "We are open Monday to Friday, 9am to 6pm."],
  [
    "How do I cancel my order?",
    "You can cancel within 24 hours by contacting our support team.",
  ],
  [
    "Do you offer refunds?",
    "Yes, we offer full refunds within 30 days of purchase.",
  ],
];

/**
 * Human-readable creation stamp for KB list items, in the viewer's locale and
 * timezone, e.g. "Jul 23, 2026 · 10:09 AM". Returns null for missing/invalid
 * dates so callers can skip rendering entirely.
 */
export function formatCreatedAt(
  iso: string | null | undefined,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const time = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day} · ${time}`;
}

export function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value < 10 && unitIndex > 0 ? 1 : 0)} ${units[unitIndex]}`;
}

/**
 * Split a manual FAQ row back into its question/answer. New rows mirror both
 * structurally in `uploadedContent` (title = question, desc = answer); older rows
 * only have the combined `content = "Q: <q>\nA: <a>"` (see mutations
 * `faqContent`), so fall back to parsing that.
 */
export function parseFaqRow(
  row: Pick<KnowledgeRow, "content" | "uploadedContent">,
): { question: string; answer: string } {
  const content = row.content ?? "";
  const questionMatch = content.match(/^Q:\s?(.*)$/m);
  const answerMatch = content.match(/\nA:\s?([\s\S]*)$/);
  return {
    question:
      row.uploadedContent?.title?.trim() ||
      questionMatch?.[1]?.trim() ||
      content.trim(),
    answer: row.uploadedContent?.desc?.trim() || (answerMatch?.[1]?.trim() ?? ""),
  };
}

/**
 * Whether a knowledge row may open its detail side panel (edit /
 * extracted-chunks). Only successfully processed rows open — PENDING rows have
 * nothing to show yet and FAILED rows have no usable content; their status
 * pill (with the failure-reason popover) is the interaction instead.
 */
export function isRowOpenable(row: Pick<KnowledgeRow, "jobStatus">): boolean {
  return row.jobStatus === "SUCCESS";
}

/** Hover hint for rows whose side panel is gated by {@link isRowOpenable}. */
export function rowNotOpenableHint(
  row: Pick<KnowledgeRow, "jobStatus">,
): string {
  return row.jobStatus === "FAILED"
    ? "Processing failed, no content to open"
    : "Available once processing completes";
}

/** Minimum plan name that unlocks the capability behind a locked tab. */
export function minPlanFor(capability: keyof KnowledgeBaseEntitlements): string {
  if (capability === "aiAssist") return "Starter";
  // cta / image / upsell all unlock on Growth.
  return "Growth";
}

/** Upgrade-notice copy shown when a locked tab is selected. */
export function lockedNoticeFor(tab: KnowledgeBaseTab): {
  title: string;
  body: string;
  minPlan: string;
} {
  const capability = TAB_CAPABILITY[tab];
  const minPlan = minPlanFor(capability);
  if (capability === "aiAssist") {
    return {
      title: "AI Chat Assist is a paid feature",
      body: `AI Chat Assist is available on the ${minPlan} plan and above.`,
      minPlan,
    };
  }
  return {
    title: "This is a Growth feature",
    body: `CTAs / Image / Upsell are available on the ${minPlan} plan and above.`,
    minPlan,
  };
}
