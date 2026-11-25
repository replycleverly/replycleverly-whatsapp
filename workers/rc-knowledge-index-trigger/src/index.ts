/**
 * R2 → Cloud Run indexing trigger.
 *
 * Knowledge file uploads land in the rc-uploads-qa(Staging) or rc-uploads-prod(Production) R2 bucket; the
 * bucket's event notification pushes an object-create message onto the
 * rc-knowledge-source-events queue, and this consumer calls the Cloud Run
 * knowledge-doc-handler webhook to run extraction/chunking server-side.
 *
 * This is the ONLY indexer for "Files"-dropzone uploads (doc_tag=FILE) — every
 * accepted type, including images, is extracted here via Cloud Run. Indexing
 * starts even if the uploader closes the tab the moment the R2 PUT completes.
 * Dedicated Image-tab uploads (doc_tag=IMAGE) ride the same path: Cloud Run's
 * ImageKindHandler folds the vision extraction back onto the row rather than
 * chunking it, so the picture becomes retrievable instead of being represented
 * by its title alone. Extension-less objects are acked untouched.
 *
 * Idempotency & ordering:
 * - The dashboard inserts the source row AFTER the R2 PUT, so the event can
 *   arrive first → retry with a delay until the row exists.
 * - Rows already PROCESSING/SUCCESS are acked (Cloud Run also guards this).
 * - Cloud Run's chunk upsert is idempotent on (file_ref_id, chunk_index), so
 *   duplicate deliveries are safe end-to-end.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from './logger';

const log = createLogger('knowledge_index_trigger');

export interface Env {
	SUPABASE_URL: string;
	SUPABASE_SERVICE_ROLE_KEY: string;
	CLOUD_RUN_URL: string;
	WEBHOOK_SECRET_KEY: string;
}

/** R2 event notification message shape (object-create). */
type R2EventMessage = {
	account: string;
	bucket: string;
	eventTime: string;
	action: string; // PutObject | CompleteMultipartUpload | CopyObject | DeleteObject | ...
	object?: { key?: string; size?: number; eTag?: string };
};

type SourceDocRow = {
	id: string;
	doc_tag: string | null;
	job_status: string | null;
	/** Platform switch: false = the item is off the air, so extracting it would
	    spend model credits on content that cannot be served. Admin app only. */
	is_admin_approved: boolean | null;
};

/** Must mirror the Cloud Run handler's SUPPORTED_EXTENSIONS (incl. images). */
const CLOUD_RUN_SUPPORTED_EXTENSIONS = new Set([
	'.md',
	'.txt',
	'.csv',
	'.xlsx',
	'.pdf',
	'.docx',
	'.pptx',
	'.png',
	'.jpg',
	'.jpeg',
	'.webp',
	'.gif',
]);

const CREATE_ACTIONS = new Set(['PutObject', 'CompleteMultipartUpload', 'CopyObject']);

/** Delay before re-checking for the uploaded_knowledge_files row (insert race). */
const ROW_LOOKUP_RETRY_DELAY_SECONDS = 15;
/** Base delay before retrying a failed Cloud Run call; grows exponentially. */
const CLOUD_RUN_RETRY_DELAY_SECONDS = 60;
/** Cap on a single back-off delay (queues allow up to 12h). */
const CLOUD_RUN_MAX_RETRY_DELAY_SECONDS = 30 * 60;
/** Must match `max_retries` in wrangler.jsonc — used to detect the last attempt. */
const MAX_RETRIES = 8;

/**
 * Back-off delay for the Nth delivery attempt, with jitter.
 *
 * Gemini overloads (503 UNAVAILABLE "this model is currently experiencing high
 * demand") can outlast a fixed one-minute cadence — a flat 60s × 8 gave up
 * after ~8 minutes of retrying. Doubling from 60s and capping at 30m stretches
 * the same 8 retries across roughly two hours instead. Jitter (±25%) stops a
 * batch of uploads that failed together from re-hitting the model in lockstep,
 * which is what Google's retry guidance asks for.
 */
