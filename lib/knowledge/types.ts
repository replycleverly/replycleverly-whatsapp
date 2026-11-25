/**
 * ReplyCleverly — Knowledge Base data contracts (per-team).
 *
 * These describe the rows surfaced to the AI Agent wizard Knowledge Base
 * tabs. All rows live in `knowledge_document_chunks` (knowledgeDocuments)
 * except FILE/IMAGE uploads which ALSO have a source row in
 * `uploaded_knowledge_files` (uploadedKnowledgeFiles).
 *
 * Embeddings are NEVER computed here — the runtime worker reads PENDING rows,
 * extracts content, and writes the embedding vector later.
 */

export type KnowledgeDocTag =
  | "FILE"
  | "REFLINK"
  | "CTA_LINK"
  | "TEXT"
  | "FAQ"
  // FAQ document upload — Q&A pairs extracted server-side (vs FAQ = manual pair).
  | "FAQ_FILE"
  | "IMAGE"
  | "PROMO"
  | "UPSELL";

export type KnowledgeJobStatus =
  | "PENDING"
  | "PROCESSING"
  | "SUCCESS"
  | "FAILED";

export type KnowledgeApprovalStatus =
  | "PROCESSING"
  | "WAITING"
  | "APPROVED"
  | "REJECTED"
  | "ERROR"
  /** RETIRED — never written, never branched on. Platform takedown is
   *  `KnowledgeRow.isAdminApproved`; approval_status is the ingestion lifecycle
   *  only. Kept in the union solely because the DB enum still carries the label
   *  (Postgres cannot drop an enum value). */
  | "SUSPENDED_BY_ADMIN";

export type KnowledgeUploadedContent = {
  title: string;
  desc?: string | null;
  /**
   * Failure reason written by the indexer when a row's job fails (mirrors
   * `errorDetails.message`). Surfaced read-only in the KB UI's Failed popover.
   */
  error?: string | null;
};

export type KnowledgeFileMeta = {
  name?: string;
  size?: number;
  mime?: string;
};

/** The two offer kinds the owner can pick via the card's pill selector. */
export type KnowledgeOfferType = "upsell" | "offer";

export type KnowledgeOffer = {
  price?: string | null;
  /** ISO-ish currency code stored alongside price (image items reuse this). */
  currency?: string | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  terms?: string | null;
  /** Card heading (display headline shown above the description). */
  heading?: string | null;
  /** Card sub-heading (short supporting line). */
  subheading?: string | null;
  /** "upsell" (default) or "offer" — persisted from the card's pill selector. */
  type?: KnowledgeOfferType | null;
};

/**
 * A PDF uploaded to R2 and attached to an offer / upsell / CTA button. The
 * button's target becomes the PDF's public URL; the row keeps the object key in
 * `file_path` so deleting or replacing the row also removes the object.
 */
export type KnowledgePdfAttachment = {
  objectKey: string;
  name: string;
};

export type KnowledgeCtaDisplayData = {
  label?: string;
  contextHint?: string;
};

/** A single Knowledge Base row as surfaced to the wizard. */
export type KnowledgeRow = {
  id: string;
  docTag: KnowledgeDocTag;
  jobStatus: KnowledgeJobStatus;
  approvalStatus: KnowledgeApprovalStatus;
  uploadedContent: KnowledgeUploadedContent | null;
  content: string | null;
  filePath: string | null;
  fileMeta: KnowledgeFileMeta | null;
  /** Browser-usable image URL (host prepended, cache-busted). Null when none. */
  imageUrl: string | null;
  /**
   * The RAW stored image reference (our host-independent R2 object key, or an
   * absolute external URL) — i.e. `imageUrl` before resolution. Persist this
   * back unchanged and pass it as the replace key so the object path stays
   * stable across an image replace.
   */
  imageKey: string | null;
  ctaUrl: string | null;
  displayData: KnowledgeCtaDisplayData | null;
  offer: KnowledgeOffer | null;
  /** Offer/upsell active window (PROMO rows). Top-level columns, "YYYY-MM-DD". */
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  /**
   * Platform-side switch (`is_admin_approved`): false = ReplyCleverly support
   * has taken this item off the air. Read-only for the tenant — written by the
   * admin app, never by this dashboard. Retrieval already excludes such a row,
   * so the UI only surfaces WHY it is not answering. Reason copy lives in
   * lib/knowledge/admin-approval.ts.
   */
  isAdminApproved: boolean;
  createdAt: string;
  /**
   * When indexing last completed successfully — advances on every re-crawl,
   * unlike the first-completion `job_completed_at`. NULL until a row has ever
   * finished indexing. Surfaced as "Last indexed" on crawled URLs.
   */
  lastIndexedAt: string | null;
  /** NULL on SOURCE rows; the source row id on pipeline-generated chunk rows. */
  fileRefId: string | null;
  /** 0-based position within the source document (chunk rows only). */
  chunkIndex: number | null;
  /** Content type assigned by extraction; defaults to "faq" ("general" is legacy). */
  extractedContentType: string | null;
  /**
   * What the AI read out of an IMAGE (`summary_ai_metadata.vision.description`),
   * or the owner's correction of it — the half of the row's searchable text
   * that is not the typed title/description. NULL on every other doc tag and
   * on an image whose read has not landed (or found nothing legible).
   * Editable from the image side panel; see lib/knowledge/image-content.ts.
   */
  extractedText: string | null;
};

export type KnowledgeListResult =
  | { rows: KnowledgeRow[] }
  | { error: string; denied?: boolean };

/** One page of knowledge rows (server-side pagination + search). */
export type KnowledgePageResult =
  | { items: KnowledgeRow[]; totalCount: number; page: number; pageSize: number }
  | { error: string; denied?: boolean };

/** Query params for a paginated + searchable knowledge list. */
export type KnowledgePageParams = {
  page?: number;
  pageSize?: number;
  search?: string;
};

/**
 * Params for a paginated + searchable offers/upsells list. `type` selects the
 * docTag (offer → PROMO, upsell → UPSELL); the optional date range filters by
 * schedule-window overlap ("YYYY-MM-DD").
 */
export type KnowledgeOffersPageParams = KnowledgePageParams & {
  type: KnowledgeOfferType;
  dateFrom?: string | null;
  dateTo?: string | null;
};

/** Fields that can be attached to (enrich) a single extracted chunk. */
export type KnowledgeChunkEnrichment = {
  imageUrl?: string | null;
  ctaUrl?: string | null;
  offer?: KnowledgeOffer | null;
};

export type KnowledgeMutationResult =
  | { success: string; rows?: KnowledgeRow[] }
  | { error: string; denied?: boolean };

/**
 * Whether a business may add knowledge material right now, and — when it may
 * not — the customer-facing reason. Lives here (not in upload-gate.ts, which is
 * server-only) so the KB panel can type the value it renders on the disabled
 * controls. The rule itself is lib/knowledge/upload-gate.ts.
 */
export type KnowledgeUploadGate =
  | { allowed: true }
  | { allowed: false; reason: string };
