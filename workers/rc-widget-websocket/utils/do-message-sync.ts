import type { SupabaseClient } from '@supabase/supabase-js';
import { isAttachmentStorageKey, isMessageStorageKey } from './keys';
import { bulkInsertAttachments, bulkInsertMessages } from './supabase';
import type { StoredDoMessage, StoredDoAttachment, DoMessageWithAttachments } from '../lib/types/do-message-sync.types';
import type { MessageRecord } from '../lib/types/supabase.types';
import { createLogger } from './logger';

const log = createLogger('do_message_sync');

function toIsoTimestamp(value: number | string): string {
	return typeof value === 'number' ? new Date(value).toISOString() : value;
}

function toMessageRecord(message: StoredDoMessage): MessageRecord {
	return {
		id: message.id,
		conversation_id: message.conversation_id,
		content: message.content,
		sender_type: message.sender_type,
		sender_id: message.sender_id ?? null,
		metadata: message.metadata ?? {},
		is_internal: message.is_internal ?? false,
		created_at: toIsoTimestamp(message.created_at),
	};
}

/** Load recent public messages from Durable Object storage (oldest first). */
export async function getRecentMessagesFromDO(storage: DurableObjectStorage, conversationId: string, limit = 12): Promise<MessageRecord[]> {
	const entries = await storage.list({ prefix: 'message:' });
	const messages: MessageRecord[] = [];

	for (const [key, value] of entries) {
		if (!isMessageStorageKey(key)) {
			continue;
		}

		try {
			const message = JSON.parse(value as string) as StoredDoMessage;
			if (message.conversation_id !== conversationId || message.is_internal) {
				continue;
			}
			messages.push(toMessageRecord(message));
		} catch {
			continue;
		}
	}

	return messages.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).slice(-limit);
}

/** Public messages for a conversation from DO storage, with attachments (newest first). */
export async function getConversationMessagesFromDOStorage(
	storage: DurableObjectStorage,
	conversationId: string,
	env: Pick<Env, 'R2_PUBLIC_URL'>,
	limit = 100,
	startAfter: Date | null = null,
): Promise<DoMessageWithAttachments[]> {
	const entries = await storage.list({ prefix: 'message:' });
	const messageMap = new Map<string, DoMessageWithAttachments>();
	const attachmentsByMessageId = new Map<string, Array<{ id: string; file_name: string; mime_type: string; file_path: string }>>();
	const base = env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '';

	for (const [key, value] of entries) {
		if (isAttachmentStorageKey(key)) {
			const messageId = key.split(':')[1];
			try {
				const attachment = JSON.parse(value as string) as StoredDoAttachment;
				const filePath = attachment.file_path?.replace(/^\/+/, '') ?? '';
				const list = attachmentsByMessageId.get(messageId) ?? [];
				list.push({
					id: attachment.id,
					file_name: attachment.file_name,
					mime_type: attachment.mime_type,
					file_path: base ? `${base}/${filePath}` : filePath,
				});
				attachmentsByMessageId.set(messageId, list);
			} catch {
				continue;
			}
			continue;
		}

		if (!isMessageStorageKey(key)) {
			continue;
		}

		try {
			const message = JSON.parse(value as string) as StoredDoMessage;
			if (message.conversation_id !== conversationId || message.is_internal || message.content == null) {
				continue;
			}

			const createdAt = toIsoTimestamp(message.created_at);
			if (startAfter && new Date(createdAt) >= startAfter) {
				continue;
			}

			messageMap.set(message.id, {
				conversation_id: message.conversation_id,
				id: message.id,
				content: message.content,
				sender_type: message.sender_type,
				created_at: createdAt,
				message_attachments: [],
				...(message.booking_kind ? { booking_kind: message.booking_kind, metadata: message.metadata ?? {} } : {}),
			});
		} catch {
			continue;
		}
	}

	for (const [messageId, attachments] of attachmentsByMessageId) {
		const msg = messageMap.get(messageId);
		if (msg) {
			msg.message_attachments = attachments;
		}
	}

	return Array.from(messageMap.values())
		.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
		.slice(0, limit);
}

/** Persist all in-memory DO messages and attachment metadata to Supabase, then delete flushed keys.
 *
 * @param storage - The Durable Object storage.
 * @param supabase - The Supabase client.
 * @param conversationId - The conversation ID.
 * @returns - The number of messages and attachments flushed.
 * @throws - If the bulk insert fails.
 */
