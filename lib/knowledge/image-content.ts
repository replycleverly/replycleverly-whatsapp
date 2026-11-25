/**
 * Composing the searchable text of a knowledge IMAGE row — the pure half of
 * image extraction.
 *
 * Kept free of `server-only` and of every DB/network import so it can be unit
 * tested (image-content.test.ts) and reused from both sides of the flow: the
 * upload path composes with a fresh extraction, the metadata-edit path
 * recomposes from the extraction already stored on the row. The side-effecting
 * half — vision call, row update, credit ledger — lives in image-extraction.ts.
 */

/**
 * Cap the stored description so one image cannot dominate a retrieval prompt.
 *
 * Sized off real output: a dense product infographic (four cards, twenty
 * feature bullets) transcribes to ~1350 characters, and cutting that short
 * loses whole features — the last card's bullets are exactly the words a
 * customer would search for. The cap is a guard against a runaway response,
 * not a budget, so it sits well clear of a legitimate one.
 */
export const MAX_DESCRIPTION_CHARS = 2400;

/** Shape stored on `knowledge_document_chunks.summary_ai_metadata`. */
export type ImageExtractionMetadata = {
  vision: {
    model: string;
    provider: string;
    extracted_at: string;
    description: string;
    input_tokens: number;
    output_tokens: number;
    /** Set when the owner corrected the text by hand (see withEditedExtraction). */
    edited_at?: string;
    edited_by?: string | null;
  };
};

/**
 * Trim to the cap without slicing a word or sentence in half.
 *
 * A hard `slice` can end mid-word, and a half-word is noise in both the vector
 * and the tsvector. Prefer the last sentence end, then the last space. The
 * 60% floor stops a text with one very early full stop from being cut to
 * almost nothing.
 */
export function truncateAtBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const window = text.slice(0, max);
  const sentenceEnd = window.lastIndexOf(". ");
  if (sentenceEnd > max * 0.6) return window.slice(0, sentenceEnd + 1);
  const wordEnd = window.lastIndexOf(" ");
  return (wordEnd > 0 ? window.slice(0, wordEnd) : window).trimEnd();
}

/**
 * Compose the searchable `content` for an IMAGE row.
 *
 * The owner's words lead deliberately: when they wrote a good title and
 * description, that is the best summary of why the image is in the KB, and it
 * should dominate the vector. The extraction follows as supporting detail.
 *
 * Falls back to the title alone, which is exactly what the row held before
 * extraction existed — so a failed or empty extraction is a no-op, never a
 * row left worse off.
 */
export function composeImageContent(input: {
  title: string;
  description?: string | null;
  extracted?: string | null;
  /** Price/link labels the metadata form already folds into content. */
  trailer?: string | null;
}): string {
  const title = (input.title ?? "").trim();
  const description = (input.description ?? "").trim();
  const extracted = (input.extracted ?? "").trim();
  const trailer = (input.trailer ?? "").trim();

  const owner = [title, description].filter(Boolean).join(" — ");
  return [owner, trailer, extracted].filter(Boolean).join("\n").trim() || title;
}

/**
 * Read a previously stored extraction back off a row.
 *
 * Deliberately tolerant: the column is untyped jsonb that predates this
 * feature, so anything that is not a well-formed extraction reads as "none"
 * and the caller falls back to running vision again.
 */
export function readStoredExtraction(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const vision = (metadata as ImageExtractionMetadata).vision;
  if (!vision || typeof vision !== "object") return null;
  const description = vision.description;
  return typeof description === "string" && description.trim()
    ? description.trim()
    : null;
}

/* ── Owner-edited extraction ─────────────────────────────────────────────── */

/**
 * Shown on the disabled editor AND returned by the server rejection when the
 * owner tries to edit an extraction that is still being produced.
 *
 * The picture is read out of band, and a save while that is in flight would be
 * overwritten by the run that lands a moment later — so the edit is refused in
 * both places with the same words. Customer language only.
 */
export const EXTRACTION_IN_PROGRESS_MESSAGE =
  "We're still reading this image. Refresh in a moment to see and edit what we found.";

/** Reason for a rejected (over-long) extraction edit — tooltip and server. */
export const EXTRACTION_TOO_LONG_MESSAGE = `Keep the image text under ${MAX_DESCRIPTION_CHARS.toLocaleString("en-US")} characters.`;

/**
 * Fold an owner-written description back into `summary_ai_metadata`.
 *
 * The tenant's text replaces `vision.description` rather than sitting beside
 * it, because that key IS what every recomposition reads (readStoredExtraction
 * → composeImageContent): a correction stored anywhere else would be shown in
 * the panel and then dropped the next time a title edit rebuilt `content`.
 *
 * Everything else is preserved — the model/provider/token fields of the run
 * this text came from stay for the audit, unrelated keys pass through — and
 * `edited_at`/`edited_by` record that a human, not the model, wrote what is
 * there now. When no extraction ever ran (a failed or skipped read) the block
 * is created from scratch and attributed to the owner.
 */
export function withEditedExtraction(
  metadata: unknown,
  description: string,
  editedBy: string | null,
): Record<string, unknown> {
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  const vision: Record<string, unknown> =
    base.vision && typeof base.vision === "object" && !Array.isArray(base.vision)
      ? { ...(base.vision as Record<string, unknown>) }
      : {
          model: "manual",
          provider: "manual",
          input_tokens: 0,
          output_tokens: 0,
        };

  const now = new Date().toISOString();
  base.vision = {
    ...vision,
    extracted_at: vision.extracted_at ?? now,
    description,
    edited_at: now,
    edited_by: editedBy,
  };
  return base;
}
