/**
 * How much the keyword leg of hybrid retrieval may say, judged from the query.
 *
 * keyword_search_knowledge_chunks (supabase/migrations/20260929000000_…) drops
 * filler words and ORs whatever is left. When ONE word is left, every row that
 * contains it ties on rank, so the keyword leg's "top hits" are an arbitrary
 * three rows that happen to mention the word — and Reciprocal Rank Fusion gives
 * a keyword rank 1 the same weight as a vector rank 1. QA, 2026-09-29: "Can you
 * tell me more about your business?" reduced to `business`, the keyword leg
 * handed rank 1–3 to pricing add-ons and WhatsApp Business, and the company
 * description never reached the model.
 *
 * So the keyword leg's contribution is scaled by how many meaningful words the
 * query holds: two or more, full weight (an exact product code or a named
 * feature is what this leg exists for); one, half weight — enough to lift a row
 * the vector leg ALSO found, not enough for a keyword-only row to outrank the
 * whole vector list; none, nothing (the SQL matches nothing either).
 *
 * The stop list below is a copy of the migration's — copied on purpose, like
 * the group-routing matcher, and regenerated from the migration file rather
 * than typed. It only decides the WEIGHT; matching stays in SQL, so drift costs
 * a slightly wrong weight, never a wrong hit. Dependency-free and unit-tested
 * (`node --experimental-strip-types utils/keyword-terms.test.ts`).
 */

/** Minimum word length the SQL keeps (`char_length(w) >= 3`). */
const MIN_TERM_LENGTH = 3;

/** Weight of the keyword leg when the query holds a single meaningful word. */
export const SINGLE_TERM_KEYWORD_WEIGHT = 0.5;

const STOP_WORDS = new Set<string>([
	'the', 'and', 'for', 'you', 'your', 'yours', 'are', 'was', 'were', 'can', 'could', 'would',
	'should', 'will', 'shall', 'may', 'might', 'must', 'has', 'have', 'had', 'does', 'did', 'not',
	'but', 'with', 'about', 'tell', 'more', 'some', 'any', 'all', 'this', 'that', 'these', 'those',
	'there', 'here', 'what', 'when', 'where', 'which', 'who', 'whom', 'how', 'why', 'from', 'into',
	'out', 'off', 'over', 'than', 'then', 'also', 'just', 'please', 'thanks', 'thank', 'yes', 'its',
	'our', 'ours', 'their', 'they', 'them', 'him', 'her', 'his', 'she', 'let', 'get', 'got', 'want',
	'need', 'know', 'like', 'give', 'show', 'see', 'ask', 'hey', 'hello',
	'على', 'إلى', 'الى', 'هذا', 'هذه', 'ذلك', 'تلك', 'هؤلاء', 'كيف', 'ماذا', 'لماذا', 'متى', 'أين',
	'اين', 'ممكن', 'يمكن', 'يمكنني', 'انا', 'أنا', 'انت', 'أنت', 'أنتم', 'نحن', 'لدي', 'لدى', 'عندي',
	'عندكم', 'لديكم', 'عندك', 'بخصوص', 'حول', 'كذلك', 'أيضا', 'ايضا', 'اريد', 'أريد', 'اود', 'أود',
	'ابغى', 'أبغى', 'ابي', 'أبي', 'عايز', 'اعطني', 'أعطني', 'اخبرني', 'أخبرني', 'قل', 'لكن', 'ثم',
	'كان', 'يكون', 'مرحبا', 'السلام', 'عليكم', 'شكرا', 'لطفا', 'من', 'فضلك', 'اي', 'أي', 'ايش', 'وش',
	'شو',
]);

/**
 * The words the keyword search will actually look for — the same split, length
 * rule and stop list as the SQL, minus its Arabic prefix variants (which add
 * forms of the same word, not new words).
 */
export function meaningfulKeywordTerms(query: string): string[] {
	const seen = new Set<string>();
	for (const raw of query.toLowerCase().split(/[\s\p{P}]+/u)) {
		if (raw.length < MIN_TERM_LENGTH || STOP_WORDS.has(raw)) continue;
		seen.add(raw);
	}
	return [...seen];
}

/** RRF weight for the keyword leg: 1 for two or more terms, halved for one, 0 for none. */
export function keywordLegWeight(query: string): number {
	const terms = meaningfulKeywordTerms(query).length;
	if (terms === 0) return 0;
	return terms === 1 ? SINGLE_TERM_KEYWORD_WEIGHT : 1;
}