export async function flushDoMessagesToSupabase(
	storage: DurableObjectStorage,
	supabase: SupabaseClient,
	conversationId: string,
): Promise<{ flushedMessages: number; flushedAttachments: number }> {
	const entries = await storage.list({ prefix: 'message:' });
	const messageEntries: Array<[string, StoredDoMessage]> = [];
	const attachmentEntries: Array<[string, StoredDoAttachment, string]> = [];

	for (const [key, value] of entries) {
		if (isMessageStorageKey(key)) {
			try {
				const message = JSON.parse(value as string) as StoredDoMessage;
				if (message.conversation_id === conversationId) {
					messageEntries.push([key, message]);
				}
			} catch {
				continue;
			}
			continue;
		}

		if (isAttachmentStorageKey(key)) {
			const messageId = key.split(':')[1];
			try {
				const attachment = JSON.parse(value as string) as StoredDoAttachment;
				attachmentEntries.push([key, attachment, messageId]);
			} catch {
				continue;
			}
		}
	}

	messageEntries.sort(
		([, a], [, b]) => new Date(toIsoTimestamp(a.created_at)).getTime() - new Date(toIsoTimestamp(b.created_at)).getTime(),
	);

	let flushedMessages = 0;
	let flushedAttachments = 0;
	const keysToDelete: string[] = [];

	const messagesPayload = messageEntries.map(([, message]) => ({
		id: message.id,
		conversation_id: message.conversation_id,
		content: message.content,
		sender_type: message.sender_type,
		sender_id: message.sender_id ?? null,
		is_internal: message.is_internal ?? false,
		is_from_native_app: message.is_from_native_app ?? false,
		created_at: message.created_at,
		metadata: message.metadata,
		booking_kind: message.booking_kind ?? null,
		appointment_id: message.appointment_id ?? null,
	}));

	const messagesById = new Map(messageEntries.map(([, message]) => [message.id, message]));
	const attachmentsPayload = attachmentEntries.map(([, attachment, messageId]) => ({
		id: attachment.id,
		message_id: messageId,
		file_path: attachment.file_path,
		file_name: attachment.file_name,
		mime_type: attachment.mime_type,
		file_size: attachment.file_size,
		metadata: {},
		created_at: toIsoTimestamp(messagesById.get(messageId)?.created_at ?? Date.now()),
	}));

	if (messagesPayload.length > 0) {
		const success = await bulkInsertMessages(supabase, messagesPayload);
		if (success) {
			flushedMessages = messagesPayload.length;
			keysToDelete.push(...messageEntries.map(([key]) => key));
		} else {
			log.error('aborting_message_deletion_due_bulk_insert_failure');
		}
	}

	if (attachmentsPayload.length > 0) {
		const success = await bulkInsertAttachments(supabase, attachmentsPayload);
		if (success) {
			flushedAttachments = attachmentsPayload.length;
			keysToDelete.push(...attachmentEntries.map(([key]) => key));
		} else {
			log.error('aborting_attachment_deletion_due_bulk_insert_failure');
		}
	}

	if (keysToDelete.length > 0) {
		await storage.delete(keysToDelete);
	}

	return { flushedMessages, flushedAttachments };
}

/** Write a single message (and optional attachment) through to Supabase immediately.
 *
 * Runs off the request path (ctx.waitUntil) right after the DO storage write, so
 * Postgres stays near-real-time instead of lagging until the idle flush. Upserts are
 * idempotent on id; the message goes first so the attachment's FK is satisfied. On
 * failure the DO copy is untouched and the idle flush retries it.
 *
 * @returns - Whether both rows reached Supabase.
 */
export async function writeThroughDoMessageToSupabase(
	supabase: SupabaseClient,
	message: StoredDoMessage,
	attachment?: StoredDoAttachment | null,
): Promise<boolean> {
	const messageOk = await bulkInsertMessages(supabase, [
		{
			id: message.id,
			conversation_id: message.conversation_id,
			content: message.content,
			sender_type: message.sender_type,
			sender_id: message.sender_id ?? null,
			is_internal: message.is_internal ?? false,
			is_from_native_app: message.is_from_native_app ?? false,
			created_at: message.created_at,
			metadata: message.metadata,
			booking_kind: message.booking_kind ?? null,
			appointment_id: message.appointment_id ?? null,
		},
	]);
	if (!messageOk) {
		log.warn('message_write_through_failed_idle_flush_will_retry', { id: message.id });
		return false;
	}

	if (attachment) {
		const attachmentOk = await bulkInsertAttachments(supabase, [
			{
				id: attachment.id,
				message_id: message.id,
				file_path: attachment.file_path,
				file_name: attachment.file_name,
				mime_type: attachment.mime_type,
				file_size: attachment.file_size,
				metadata: {},
				created_at: toIsoTimestamp(message.created_at),
			},
		]);
		if (!attachmentOk) {
			log.warn('attachment_write_through_failed_idle_flush_will_retry', { id: attachment.id });
			return false;
		}
	}

	return true;
}
