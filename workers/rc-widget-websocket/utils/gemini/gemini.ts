export const GEMINI_CONFIG = {
	// Answer generation still runs on Gemini. Embeddings have moved to
	// Cloudflare Workers AI bge-m3 — see utils/embeddings.ts.
	GENERATION_MODEL: 'gemini-3.5-flash-lite',
} as const;
