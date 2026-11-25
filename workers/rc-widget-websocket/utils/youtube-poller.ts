import type { ChannelConnection, NormalizedInbound } from '../lib/types/channel.types';
import { getChannelConnectionsByChannel } from './channel-connections';
import { processInboundMessage } from './channel-ingest';
import { COMMENT_THREAD_PREFIX } from './channel-surface';
import { createLogger } from './logger';
import { YOUTUBE_API } from './youtube-provider';

const log = createLogger('youtube_poller');

/**
 * Comment ingestion for YouTube, which has no webhook: on the worker's
 * 10-minute cron every active YouTube connection is asked for its newest
 * comment threads (`commentThreads.list`, order=time) and each new comment
 * enters the normal channel pipeline as a `surface: 'comment'` message.
 *
 * There is no cursor. Every poll re-reads the newest threads and the existing
 * idempotency claim (processInboundMessage → claimInboundEvent, keyed on the
 * comment id) drops the ones already taken, so a missed or doubled run is
 * harmless. Two bounds keep a poll from ingesting history:
 *   - nothing published before the connection was created (no backfill), and
 *   - nothing older than LOOKBACK_MS (a run that was down longer than this
 *     loses the gap rather than re-reading the whole channel).
 *
 * Quota: the Data API quota is per Google Cloud project, shared by every
 * business — one poll costs 1 unit per page (up to MAX_PAGES), a reply costs 50.
 * The default 10,000 units/day is enough for roughly 60 channels polled every
 * 10 minutes; apply for a quota extension before onboarding more.
 *
 * Our own replies come back in the same listing and are dropped by author
 * (`authorChannelId` = the connected channel), so the AI/agent never answers
 * itself in public.
 */

const LOOKBACK_MS = 6 * 60 * 60 * 1000;
const MAX_PAGES = 5;
const PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 10_000;

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

type PolledComment = { publishedAtMs: number; message: NormalizedInbound };

