/**
 * Rich-media rules: which picture reaches the customer, and where tapping it
 * goes.
 *
 * Both facts were previously decided by the model in free prose, which makes
 * them a coin flip on identical questions — the same "what are your products?"
 * comes back with an image one minute and without it the next, and an image the
 * tenant never linked can arrive pointing at a page they never chose. These are
 * promises to a customer, so they are settled deterministically here rather
 * than asked for in a prompt (the prompt still asks; this is the guarantee).
 *
 * Deliberately free of runtime imports so it stays directly testable
 * (utils/rich-media.test.ts) — every function is pure and REPORTS what it did,
 * leaving the logging to the caller.
 */

import { isClosingRemark, isFollowUpDecline } from './closing-intent.ts';
import { meaningfulKeywordTerms } from './keyword-terms.ts';
import type { KnowledgeChunk } from './knowledge.ts';

/** The linked-image markup `[![alt](IMAGE_URL)](LINK_URL)`. */
const LINKED_IMAGE_PATTERN = /\[!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)\]\(\s*([^)\s]+)\s*\)/g;

/** Any markdown image, linked or plain. */
const ANY_IMAGE_PATTERN = /!\[[^\]]*\]\(\s*[^)\s]+\s*\)/;

/** A link removed from an image, with the chunk that failed to authorise it. */
export type UnwrappedImageLink = {
	imageUrl: string;
	linkUrl: string;
	/** The chunk owning the image, or null when it is not in this context. */
	ownerChunkId: string | null;
	/** That chunk's own cta_url — what the link WOULD have been allowed to be. */
	ownerCtaUrl: string | null;
};

export type ImageLinkEnforcement = {
	text: string;
	unwrapped: UnwrappedImageLink[];
};

/**
 * Strip the link off any image the model made clickable with a URL that is not
 * its OWN chunk's `cta_url`.
 *
 * A link is a promise about where a tap goes, and only the row that owns the
 * picture may make it. The knowledge block is one flat list, so an ImageURL on
 * one line and a CTA URL on another read to the model as two properties of "the
 * knowledge I am answering from" — and it pairs them, sending the customer to a
 * page the tenant never attached to that image. A tenant who left the link
 * field blank meant "this picture is not clickable", not "any URL in the
 * knowledge base will do".
 *
 * An image whose owning chunk is not in the context is unwrapped too: an owner
 * we cannot identify cannot have authorised a destination.
 */
export function enforceImageLinkOwnership(text: string, chunks: KnowledgeChunk[]): ImageLinkEnforcement {
	const unwrapped: UnwrappedImageLink[] = [];
	const out = text.replace(LINKED_IMAGE_PATTERN, (match: string, alt: string, imageUrl: string, linkUrl: string) => {
		const owner = chunks.find((chunk) => chunk.image_url === imageUrl);
		if (owner?.cta_url && owner.cta_url === linkUrl) return match;
		unwrapped.push({ imageUrl, linkUrl, ownerChunkId: owner?.id ?? null, ownerCtaUrl: owner?.cta_url ?? null });
		return `![${alt}](${imageUrl})`;
	});
	return { text: out, unwrapped };
}

export type ShowImageEnforcement = {
	text: string;
	/** The image appended to honour the model's verdict; null if nothing changed. */
	appended: { chunkId: string; linked: boolean } | null;
};

/**
 * Show the picture of a knowledge line the model picked as showing what the
 * answer is about.
 *
 * Whether a picture belongs in a reply is a question about meaning, and neither
 * side of the pipeline can settle it alone. Retrieval scores are useless for it:
 * in a knowledge base about one product every image is "close" to every
 * question (QA: the best image scored above 0.5 for 74 of 80 sampled queries,
 * and "API & Webhooks" was the nearest image to questions about the mobile app,
 * lead capture and Enterprise pricing). A bare yes/no `show_image` varied
 * between identical questions and, before the image reached the context, said
 * no to a picture it could not see. Asking which lines the answer USED was too
 * narrow the other way (QA, 2026-09-29): an image row usually has a plain-text
 * twin, the model answers from the twin, and the picture of the very product
 * being discussed is never "used".
 *
 * So the model is shown the picture lines and asked about the PICTURE itself:
 * which numbered lines carry an image that shows what the answer is about
 * (`image_lines`)? Callers pass exactly those chunks (`chunksPickedByModel`); a
 * line that is merely nearby, or one the model did not pick, never has its
 * picture shown.
 *
 * `suppress` is the caller's reason NOT to attach one at all (see
 * imageSuppressionReason). Plan gating happens upstream — on plans without image
 * responses every `image_url` was already stripped, so there is nothing to find.
 *
 * A reply that already contains an image is left alone (never a second one).
 * The appended image follows the ownership rule above: it links only to its own
 * chunk's `cta_url`, and is plain when there is none.
 */
