import { queryPgRead, createWritePgClient } from './pg';
import { getUuidV7 } from './keys';
import { createLogger } from './logger';
import type { ConversationLookupRecord } from '../lib/types/supabase.types';
import type { ConversationMetadataInput } from '../lib/types/chat-room.types';

const log = createLogger('conversations');

export const createConversation = async ({
	env,
	visitorId,
	teamId,
	contactId,
	chatbotScriptId,
	status,
	guestEmail,
	metadata,
	channel,
	conversationMeta,
	kind = 'message',
	threadRef = null,
	aiEnabled = true,
}: {
	env: Env;
	visitorId: string;
	teamId: string;
	contactId: string | null;
	chatbotScriptId: string;
	status: string;
	guestEmail: string | null;
	metadata?: Record<string, unknown>;
	channel: string;
	conversationMeta: ConversationMetadataInput;
	/** 'message' (default) | 'comment' | 'story' — conversations.kind. */
	kind?: 'message' | 'comment' | 'story';
	/** The provider thread (conversations.thread_ref); null for the web widget. */
	threadRef?: string | null;
	aiEnabled?: boolean;
}): Promise<string> => {
	const pgClient = createWritePgClient(env.HYPERDRIVE.connectionString);
	const conversationId = getUuidV7();
	try {
		await pgClient.connect();
		await pgClient.query('BEGIN');
		const conversationQuery = `
		INSERT INTO conversations (
		  id,
		  team_id,
		  contact_id,
		  chatbot_script_id,
		  visitor_id,
		  status,
		  assignment_status,
		  channel,
		  guest_email,
		  metadata,
		  kind,
		  thread_ref,
		  ai_enabled
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		RETURNING *
	  `;

		const conversationValues = [
			conversationId,
			teamId,
			contactId,
			chatbotScriptId,
			visitorId,
			status ?? 'open',
			'none',
			channel,
			guestEmail,
			metadata ?? {},
			kind,
			threadRef,
			aiEnabled,
		];

		await pgClient.query(conversationQuery, conversationValues);
		const conversationMetaId = getUuidV7();
		const conversationMetaQuery = `
		INSERT INTO conversation_metadata (
		  id,
		  conversation_id,
		  ip_address,
		  user_agent,
		  browser,
		  os,
		  device_type,
		  country,
		  city,
		  timezone,
		  referrer_url,
		  utm_source,
		  utm_medium,
		  utm_campaign,
		  custom
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		RETURNING *
	  `;

		const conversationMetaValues = [
			conversationMetaId,
			conversationId,
			conversationMeta.ip_address ?? null,
			conversationMeta.user_agent ?? null,
			conversationMeta.browser ?? null,
			conversationMeta.os ?? null,
			conversationMeta.device_type ?? 'unknown',
			conversationMeta.country ?? null,
			conversationMeta.city ?? null,
			conversationMeta.timezone ?? null,
			conversationMeta.referrer_url ?? null,
			conversationMeta.utm_source ?? null,
			conversationMeta.utm_medium ?? null,
			conversationMeta.utm_campaign ?? null,
			conversationMeta.custom ?? {},
		];

		await pgClient.query(conversationMetaQuery, conversationMetaValues);
		await pgClient.query('COMMIT');
		log.info('conversation_created', { conversationId, conversationMetaId });
		return conversationId;
	} catch (error) {
		await pgClient.query('ROLLBACK');
		log.error('create_conversation_failed', { error });
		throw error;
	} finally {
		await pgClient.end();
	}
};

/**
 * Start the successor to a conversation that is closed for good.
 *
 * A resolved conversation is terminal (utils/conversation-lifecycle.ts), so a
 * customer who keeps typing gets a NEW conversation rather than reopening the
 * one the team already counted. Same person, same channel, fresh thread:
 *
 *   - contact_id / visitor_id / guest_email are carried over, so the business
 *     still sees one returning customer rather than an anonymous stranger;
 *   - chatbot_script_id and channel are carried over, so the new conversation
 *     is answered by the same agent on the same surface;
 *   - metadata carries ONLY the channel thread reference (so a provider thread
 *     keeps reconciling to the right conversation) plus a pointer back to the
 *     conversation this one replaces. Labels and any other per-conversation
 *     metadata belong to the closed conversation and are not inherited.
 *
 * Nothing is written to the resolved conversation itself — it stays exactly as
 * the team left it.
 */
