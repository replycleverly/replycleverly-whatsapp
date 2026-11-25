import { createLogger } from './logger';

const log = createLogger('r2');

/**
 * R2 access through the Worker bucket bindings (ATTACHMENTS_BUCKET for chat
 * attachments, VOICE_RECORDINGS_BUCKET for call recordings — see wrangler.jsonc).
 * A binding needs no access keys and always writes to the bucket the
 * environment's wrangler config names, so there is nothing to configure beyond
 * the binding itself.
 */

/** Upload a file to an R2 bucket through its binding. */
export async function uploadToR2(bucket: R2Bucket, filePath: string, file: File, mimeType: string): Promise<void> {
	log.info('uploading_bytes_r2', { name: file.name, size: file.size, mimeType, filePath });

	try {
		await bucket.put(filePath, await file.arrayBuffer(), { httpMetadata: { contentType: mimeType } });
		log.info('upload_complete_r2', { filePath });
	} catch (error) {
		log.error('upload_failed_for_r2', { filePath, error });
		throw new Error('R2 upload failed');
	}
}

/** Delete an object from an R2 bucket (best-effort rollback helper). */
export async function deleteFromR2(bucket: R2Bucket, filePath: string): Promise<void> {
	try {
		await bucket.delete(filePath);
		log.info('deleted_r2', { filePath });
	} catch (error) {
		// Best-effort: rollback deletes must never mask the original failure.
		log.error('delete_failed_for_r2', { filePath, error });
	}
}