function cloudRunRetryDelaySeconds(attempts: number): number {
	const exponential = CLOUD_RUN_RETRY_DELAY_SECONDS * 2 ** Math.max(0, attempts - 1);
	const capped = Math.min(exponential, CLOUD_RUN_MAX_RETRY_DELAY_SECONDS);
	const jittered = capped * (1 + (Math.random() - 0.5) * 0.5);
	return Math.round(jittered);
}

/**
 * Copy shown to the customer when every delivery has been used up.
 *
 * Mirrors modules/error_messages.py BUSY_EXHAUSTED — the handler's own message
 * says the file is still queued, which stops being true once we give up.
 */
const RETRIES_EXHAUSTED_MESSAGE =
	"The document service stayed busy and couldn't process this file. Please upload it again in a few minutes.";

/**
 * Mark the source row FAILED when no delivery is left.
 *
 * Cloud Run answers 503 for a transient overload and leaves the row PENDING so
 * this consumer can run it again. Once redelivery is exhausted nothing else
 * will, so the row must not be left looking like it is still indexing.
 *
 * `error` is customer-facing copy (the dashboard renders it verbatim); the raw
 * Cloud Run body goes to `detail` for support, never to the UI.
 */
async function markRowFailed(supabase: SupabaseClient, docId: string, message: string, detail: string): Promise<void> {
	const { error } = await supabase
		.from('knowledge_document_chunks')
		.update({
			job_status: 'FAILED',
			error_details: { error: message, detail },
			updated_at: new Date().toISOString(),
		})
		.eq('id', docId);

	if (error) {
		log.error('row_status_update_failed', { docId, error: error.message });
	}
}

/** Service-role Supabase client (bypasses RLS). Stateless — no session storage. */
function getSupabase(env: Env): SupabaseClient {
	return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
		auth: { persistSession: false, autoRefreshToken: false },
	});
}

function fileExtension(key: string): string {
	const name = key.split('/').pop() ?? '';
	const dot = name.lastIndexOf('.');
	return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

async function findUploadRowByPath(supabase: SupabaseClient, objectKey: string): Promise<SourceDocRow | null> {
	// The SOURCE row is the one the dashboard inserts synchronously at upload
	// time; Cloud-Run-generated chunk rows carry file_ref_id → exclude them.
	const { data, error } = await supabase
		.from('knowledge_document_chunks')
		.select('id,doc_tag,job_status,is_admin_approved')
		.eq('file_path', objectKey)
		.is('file_ref_id', null)
		.is('is_deleted', false)
		.order('created_at', { ascending: false })
		.limit(1);

	if (error) {				
		throw new Error(`knowledge_document_chunks source-row lookup failed: ${error.message}`);
	}
	return ((data ?? []) as SourceDocRow[])[0] ?? null;
}

async function callCloudRun(env: Env, row: SourceDocRow, objectKey: string): Promise<Response> {
	return fetch(`${env.CLOUD_RUN_URL.replace(/\/$/, '')}/api/webhook/knowledge-upload`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-webhook-key': env.WEBHOOK_SECRET_KEY,
		},
		body: JSON.stringify({
			doc_id: row.id,
			file_path: objectKey,
			// Forward the real doc_tag (FILE / FAQ / FAQ_FILE / IMAGE). Cloud Run
			// recognises FAQ_FILE and forces its extracted chunks to content_type
			// "faq", and routes IMAGE to the non-chunking image pipeline.
			uploaded_kind: row.doc_tag ?? 'FILE',
		}),
	});
}