export const createReplacementConversation = async (env: Env, previous: ConversationLookupRecord): Promise<string> => {
	const previousMetadata = (previous.metadata ?? {}) as Record<string, unknown>;
	const threadRef = previous.thread_ref ?? (typeof previousMetadata.threadRef === 'string' ? previousMetadata.threadRef : null);
	// Same browser, so the device context is still true — and this path has no
	// request to read a User-Agent from (it fires from the message pipeline, not
	// a widget page load). Copying it forward is what keeps the inbox from
	// showing a device on the first thread and nothing on its successor.
	const conversationMeta = await getConversationDeviceContext(env, previous.id);

	return await createConversation({
		env,
		visitorId: previous.visitor_id,
		teamId: previous.team_id,
		contactId: previous.contact_id,
		chatbotScriptId: previous.chatbot_script_id,
		status: 'open',
		guestEmail: previous.guest_email,
		metadata: {
			...(threadRef ? { threadRef } : {}),
			replacedConversationId: previous.id,
		},
		channel: previous.channel || 'web',
		conversationMeta,
		// A comment thread or story reaction stays one, and stays a person's to
		// answer: the successor must not turn into an AI-answered chat.
		kind: previous.kind ?? 'message',
		threadRef,
		aiEnabled: (previous.kind ?? 'message') === 'message',
	});
};

/**
 * The device/country columns of a conversation's metadata row, shaped for a new
 * conversation. Returns an empty bag when the row is missing or predates
 * device capture — never blocks the caller.
 */
async function getConversationDeviceContext(env: Env, conversationId: string): Promise<ConversationMetadataInput> {
	try {
		const { rows } = await queryPgRead<{
			user_agent: string | null;
			browser: string | null;
			os: string | null;
			device_type: string | null;
			country: string | null;
		}>(env, `SELECT user_agent, browser, os, device_type, country FROM conversation_metadata WHERE conversation_id = $1 LIMIT 1`, [
			conversationId,
		]);
		const row = rows[0];
		if (!row) return {};
		return {
			user_agent: row.user_agent ?? undefined,
			browser: row.browser ?? undefined,
			os: row.os ?? undefined,
			device_type: (row.device_type as ConversationMetadataInput['device_type']) ?? undefined,
			country: row.country ?? undefined,
		};
	} catch (error) {
		log.warn('read_previous_device_context_failed', { fn: 'getConversationDeviceContext', conversationId, error });
		return {};
	}
}

function groupMessages(rows: ConversationMessageRow[], env: Env): MessageWithAttachments[] {
	const map = new Map<string, MessageWithAttachments>();

	for (const row of rows) {
		if (!map.has(row.message_id)) {
			map.set(row.message_id, {
				conversation_id: row.conversation_id,
				id: row.message_id,
				content: row.content,
				sender_type: row.sender_type,
				created_at: row.created_at,
				message_attachments: [],
				// Only booking messages carry these; the widget renders the offered
				// slots as chips and needs them on a reloaded transcript too.
				...(row.booking_kind ? { booking_kind: row.booking_kind, metadata: row.metadata ?? {} } : {}),
			});
		}

		if (row.attachment_id) {
			const msg = map.get(row.message_id)!;
			const filePath = row.file_path?.replace(/^\/+/, '') ?? '';
			const file_path = (env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '') + `/${filePath}`;
			msg.message_attachments!.push({
				id: row.attachment_id,
				file_name: row.file_name!,
				mime_type: row.mime_type!,
				file_path: file_path,
			});
		}
	}

	return Array.from(map.values());
}

export type ConversationMessageRow = {
	booking_kind?: string | null;
	metadata?: Record<string, unknown> | null;
	conversation_id: string;
	message_id: string;
	content: string;
	attachment_id: string | null;
	file_name: string | null;
	mime_type: string | null;
	file_path: string | null;
	sender_type: string;
	created_at: string;
};

export type MessageWithAttachments = {
	conversation_id: string;
	id: string;
	content: string;
	sender_type: string;
	created_at: string;
	/** Present on booking messages only (messages.booking_kind / metadata.booking). */
	booking_kind?: string | null;
	metadata?: Record<string, unknown>;
	message_attachments: Array<{
		id: string;
		file_name: string;
		mime_type: string;
		file_path: string;
	}> | null;
};

