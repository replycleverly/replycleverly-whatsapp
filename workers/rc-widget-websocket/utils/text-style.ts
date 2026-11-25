/**
 * House style for everything the assistant says to a customer: no em dashes.
 *
 * The prompt tells the model not to use them, but a prompt is a request, not a
 * guarantee, so every reply also goes through this filter before it is stored or
 * sent.
 *
 * Rules, in order:
 *   - en dash between digits is a range: "3–4" → "3-4"
 *   - a dash after punctuation is simply dropped: "Sure! — here" → "Sure! here"
 *   - any other em/en dash (spaced or not) is a clause break: "A — B" → "A, B"
 * Dashes inside [[card|…]] / [[cta:…]] markup and inside URLs are left alone, so
 * a button label or link target is never altered.
 */
const PROTECTED_RE = /\[\[[^\]]*\]\]|https?:\/\/[^\s)\]]+/gi;

function stripDashes(segment: string): string {
	return segment
		.replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2')
		.replace(/([,.;:!?])\s*[–—―]\s*/g, '$1 ')
		.replace(/\s*[–—―]\s*/g, ', ');
}

export function stripEmDashes(text: string): string {
	if (!/[–—―]/.test(text)) return text;
	let out = '';
	let last = 0;
	PROTECTED_RE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = PROTECTED_RE.exec(text))) {
		out += stripDashes(text.slice(last, m.index)) + m[0];
		last = m.index + m[0].length;
	}
	return out + stripDashes(text.slice(last));
}
