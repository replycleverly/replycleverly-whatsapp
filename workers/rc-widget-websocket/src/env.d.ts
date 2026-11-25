/** App secrets and vars not declared in wrangler.jsonc vars. */
interface __BaseEnv_Env {
	GEMINI_API_KEY: string;
	WIDGET_SESSION_SECRET: string;
	RC_API_KEY: string;
	/** Meta App Secret — verifies X-Hub-Signature-256 on Meta channel webhooks. */
	META_APP_SECRET?: string;
	/** Expected hub.verify_token for the Meta webhook GET handshake. */
	META_VERIFY_TOKEN?: string;
	/** Idle days before open conversations auto-resolve (default 7). */
	AUTO_RESOLVE_IDLE_DAYS?: string;
	/** Gemini Live audio-to-audio model for widget voice calls. Mirrors the
	 *  dashboard's GEMINI_LIVE_MODEL; falls back to the same default. */
	GEMINI_LIVE_MODEL?: string;
	/** Producer binding for the rc-webhooks queue (customer webhook fan-out). */
	WEBHOOK_QUEUE?: Queue;
	/** TEMPORARY — production origin that Instagram/Facebook/Threads webhooks
	 *  are relayed to (routes/channel-webhook.ts). Set on the staging deploy only. */
	META_WEBHOOK_FORWARD_URL?: string;
}

declare namespace Cloudflare {
	interface Env {
		GEMINI_API_KEY: string;
		WIDGET_SESSION_SECRET: string;
		GEMINI_KEY: string;
		DEEPSEEK_API_KEY: string;
		RC_API_KEY: string;
		/** Silence (seconds) before an AI-only chat is judged for the post-chat
		 *  CSAT request. Default 180 (CSAT_IDLE_PROMPT_MS). */
		CSAT_IDLE_PROMPT_SECONDS?: string;
		/** Meta App Secret — verifies X-Hub-Signature-256 on Meta channel webhooks. */
		META_APP_SECRET?: string;
		/** Expected hub.verify_token for the Meta webhook GET handshake. */
		META_VERIFY_TOKEN?: string;
		/** Idle days before open conversations auto-resolve (default 7). */
		AUTO_RESOLVE_IDLE_DAYS?: string;
		/** Producer binding for the rc-webhooks queue (customer webhook fan-out). */
		WEBHOOK_QUEUE?: Queue;
		/** TEMPORARY — production origin that Instagram/Facebook/Threads webhooks
		 *  are relayed to (routes/channel-webhook.ts). Set on the staging deploy only. */
		META_WEBHOOK_FORWARD_URL?: string;
	}
}