async function handleMessage(message: Message<R2EventMessage>, env: Env, supabase: SupabaseClient): Promise<void> {
	const event = message.body;
	const key = event.object?.key;

	if (!key || !CREATE_ACTIONS.has(event.action)) {
		log.info('ignoring_event', { action: event.action, key });
		message.ack();
		return;
	}

	const extension = fileExtension(key);
	if (!CLOUD_RUN_SUPPORTED_EXTENSIONS.has(extension)) {
		// Extension-less or otherwise unsupported objects have no indexer — ack.
		log.info('extension_not_cloud_run_supported_acking', { key, extension });
		message.ack();
		return;
	}

	const row = await findUploadRowByPath(supabase, key);
	if (!row) {
		// The dashboard writes the DB row after the R2 PUT — expected race on
		// the first delivery. Retry until max_retries; if the row never appears
		// (e.g. the upload transaction failed), the message is dropped and no
		// indexing is needed anyway.
		log.warn('no_source_row_yet_retrying', { key, attempts: message.attempts });
		message.retry({ delaySeconds: ROW_LOOKUP_RETRY_DELAY_SECONDS });
		return;
	}

	if (row.doc_tag !== 'FILE' && row.doc_tag !== 'FAQ' && row.doc_tag !== 'FAQ_FILE' && row.doc_tag !== 'IMAGE') {
		// Cloud-Run-indexed kinds: the Files dropzone (doc_tag=FILE), the FAQs
		// tab's document upload (doc_tag=FAQ_FILE — the webhook extracts its Q&A
		// pairs as FAQ chunks; legacy rows may still be doc_tag=FAQ), and
		// Image-tab uploads (doc_tag=IMAGE), which are described by vision and
		// written back onto their own row.
		//
		// Everything else — CTA_LINK, PROMO, TEXT — has no extraction step and is
		// already complete when the dashboard writes it.
		log.info('non_document_upload_leaving_untouched', { key, docId: row.id, docTag: row.doc_tag });
		message.ack();
		return;
	}

	if (row.is_admin_approved === false) {
		// Switched off by an operator: its chunks are excluded from every
		// retrieval path (and any chunk written now would inherit the switch), so
		// extracting it would only spend model credits. Ack — a re-upload after
		// the item is switched back on comes through as a fresh R2 event.
		log.info('admin_disabled_upload_skipping_extraction', { key, docId: row.id });
		message.ack();
		return;
	}

	if (row.job_status === 'PROCESSING' || row.job_status === 'SUCCESS') {
		log.info('already_handled_acking', { key, docId: row.id, jobStatus: row.job_status });
		message.ack();
		return;
	}

	const response = await callCloudRun(env, row, key);
	if (response.ok) {
		log.info('cloud_run_accepted', { key, docId: row.id, httpStatus: response.status });
		message.ack();
		return;
	}

	const detail = (await response.text().catch(() => '')).slice(0, 300);
	if (response.status >= 500) {
		// Transient Cloud Run failure — including 503, which the handler returns
		// specifically for an exhausted Gemini overload after leaving the row
		// PENDING for exactly this redelivery.
		if (message.attempts > MAX_RETRIES) {
			// Last delivery: no further attempt will happen, so record the
			// failure rather than leaving a PENDING row indexing forever.
			log.error('cloud_run_5xx_retries_exhausted', {
				key,
				docId: row.id,
				httpStatus: response.status,
				attempts: message.attempts,
				detail,
			});
			await markRowFailed(supabase, row.id, RETRIES_EXHAUSTED_MESSAGE, detail);
			message.ack();
			return;
		}

		const delaySeconds = cloudRunRetryDelaySeconds(message.attempts);
		log.error('cloud_run_5xx_retrying', {
			key,
			docId: row.id,
			httpStatus: response.status,
			attempts: message.attempts,
			delaySeconds,
			detail,
		});
		message.retry({ delaySeconds });
		return;
	}

	// 4xx: permanent (bad payload / unsupported type). Cloud Run has already
	// marked the row FAILED with the reason; retrying cannot succeed.
	log.error('cloud_run_rejected_permanently_acking', { key, docId: row.id, httpStatus: response.status, detail });
	message.ack();
}

export default {
	async queue(batch: MessageBatch<R2EventMessage>, env: Env): Promise<void> {
		// One client per batch — the SDK client is stateless here, so every
		// message in the batch can share it.
		const supabase = getSupabase(env);

		for (const message of batch.messages) {
			try {
				await handleMessage(message, env, supabase);
			} catch (error) {
				// Lookup/network failure — let the queue redeliver with backoff.
				log.error('message_handling_errored_retrying', {
					key: message.body?.object?.key,
					attempts: message.attempts,
					error: error instanceof Error ? error.message : String(error),
				});
				message.retry({ delaySeconds: cloudRunRetryDelaySeconds(message.attempts) });
			}
		}
	},
} satisfies ExportedHandler<Env, R2EventMessage>;
