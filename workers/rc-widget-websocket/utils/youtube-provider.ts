import type { ChannelProvider } from '../lib/types/channel.types';
import { COMMENT_THREAD_PREFIX } from './channel-surface';
import { createLogger } from './logger';

const log = createLogger('youtube_provider');

/**
 * YouTube (Data API v3). Unlike every other channel there is no webhook: new
 * comments are POLLED by utils/youtube-poller.ts on the worker's cron, so
 * parseInbound never has anything to parse (the /channels/youtube route
 * acknowledges and ignores whatever it is sent).
 *
 * credentials = { accessToken, channelId } — a Nango row's Google token, which
 * lives ONE HOUR and is re-mirrored into Vault every 15 minutes by
 * workers/rc-channel-token-refresh (/api/cron/refresh-channel-tokens?channel=youtube).
 *
 * Reply address: `comment:<top-level comment id>`. YouTube replies are one level
 * deep, so a reply to any comment in a thread is posted under the top-level one.
 */

export const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

/** YouTube caps a comment at 10,000 characters. */
const YOUTUBE_TEXT_LIMIT = 10_000;

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

export const youtubeProvider: ChannelProvider = {
	parseInbound() {
		return [];
	},

	async sendReply(connection, to, text) {
		try {
			const accessToken = str(connection.credentials.accessToken);
			if (!accessToken) {
				log.warn('send_reply_not_configured', { channel: 'youtube' });
				return;
			}
			if (!to.startsWith(COMMENT_THREAD_PREFIX)) {
				throw new Error(`YouTube has no DMs; expected a comment address, got: ${to}`);
			}
			const parentId = to.slice(COMMENT_THREAD_PREFIX.length);
			const res = await fetch(`${YOUTUBE_API}/comments?part=snippet`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({
					snippet: { parentId, textOriginal: text.slice(0, YOUTUBE_TEXT_LIMIT) },
				}),
				signal: AbortSignal.timeout(10_000),
			});
			if (!res.ok) {
				const body = await res.text().catch(() => '');
				throw new Error(`YouTube comments.insert failed: HTTP ${res.status} ${body.slice(0, 300)}`);
			}
		} catch (error) {
			log.error('send_reply_failed_for', { channel: 'youtube', error });
		}
	},

	/** The video a comment is on: title as the caption, thumbnail, watch URL. Best effort. */
	async fetchPost(connection, post) {
		const accessToken = str(connection.credentials.accessToken);
		if (!accessToken || !post.id) return null;
		try {
			const url = new URL(`${YOUTUBE_API}/videos`);
			url.searchParams.set('part', 'snippet');
			url.searchParams.set('id', post.id);
			const res = await fetch(url, {
				headers: { Authorization: `Bearer ${accessToken}` },
				signal: AbortSignal.timeout(5000),
			});
			if (!res.ok) {
				log.warn('post_lookup_failed', { fn: 'fetchPost', status: 'error', httpStatus: res.status });
				return null;
			}
			const json: unknown = await res.json();
			const item = isRecord(json) && Array.isArray(json.items) ? json.items[0] : null;
			const snippet = isRecord(item) && isRecord(item.snippet) ? item.snippet : null;
			if (!snippet) return null;
			const thumbs = isRecord(snippet.thumbnails) ? snippet.thumbnails : {};
			const thumb = isRecord(thumbs.medium) ? thumbs.medium : isRecord(thumbs.default) ? thumbs.default : null;
			const title = str(snippet.title);
			return {
				url: `https://www.youtube.com/watch?v=${encodeURIComponent(post.id)}`,
				caption: title ? title.slice(0, 300) : null,
				mediaType: 'VIDEO',
				thumbnailUrl: thumb ? str(thumb.url) : null,
			};
		} catch (error) {
			log.warn('post_lookup_failed', { fn: 'fetchPost', status: 'error', error });
			return null;
		}
	},
};