export type FreshConversationRecord = {
	// conversations table
	id?: string; // generated by DB
	team_id: string;
	contact_id?: string | null;
	chatbot_script_id?: string | null;
	assigned_agent_id?: string | null;
	visitor_id: string;
	status?: string; // enum, defaults to 'open'
	assignment_status?: string; // enum, defaults to 'none'
	visibility?: string; // enum, defaults to 'public'
	channel: string;
	script_version?: number | null;
	created_at?: string;
	updated_at?: string | null;
	metadata?: Record<string, any>; // jsonb
	guest_email?: string | null;

	// conversation_metadata table
	ip_address?: string | null;
	user_agent?: string | null;
	browser?: string | null;
	os?: string | null;
	device_type: string;
	country?: string | null;
	city?: string | null;
	timezone?: string | null;
	referrer_url?: string | null;
	utm_source?: string | null;
	utm_medium?: string | null;
	utm_campaign?: string | null;
	custom?: Record<string, any>; // jsonb
	// messages table
	content: string;
	sender_type: string;
};

async function fetchConversationMessagesFromDO(
	env: Env,
	conversationId: string,
	teamId: string,

	limit: number,
	startAfter: Date | null,
): Promise<MessageWithAttachments[]> {
	if (!env.CHAT_ROOM) {
		return [];
	}

	const id = env.CHAT_ROOM.idFromName(conversationId);
	const room = env.CHAT_ROOM.get(id);
	const url = new URL(`https://chat.internal/chat/${conversationId}/messages`);
	url.searchParams.set('action', 'list_messages');
	url.searchParams.set('conversation_id', conversationId);
	url.searchParams.set('team_id', teamId);
	url.searchParams.set('limit', String(limit));
	if (startAfter) {
		url.searchParams.set('start_after', startAfter.toISOString());
	}

	try {
		const response = await room.fetch(url.toString(), { method: 'GET' });
		if (!response.ok) {
			return [];
		}
		const data = (await response.json()) as { messages?: MessageWithAttachments[] };
		return data.messages ?? [];
	} catch (error) {
		log.error('fetch_messages_from_do_failed', { error });
		return [];
	}
}

/**
 * Get conversation messages with DO fallback
 * @param conversationId - The conversation ID.
 * @param limit - The limit of messages to fetch.
 * @param startAfter - The start after date.
 * @param env - The environment.
 * @param teamId - The team ID.
 * @returns - The messages and the last message.
 */
export async function getConversationMessagesWithDoFallback({
	conversationId,
	limit,
	startAfter,
	env,
	teamId,
}: {
	conversationId: string;
	limit: number;
	startAfter: Date | null;
	env: Env;
	teamId: string;
}): Promise<{ messages: MessageWithAttachments[]; lastMessage: MessageWithAttachments | null }> {
	try {
		const doMessages = await fetchConversationMessagesFromDO(env, conversationId, teamId, limit, startAfter);
		if (doMessages.length === limit) {
			const lastMessage = doMessages.length === limit ? doMessages[doMessages.length - 1] : null;
			return { messages: doMessages, lastMessage };
		}
		const supabaseMessages = await getConversationMessages({ conversationId, limit, startAfter, env, teamId: teamId });
		return { messages: [...doMessages, ...supabaseMessages.messages], lastMessage: supabaseMessages.lastMessage };
	} catch (error) {
		log.error('fetch_messages_with_do_fallback_failed', { error });
		return await getConversationMessages({ conversationId, limit, startAfter, env, teamId });
	}
}

/** Public messages for a conversation, left-joined with attachments (newest first). */
/**
 * Get conversation messages
 * @param conversationId - The conversation ID.
 * @param limit - The limit of messages to fetch.
 * @param startAfter - The start after date.
 * @param env - The environment.
 * @param teamId - The team ID.
 * @returns - The messages and the last message.
 */
