import type { SupabaseClient } from '@supabase/supabase-js';
import { insertMessageAttachment } from './supabase';
import { deleteFromR2, uploadToR2 } from './r2';
import { getUuidV7 } from './keys';
import { createLogger } from './logger';

const log = createLogger('attachments');

export const MAX_MESSAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export type SavedMessageAttachment = {
	id: string;
	file_name: string;
	mime_type: string;
	file_path: string;
	file_size: number;
	url: string;
};

export function sanitizeAttachmentFileName(name: string): string {
	const base = name.replace(/[/\\]/g, '_').replace(/\.\./g, '_').trim();
	return base.slice(0, 255) || 'file';
}

/** Matches DB layout: attachments/{teamId}/{conversationId}/{messageId}/{fileName} */
export function buildAttachmentStoragePath(teamId: string, conversationId: string, messageId: string, fileName: string): string {
	return `attachments/${teamId}/${conversationId}/${messageId}/${sanitizeAttachmentFileName(fileName)}`;
}

export function buildAttachmentPublicUrl(env: Pick<Env, 'R2_PUBLIC_URL'>, filePath: string): string {
	const base = env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '';
	return base ? `${base}/${filePath}` : filePath;
}

export async function saveMessageAttachment(
	env: Env,
	supabase: SupabaseClient,
	input: {
		teamId: string;
		conversationId: string;
		messageId: string;
		file: File;
	},
): Promise<SavedMessageAttachment | null> {
	if (input.file.size <= 0) {
		throw new Error('Empty file');
	}
	if (input.file.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
		throw new Error('File too large');
	}

	const fileName = input.file.name || 'attachment';
	const mimeType = input.file.type || 'application/octet-stream';
	const filePath = buildAttachmentStoragePath(input.teamId, input.conversationId, input.messageId, fileName);

	await uploadToR2(env.ATTACHMENTS_BUCKET, filePath, input.file, mimeType);

	const attachment = await insertMessageAttachment(supabase, {
		message_id: input.messageId,
		file_path: filePath,
		file_name: fileName,
		mime_type: mimeType,
		file_size: input.file.size,
		metadata: {},
	});

	if (!attachment) {
		await deleteFromR2(env.ATTACHMENTS_BUCKET, filePath);
		return null;
	}

	return {
		id: attachment.id,
		file_name: attachment.file_name,
		mime_type: attachment.mime_type,
		file_path: attachment.file_path,
		file_size: attachment.file_size,
		url: buildAttachmentPublicUrl(env, filePath),
	};
}

export async function justUploadMessageAttachment(
	env: Env,
	input: {
		teamId: string;
		conversationId: string;
		messageId: string;
		file: File;
	},
): Promise<SavedMessageAttachment | null> {
	try {
		if (input.file.size <= 0) {
			log.error('empty_file');
			throw new Error('Empty file');
		}
		if (input.file.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
			log.error('file_too_large', { size: input.file.size });
			throw new Error('File too large');
		}

		log.info('saving_message_attachment', { name: input.file.name });
		const fileName = input.file.name || 'attachment';
		const mimeType = input.file.type || 'application/octet-stream';
		const filePath = buildAttachmentStoragePath(input.teamId, input.conversationId, input.messageId, fileName);
		const fileSize = input.file.size;

		await uploadToR2(env.ATTACHMENTS_BUCKET, filePath, input.file, mimeType);
		const attachmentId = getUuidV7();
		return {
			id: attachmentId,
			file_name: fileName,
			mime_type: mimeType,
			file_path: filePath,
			file_size: fileSize,
			url: buildAttachmentPublicUrl(env, filePath),
		};
	} catch (error) {
		log.error('save_message_attachment_failed', { error });
		return null;
	}
}

/** A call recording stored in the private voice bucket. `key` is the only handle — there is no public URL. */
export type SavedVoiceRecording = {
	key: string;
	mime_type: string;
	file_size: number;
};

const VOICE_RECORDING_EXTENSIONS: Record<string, string> = {
	'audio/webm': 'webm',
	'audio/ogg': 'ogg',
	'audio/mp4': 'm4a',
	'audio/mpeg': 'mp3',
	'audio/wav': 'wav',
	'audio/x-wav': 'wav',
};

/** voice/{teamId}/{conversationId}/{messageId}/recording.{ext} — a separate prefix and bucket from chat attachments. */
export function buildVoiceRecordingKey(teamId: string, conversationId: string, messageId: string, mimeType: string): string {
	const ext = VOICE_RECORDING_EXTENSIONS[mimeType] ?? 'bin';
	return `voice/${teamId}/${conversationId}/${messageId}/recording.${ext}`;
}

/**
 * Store a call recording in VOICE_RECORDINGS_BUCKET. That bucket is private
 * (no custom domain, no r2.dev), so unlike a chat attachment nothing here — or
 * anywhere in the worker — builds a public URL for it; the dashboard hands
 * agents a short-lived signed link after checking their access.
 */
export async function saveVoiceRecording(
	env: Env,
	input: { teamId: string; conversationId: string; messageId: string; file: File },
): Promise<SavedVoiceRecording | null> {
	try {
		if (input.file.size <= 0) {
			throw new Error('Empty file');
		}
		if (input.file.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
			throw new Error('File too large');
		}
		// "audio/webm;codecs=opus" → "audio/webm"
		const mimeType = (input.file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
		const key = buildVoiceRecordingKey(input.teamId, input.conversationId, input.messageId, mimeType);
		await uploadToR2(env.VOICE_RECORDINGS_BUCKET, key, input.file, mimeType);
		return { key, mime_type: mimeType, file_size: input.file.size };
	} catch (error) {
		log.error('save_voice_recording_failed', { error });
		return null;
	}
}

/** Remove a stored recording (rollback when its message could not be written). */
export async function deleteVoiceRecording(env: Env, key: string): Promise<void> {
	await deleteFromR2(env.VOICE_RECORDINGS_BUCKET, key);
}

/** @deprecated Use SavedMessageAttachment */
export type DeliveredMessageAttachment = SavedMessageAttachment;

/** @deprecated Use saveMessageAttachment */
export const saveAgentMessageAttachment = saveMessageAttachment;

/** @deprecated Use MAX_MESSAGE_ATTACHMENT_BYTES */
export const MAX_AGENT_ATTACHMENT_BYTES = MAX_MESSAGE_ATTACHMENT_BYTES;
