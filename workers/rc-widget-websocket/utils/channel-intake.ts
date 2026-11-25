import type { Client } from 'pg';
import { withPgTransaction, withWritePgClient } from './pg';
import { isAiAllowed } from './channel-surface';
import { getUuidV7 } from './keys';
import type { NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from './logger';

const log = createLogger('channel_intake');

/**
 * Channel-agnostic inbound intake for provider webhooks (WhatsApp, Instagram,
 * Facebook, SMS, ...): resolve the owning contact and conversation for a
 * NormalizedInbound so the message can be forwarded into the conversation's
 * ChatRoom Durable Object, which handles persistence, live dashboard frames,
 * assigned-agent routing, escalation, and the AI reply.
 *
 * All queries run on the write Hyperdrive connection: an inbound webhook may
 * retry within milliseconds, so contact/conversation reuse checks must see
 * rows written by the previous attempt (no replica lag).
 *
 * Providers also deliver the same event twice at once (Threads and Meta both do),
 * so two workers can look for a conversation at the same instant, find none, and
 * each create one. resolveChannelIntake therefore runs the contact and
 * conversation lookup-or-create in ONE transaction behind an advisory lock keyed
 * by team + channel + sender: the second delivery waits, then finds the first's
 * rows.
 */

export type ChannelIntakeResult = {
	teamId: string;
	conversationId: string;
	contactId: string | null;
	conversationCreated: boolean;
	/** True when this inbound message created a brand-new contact (a lead). */
	contactCreated: boolean;
};

type IdRow = { id: string };

/**
 * Resolve / upsert the contact: match by email, else phone, else by
 * external_user_id + channel (within this team). Stores external_user_id and
 * channel on the contact so future messages reconcile to the same row.
 */
async function upsertChannelContact(db: Client, teamId: string, inbound: NormalizedInbound): Promise<{ contactId: string | null; created: boolean }> {
	const email = inbound.from.email?.trim() || null;
	const phone = inbound.from.phone?.trim() || null;
	const name = inbound.from.name?.trim() || null;
	const externalUserId = inbound.from.externalUserId?.trim() || null;
	const channel = inbound.channel;

	let contactId: string | null = null;

	if (email) {
		const found = await db.query<IdRow>(
			`SELECT id FROM contacts WHERE team_id = $1 AND email = $2 AND is_deleted = false LIMIT 1`,
			[teamId, email],
		);
		contactId = found.rows[0]?.id ?? null;
	}
	if (!contactId && phone) {
		const found = await db.query<IdRow>(
			`SELECT id FROM contacts WHERE team_id = $1 AND phone = $2 AND is_deleted = false LIMIT 1`,
			[teamId, phone],
		);
		contactId = found.rows[0]?.id ?? null;
	}
	if (!contactId && externalUserId) {
		const found = await db.query<IdRow>(
			`SELECT id FROM contacts
			  WHERE team_id = $1
			    AND external_user_id = $2
			    AND channel = $3
			    AND is_deleted = false
			  LIMIT 1`,
			[teamId, externalUserId, channel],
		);
		contactId = found.rows[0]?.id ?? null;
	}

	if (contactId) {
		// Refresh known identity fields without clobbering existing values.
		await db.query(
			`UPDATE contacts
			    SET name = COALESCE($2, name),
			        email = COALESCE($3, email),
			        phone = COALESCE($4, phone),
			        channel = $5,
			        external_user_id = COALESCE($6, external_user_id),
			        last_contacted_at = now(),
			        updated_at = now()
			  WHERE id = $1`,
			[contactId, name, email, phone, channel, externalUserId],
		);
		return { contactId, created: false };
	}

	const newId = getUuidV7();
	const inserted = await db.query<IdRow>(
		`INSERT INTO contacts (id, team_id, name, email, phone, channel, external_user_id, last_contacted_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, now())
		 RETURNING id`,
		[newId, teamId, name, email, phone, channel, externalUserId],
	);
	const insertedId = inserted.rows[0]?.id ?? null;
	return { contactId: insertedId, created: insertedId !== null };
}

/**
 * Whether this team already has a named contact for a channel sender — when it
 * does, there is no need to look their name up again (utils/channel-ingest.ts).
 */
export async function hasNamedChannelContact(env: Env, teamId: string, channel: string, externalUserId: string): Promise<boolean> {
	const found = await withWritePgClient<IdRow>(
		env,
		`SELECT id FROM contacts
		  WHERE team_id = $1
		    AND channel = $2
		    AND external_user_id = $3
		    AND is_deleted = false
		    AND name IS NOT NULL
		    AND name <> ''
		  LIMIT 1`,
		[teamId, channel, externalUserId],
	);
	return found.rows.length > 0;
}

/**
 * The open conversation for this team + channel whose thread_ref
 * matches, or null. Exported for lookups that must never create one — a
 * message the business typed in the provider's own app only joins an existing
 * chat (routes/telegram-business-webhook.ts).
 */
export async function findOpenChannelConversation(env: Env, teamId: string, channel: string, threadRef: string): Promise<string | null> {
	const found = await withWritePgClient<IdRow>(env, OPEN_CONVERSATION_QUERY, [teamId, channel, threadRef]);
	return found.rows[0]?.id ?? null;
}

const OPEN_CONVERSATION_QUERY = `SELECT id FROM conversations
		  WHERE team_id = $1
		    AND channel = $2
		    AND status = 'open'
		    AND thread_ref = $3
		  ORDER BY created_at ASC
		  LIMIT 1`;

/**
 * Reuse the open conversation for this team + channel whose thread_ref
 * matches; otherwise create a fresh one owned by the channel contact.
 */
async function resolveOrCreateConversation(
	db: Client,
	{
		teamId,
		contactId,
		inbound,
		aiEnabled,
	}: {
		teamId: string;
		contactId: string | null;
		inbound: NormalizedInbound;
		aiEnabled: boolean;
	},
): Promise<{ conversationId: string; created: boolean }> {
	const threadRef = inbound.threadRef?.trim() || null;
	const externalUserId = inbound.from.externalUserId?.trim() || null;

	if (threadRef) {
		const existing = await db.query<IdRow>(OPEN_CONVERSATION_QUERY, [teamId, inbound.channel, threadRef]);
		if (existing.rows[0]) {
			return { conversationId: existing.rows[0].id, created: false };
		}
	}

	const conversationId = getUuidV7();
	// Comments and stories are not chats: `kind` is 'comment' / 'story' (otherwise
	// 'message'), which the dashboard lists under "Comments". Both are
	// answered by a person only (isAiAllowed). `metadata.post` is what they are
	// about.
	const surface = inbound.surface ?? null;
	// ON CONFLICT DO NOTHING (no target): the unique index on open threads
	// (uq_conversations_open_thread, on thread_ref) refuses a second open conversation for the
	// thread, which a racing writer outside this lock could still attempt. Then
	// the row that won is re-read below instead of failing the intake.
	const inserted = await db.query<IdRow>(
		`INSERT INTO conversations
		   (id, team_id, contact_id, visitor_id, status, assignment_status, channel, metadata, ai_enabled, kind, thread_ref)
		 VALUES ($1, $2, $3, $4, 'open', 'none', $5, $6::jsonb, $7, $8, $9)
		 ON CONFLICT DO NOTHING
		 RETURNING id`,
		[
			conversationId,
			teamId,
			contactId,
			externalUserId,
			inbound.channel,
			JSON.stringify(inbound.post ? { threadRef, post: inbound.post } : { threadRef }),
			aiEnabled,
			surface ?? 'message',
			threadRef,
		],
	);
	if (inserted.rows.length === 0 && threadRef) {
		const winner = await db.query<IdRow>(OPEN_CONVERSATION_QUERY, [teamId, inbound.channel, threadRef]);
		if (winner.rows[0]) {
			log.info('conversation_create_lost_race_reused', { conversationId: winner.rows[0].id, teamId, channel: inbound.channel });
			return { conversationId: winner.rows[0].id, created: false };
		}
	}
	log.info('conversation_created', { conversationId, teamId, channel: inbound.channel });
	return { conversationId, created: true };
}

/**
 * Resolve contact + conversation for one inbound channel message. Never
 * throws; returns null on any failure (the webhook route always answers 200).
 */
export async function resolveChannelIntake(env: Env, teamId: string, inbound: NormalizedInbound): Promise<ChannelIntakeResult | null> {
	try {
		// Whether the AI may answer is one central rule (utils/channel-surface.ts
		// isAiAllowed): never on a comment or a story, whatever the business's
		// settings say; always-on for an ordinary chat.
		const aiEnabled = isAiAllowed(inbound.surface ?? null);

		return await withPgTransaction(env, async (db) => {
			// Serialise concurrent deliveries for the same sender (see the header).
			// Transaction-scoped, so it is released by COMMIT / ROLLBACK.
			const sender = inbound.from.externalUserId || inbound.threadRef || inbound.from.email || inbound.from.phone || '';
			await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`intake:${teamId}:${inbound.channel}:${sender}`]);

			const { contactId, created: contactCreated } = await upsertChannelContact(db, teamId, inbound);
			const { conversationId, created } = await resolveOrCreateConversation(db, { teamId, contactId, inbound, aiEnabled });
			return { teamId, conversationId, contactId, conversationCreated: created, contactCreated };
		});
	} catch (error) {
		log.error('intake_failed', { teamId, channel: inbound.channel, error });
		return null;
	}
}