export async function getConversationMessages({
	conversationId,
	limit,
	startAfter,
	env,
	teamId,
}: {
	conversationId: string;
	limit: number;
	startAfter: Date | null; // last message created_at of the previous page
	env: Env;
	teamId: string;
}): Promise<{ messages: MessageWithAttachments[]; lastMessage: MessageWithAttachments | null }> {
	const params: unknown[] = [conversationId, startAfter ?? null, limit];
	const cteQuery = `
  WITH limited_messages AS (
    SELECT *
    FROM messages
    WHERE conversation_id = $1
      AND is_internal = false
      AND content IS NOT NULL
      AND ($2::timestamptz IS NULL OR created_at < $2)
    ORDER BY created_at DESC
    LIMIT $3
  )
`;

	const outerQuery = `SELECT 
    lm.conversation_id,
    lm.id AS message_id,       -- UUID PK
    lm.content,
    lm.sender_type,
    lm.created_at,
    lm.booking_kind,
    lm.metadata,
    ma.id AS attachment_id,
    ma.file_name,
    ma.mime_type,
    ma.file_path
FROM limited_messages lm
LEFT JOIN message_attachments ma
    ON ma.message_id = lm.id
ORDER BY lm.created_at DESC;`;
	try {
		const completeQuery = cteQuery + outerQuery;
		const result = await queryPgRead<ConversationMessageRow>(env, completeQuery, params);
		const messages = groupMessages(result.rows, env);
		const lastMessage = messages.length > 0 && messages.length === limit ? messages[messages.length - 1] : null;
		return { messages, lastMessage };
	} catch (error) {
		log.error('fetch_messages_failed', { error });
		return { messages: [], lastMessage: null };
	}
}

export const createFreshConversation = async (env: Env, conversation: FreshConversationRecord): Promise<string> => {
	const pgClient = createWritePgClient(env.HYPERDRIVE.connectionString);
	const conversationId = getUuidV7();
	try {
		await pgClient.connect();
		log.info('starting_transaction_to_create_conversation');
		await pgClient.query('BEGIN');
		// Insert into conversations
		log.info('inserting_into_conversations_table', {
			team_id: conversation.team_id,
			visitor_id: conversation.visitor_id,
		});
		const conversationQuery = `
        INSERT INTO conversations (
		  id,
          team_id,
          contact_id,
          chatbot_script_id,
          assigned_agent_id,
          visitor_id,
          status,
          assignment_status,
          visibility,
          channel,
          script_version,
          metadata,
          guest_email
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        RETURNING *
      `;
		const conversationValues = [
			conversationId,
			conversation.team_id,
			conversation.contact_id,
			conversation.chatbot_script_id,
			conversation.assigned_agent_id,
			conversation.visitor_id,
			conversation.status ?? 'open',
			conversation.assignment_status ?? 'none',
			conversation.visibility ?? 'public',
			conversation.channel,
			conversation.script_version,
			conversation.metadata ?? {},
			conversation.guest_email,
		];
		await pgClient.query(conversationQuery, conversationValues);
		const conversationMetaId = getUuidV7();
		log.info('inserted_conversation', { conversationId });
		// Insert into conversation_metadata
		log.info('inserting_into_conversation_metadata_table', { conversationId });
		const conversationMetaQuery = `
        INSERT INTO conversation_metadata (
          id,
          conversation_id,
          ip_address,
          user_agent,
          browser,
          os,
          device_type,
          country,
          city,
          timezone,
          referrer_url,
          utm_source,
          utm_medium,
          utm_campaign,
          custom
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      `;
		const conversationMetaValues = [
			conversationMetaId,
			conversationId,
			conversation.ip_address,
			conversation.user_agent,
			conversation.browser,
			conversation.os,
			conversation.device_type,
			conversation.country,
			conversation.city,
			conversation.timezone,
			conversation.referrer_url,
			conversation.utm_source,
			conversation.utm_medium,
			conversation.utm_campaign,
			conversation.custom ?? {},
		];
		await pgClient.query(conversationMetaQuery, conversationMetaValues);
		log.info('inserted_conversation_metadata', { conversationId, conversationMetaId });
		// Insert first message
		log.info('inserting_initial_message_for_conversation', { conversationId });
		const messageId = getUuidV7();
		const messageQuery = `
        INSERT INTO messages (
          id,
          conversation_id,          
          sender_type,
          content
        )
        VALUES ($1, $2, $3, $4)
        RETURNING *
      `;
		const messageValues = [messageId, conversationId, conversation.sender_type, conversation.content ?? 'Hello, how can I help you today?'];
		await pgClient.query(messageQuery, messageValues);
		log.info('inserted_initial_message', { conversationId, messageId });
		// Commit transaction
		await pgClient.query('COMMIT');
		log.info('conversation_created_successfully', { conversationId, messageId });
		return conversationId;
	} catch (error) {
		await pgClient.query('ROLLBACK');
		log.error('create_conversation_failed', { error });
		throw error;
	}
};