export function applyShowImage(text: string, chunks: KnowledgeChunk[], suppress: boolean): ShowImageEnforcement {
	if (suppress) return { text, appended: null };
	if (ANY_IMAGE_PATTERN.test(text)) return { text, appended: null };
	// Chunks arrive in rank order, so the first carrying media is the best match.
	const source = chunks.find((chunk) => chunk.image_url);
	if (!source?.image_url) return { text, appended: null };
	const markup = source.cta_url ? `[![](${source.image_url})](${source.cta_url})` : `![](${source.image_url})`;
	return { text: `${text.trimEnd()}\n\n${markup}`, appended: { chunkId: source.id, linked: Boolean(source.cta_url) } };
}

/**
 * The chunks that reach the model, in the order it numbers them ("- 1.", "- 2.",
 * …). A blank chunk is dropped BEFORE numbering, so the number the model reports
 * back only means something against this list — the prompt builder and the
 * caller must both use it.
 */
export function chunksInPromptOrder(chunks: KnowledgeChunk[]): KnowledgeChunk[] {
	return chunks.filter((chunk) => (chunk.content ?? '').trim() !== '');
}

/**
 * The chunks the model picked for their picture. `lines` are the 1-based numbers
 * it reported; unknown, repeated or non-integer entries are ignored, and `null`
 * (the model did not report) means none — so no picture, never a guess.
 */
export function chunksPickedByModel(chunks: KnowledgeChunk[], lines: number[] | null): KnowledgeChunk[] {
	if (!lines || lines.length === 0) return [];
	const ordered = chunksInPromptOrder(chunks);
	const used: KnowledgeChunk[] = [];
	for (const line of lines) {
		const chunk = Number.isInteger(line) ? ordered[line - 1] : undefined;
		if (chunk && !used.includes(chunk)) used.push(chunk);
	}
	return used;
}

/** A word reduced to its singular-ish stem, so "products" and "product" meet. */
function stemWord(word: string): string {
	if (word.length <= 3) return word;
	return word.replace(/ies$/, 'y').replace(/s$/, '');
}

/** True when `a` and `b` differ by at most one insertion, deletion, substitution or adjacent swap. */
function withinOneEdit(a: string, b: string): boolean {
	if (a === b) return true;
	if (Math.abs(a.length - b.length) > 1) return false;
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	if (a.length === b.length) {
		if (a.slice(i + 1) === b.slice(i + 1)) return true; // substitution
		return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swap
	}
	const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
	return longer.slice(i + 1) === shorter.slice(i); // insertion / deletion
}

/** Same word, allowing one typo once the word is long enough for that to be safe. */
function sameWord(a: string, b: string): boolean {
	return a === b || (a.length >= 6 && b.length >= 6 && withinOneEdit(a, b));
}

/** The label the tenant gave a picture: the first non-empty line of its row. */
function imageTitle(chunk: KnowledgeChunk): string {
	return (chunk.content ?? '').split('\n').find((line) => line.trim() !== '')?.trim() ?? '';
}

/**
 * The pictures whose own title the customer just asked about — a rule that does
 * not depend on the model.
 *
 * `image_lines` is the model's judgement, and it is not stable: on the same
 * prompt, with the "Product and Services" picture printed on line 10 every time,
 * it listed that line for "Services?" and "Products and Services?" and left it
 * out for "Products?" (QA, 2026-09-29). A picture titled "Product and Services"
 * is the tenant's answer to a question about products and services, and the
 * customer's own words say so. So a picture in the context is shown when at
 * least half of the meaningful words in its title appear in the customer's
 * message (plural-insensitive, one typo tolerated on longer words). It is added
 * to what the model picked, never instead of it, and every suppression rule
 * (sign-off, non-answer, whole-KB dump, no question) still applies to it.
 *
 * Titles come from the row's first line, so a row with no title, or a title of
 * only filler words, never matches.
 */