/** One comment resource (top-level or reply) as a message, or null to skip it. */
function toInbound(
	connection: ChannelConnection,
	comment: unknown,
	threadRootId: string,
	cutoffMs: number,
): PolledComment | null {
	if (!isRecord(comment) || !isRecord(comment.snippet)) return null;
	const id = str(comment.id);
	const snippet = comment.snippet;
	const text = str(snippet.textOriginal) ?? str(snippet.textDisplay);
	const publishedAtMs = Date.parse(str(snippet.publishedAt) ?? '');
	if (!id || !text || !Number.isFinite(publishedAtMs) || publishedAtMs < cutoffMs) return null;

	const authorChannel = isRecord(snippet.authorChannelId) ? str(snippet.authorChannelId.value) : null;
	if (authorChannel === connection.externalId) return null; // our own reply
	const videoId = str(snippet.videoId);

	return {
		publishedAtMs,
		message: {
			channel: 'youtube',
			externalId: connection.externalId,
			from: { name: str(snippet.authorDisplayName), externalUserId: authorChannel },
			text,
			threadRef: `${COMMENT_THREAD_PREFIX}${threadRootId}`,
			surface: 'comment',
			externalMessageId: id,
			...(videoId
				? {
						post: {
							id: videoId,
							url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&lc=${encodeURIComponent(id)}`,
							mediaType: 'VIDEO',
						},
					}
				: {}),
		},
	};
}

type PollResult = { messages: PolledComment[]; quotaExceeded: boolean };

/** New comments on one channel, oldest first. Never throws. */
async function fetchNewComments(connection: ChannelConnection, cutoffMs: number): Promise<PollResult> {
	const accessToken = typeof connection.credentials.accessToken === 'string' ? connection.credentials.accessToken : '';
	const result: PollResult = { messages: [], quotaExceeded: false };
	if (!accessToken) {
		log.warn('youtube_connection_has_no_token', { fn: 'fetchNewComments', status: 'skipped', connectionId: connection.id });
		return result;
	}

	let pageToken: string | null = null;
	for (let page = 0; page < MAX_PAGES; page++) {
		const url = new URL(`${YOUTUBE_API}/commentThreads`);
		url.searchParams.set('part', 'snippet,replies');
		url.searchParams.set('allThreadsRelatedToChannelId', connection.externalId);
		url.searchParams.set('order', 'time');
		url.searchParams.set('textFormat', 'plainText');
		url.searchParams.set('maxResults', String(PAGE_SIZE));
		if (pageToken) url.searchParams.set('pageToken', pageToken);

		let json: unknown;
		try {
			const res = await fetch(url, {
				headers: { Authorization: `Bearer ${accessToken}` },
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			if (!res.ok) {
				const body = await res.text().catch(() => '');
				result.quotaExceeded = res.status === 403 && body.includes('quotaExceeded');
				// 401 = the mirrored token lapsed (the 15-minute re-mirror will fix it);
				// 403 otherwise = comments disabled / scope revoked.
				log.warn('comment_threads_list_failed', {
					fn: 'fetchNewComments',
					status: 'error',
					connectionId: connection.id,
					httpStatus: res.status,
					body: body.slice(0, 300),
				});
				return result;
			}
			json = await res.json();
		} catch (error) {
			log.warn('comment_threads_list_failed', { fn: 'fetchNewComments', status: 'error', connectionId: connection.id, error });
			return result;
		}
		if (!isRecord(json)) return result;

		let reachedOlder = false;
		for (const thread of Array.isArray(json.items) ? json.items : []) {
			if (!isRecord(thread) || !isRecord(thread.snippet)) continue;
			const rootId = str(thread.id);
			if (!rootId) continue;
			const top = toInbound(connection, thread.snippet.topLevelComment, rootId, cutoffMs);
			if (top) result.messages.push(top);
			else if (isRecord(thread.snippet.topLevelComment) && isRecord(thread.snippet.topLevelComment.snippet)) {
				// Threads are newest-first, so an old top-level comment (not just our
				// own) means everything after it is older still. Replies on it are
				// still read below; the paging stops after this page.
				const publishedAt = Date.parse(str(thread.snippet.topLevelComment.snippet.publishedAt) ?? '');
				if (Number.isFinite(publishedAt) && publishedAt < cutoffMs) reachedOlder = true;
			}
			const replies = isRecord(thread.replies) && Array.isArray(thread.replies.comments) ? thread.replies.comments : [];
			for (const reply of replies) {
				const parsed = toInbound(connection, reply, rootId, cutoffMs);
				if (parsed) result.messages.push(parsed);
			}
		}

		pageToken = str(json.nextPageToken);
		if (!pageToken || reachedOlder) break;
	}

	result.messages.sort((a, b) => a.publishedAtMs - b.publishedAtMs);
	return result;
}

/** Poll every active YouTube connection once. Never throws. */
export async function pollYouTubeComments(env: Env): Promise<void> {
	const connections = await getChannelConnectionsByChannel(env, 'youtube');
	const now = Date.now();
	let ingested = 0;

	for (const connection of connections) {
		const createdMs = connection.createdAt ? Date.parse(connection.createdAt) : NaN;
		const cutoffMs = Math.max(now - LOOKBACK_MS, Number.isFinite(createdMs) ? createdMs : 0);
		const { messages, quotaExceeded } = await fetchNewComments(connection, cutoffMs);

		for (const { message } of messages) {
			try {
				await processInboundMessage(env, message, connection);
				ingested += 1;
			} catch (error) {
				log.error('youtube_comment_ingest_failed', {
					fn: 'pollYouTubeComments',
					status: 'error',
					connectionId: connection.id,
					externalMessageId: message.externalMessageId,
					error,
				});
			}
		}

		if (quotaExceeded) {
			// The quota is project-wide: every remaining channel would fail the same way.
			log.error('youtube_quota_exceeded', { fn: 'pollYouTubeComments', status: 'error' });
			break;
		}
	}
	log.info('youtube_poll_complete', { fn: 'pollYouTubeComments', status: 'success', connections: connections.length });
}