/**
 * Merge post details (permalink, caption, preview) into a conversation's
 * metadata.post. Used once, right after a comment conversation is created.
 */
export async function saveConversationPost(env: Env, conversationId: string, post: Record<string, unknown>): Promise<void> {
	await withWritePgClient(
		env,
		`UPDATE conversations
		    SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{post}', COALESCE(metadata->'post', '{}'::jsonb) || $2::jsonb)
		  WHERE id = $1`,
		[conversationId, JSON.stringify(post)],
	);
}

/**
 * Take the provider's message id into the idempotency ledger
 * (public.channel_inbound_events). True when this is the FIRST time the id is
 * seen — the caller goes on to ingest it; false when it was already taken, so a
 * redelivered webhook is dropped here, atomically, before it can create a second
 * message (or a second conversation). The primary key (channel,
 * external_message_id) decides a race between two simultaneous deliveries.
 *
 * Fails OPEN: if the ledger cannot be written (table missing, database blip) the
 * message is ingested anyway — a rare duplicate is better than a lost customer
 * message, and the chat room's own per-conversation check still applies.
 */
export async function claimInboundEvent(env: Env, teamId: string, channel: string, externalMessageId: string): Promise<boolean> {
	try {
		const claimed = await withWritePgClient<IdRow>(
			env,
			`INSERT INTO channel_inbound_events (channel, external_message_id, team_id)
			 VALUES ($1, $2, $3)
			 ON CONFLICT (channel, external_message_id) DO NOTHING
			 RETURNING external_message_id AS id`,
			[channel, externalMessageId, teamId],
		);
		return claimed.rows.length > 0;
	} catch (error) {
		log.warn('inbound_event_claim_failed_ingesting_anyway', { fn: 'claimInboundEvent', status: 'error', teamId, channel, error });
		return true;
	}
}

/** Give the id back when ingestion failed after it was claimed, so the provider's retry is not mistaken for a duplicate. */
export async function releaseInboundEvent(env: Env, channel: string, externalMessageId: string): Promise<void> {
	try {
		await withWritePgClient(env, `DELETE FROM channel_inbound_events WHERE channel = $1 AND external_message_id = $2`, [channel, externalMessageId]);
	} catch (error) {
		log.warn('inbound_event_release_failed', { fn: 'releaseInboundEvent', status: 'error', channel, error });
	}
}