export function titleMatchedImageChunks(chunks: KnowledgeChunk[], message: string): KnowledgeChunk[] {
	const asked = meaningfulKeywordTerms(message).map(stemWord);
	if (asked.length === 0) return [];
	return chunksInPromptOrder(chunks).filter((chunk) => {
		if (!chunk.image_url) return false;
		const title = meaningfulKeywordTerms(imageTitle(chunk)).map(stemWord);
		if (title.length === 0) return false;
		const hits = title.filter((word) => asked.some((term) => sameWord(term, word))).length;
		return hits / title.length >= 0.5;
	});
}

export type ImageSuppressionReason = 'no_answer' | 'unranked_fallback' | 'sign_off' | 'no_question';

/**
 * Why a retrieved image must NOT be attached to this reply, or null when it may.
 *
 * Retrieval decides whether a picture is shown, but a chunk being in the context
 * only means it was the closest thing in the knowledge base — not that this turn
 * is a moment for a picture. QA (2026-09-29): "thats it." was answered "Glad I
 * could help!" with the services image glued underneath, because retrieval
 * always returns SOMETHING and the reserved media slot guarantees an image
 * candidate when one is close enough. A farewell, a greeting or a "could not
 * answer" reply carries no picture; nor does the unranked whole-KB dump, where
 * "the first image" is arbitrary.
 */
export function imageSuppressionReason(input: {
	/** The model's own "I could not answer" report. */
	noAnswer: boolean | null;
	/** Retrieval fell back to the unranked whole-KB dump. */
	wholeKb: boolean;
	/** The customer's message this turn. */
	message: string;
	/** False for a turn that carried no question (a greeting, contact details). */
	hasQuestionToAnswer: boolean;
}): ImageSuppressionReason | null {
	if (input.noAnswer === true) return 'no_answer';
	if (input.wholeKb) return 'unranked_fallback';
	if (isClosingRemark(input.message) || isFollowUpDecline(input.message)) return 'sign_off';
	if (!input.hasQuestionToAnswer) return 'no_question';
	return null;
}

/**
 * Keep one chunk carrying media in the context when the ranking dropped it.
 *
 * Every ranking surface scores TEXT only — `match_knowledge_chunks` orders by
 * cosine, the reranker is handed nothing but `content` — so a picture that
 * answers the question competes against its own text twins with no credit for
 * being the one row that can SHOW the answer. In a knowledge base where a dozen
 * chunks say "here are our products" and exactly one carries the image, whether
 * the customer sees it comes down to a scoring coin flip on their phrasing.
 *
 * Which picture fits is the model's call (`image_lines`), not a ranking's: a
 * text score cannot tell the tenant's own infographic from an icon on a row that
 * happens to repeat the brand name (QA, 2026-09-29: "What products does
 * ReplyCleverly offer?" ranked the "API & Webhooks" icon above the "Product and
 * Services" picture, three questions in a row, and the model — shown only the
 * icon — rightly declined it). So instead of betting one seat on the top score,
 * the model is offered up to `maxMedia` pictures in total and picks.
 *
 * Pictures already in `selected` count toward that total. The rest come from
 * `candidates` in the order given and are APPENDED: the lead chunks that shape
 * the wording of the answer are never displaced, so the prompt grows by at most
 * `maxMedia` lines. Returns `selected` unchanged (same reference) when nothing
 * more is to be offered, so callers can detect a no-op by identity.
 */
export const MAX_MEDIA_CANDIDATES = 3;

export function reserveMediaSlot(selected: KnowledgeChunk[], candidates: KnowledgeChunk[], maxMedia = MAX_MEDIA_CANDIDATES): KnowledgeChunk[] {
	const want = maxMedia - selected.filter((chunk) => chunk.image_url).length;
	if (want <= 0) return selected;
	const seen = new Set(selected.map((chunk) => chunk.id));
	const extra: KnowledgeChunk[] = [];
	for (const chunk of candidates) {
		if (!chunk.image_url || seen.has(chunk.id)) continue;
		seen.add(chunk.id);
		extra.push(chunk);
		if (extra.length >= want) break;
	}
	return extra.length > 0 ? [...selected, ...extra] : selected;
}
