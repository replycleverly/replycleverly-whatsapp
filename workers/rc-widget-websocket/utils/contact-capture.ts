import type { SupabaseClient } from '@supabase/supabase-js';

import type { KnownCustomerDetails } from './gemini/gemini-templates';
import type { ConversationLookupRecord } from '../lib/types/supabase.types';
import { getUuidV7 } from './keys';
import { getConversationById } from './supabase';
import { createLogger } from './logger';
import { extractVoicedContactDetails, extractVolunteeredContactDetails, type ExtractedContactDetails } from './contact-extraction';

// The pure text→details extraction moved to contact-extraction.ts so the voice
// channel and its tests can use it without the Supabase layer. Re-exported here
// because every existing caller imports it from this module.
export { extractVolunteeredContactDetails, extractVoicedContactDetails, fieldsRequestedIn } from './contact-extraction';
export type { ExtractedContactDetails, ContactField } from './contact-extraction';

const log = createLogger('contact_capture');

/**
 * Contact-details plumbing for the data-collection feature (mirrors the
 * dashboard engine's known-contact load + volunteered-detail capture that lived
 * in lib/ai/answer-engine.ts + lib/ai/escalation-intake.ts).
 *
 * - `loadKnownCustomerDetails` feeds the "already on file — never re-ask"
 *   prompt section before each AI reply.
 * - `captureContactDetailsFromMessage` persists details the customer volunteers
 *   in chat onto the conversation's contact record so they surface as leads.
 * - `captureVoicedContactDetailsFromTurn` is the same thing for a spoken turn of
 *   a live voice call, which reaches the worker through routes/voice-recording.ts
 *   rather than through the ChatRoom DO.
 */

/** True when there is anything at all worth a write. */
function hasAnyDetail(details: ExtractedContactDetails): boolean {
	return Boolean(details.name || details.email || details.phone || (details.extra && Object.keys(details.extra).length > 0));
}

/**
 * Load the conversation's contact record as prompt-ready known details.
 *
 * Writes when the conversation has no contact yet and the visitor turns out to
 * be a returning one — see linkContactFromVisitorHistory. Doing the reunion
 * HERE rather than in a later step is what makes the very first reply of a new
 * conversation already know the customer; deferred, the AI would re-ask once
 * and only recognise them from the second message on.
 */
export async function loadKnownCustomerDetails(supabase: SupabaseClient, conversationId: string): Promise<KnownCustomerDetails | null> {
	const conversation = await getConversationById(supabase, conversationId);
	if (!conversation) return null;

	const contactId = conversation.contact_id ?? (await linkContactFromVisitorHistory(supabase, conversation));
	if (!contactId) return null;

	const { data, error } = await supabase
		.from('contacts')
		.select('name, email, phone, metadata')
		.eq('id', contactId)
		.maybeSingle();
	if (error) {
		log.error('load_contact_details_failed', { error });
		return null;
	}
	if (!data) return null;

	// Custom-field answers live under contacts.metadata.collected (string map).
	const metadata = data.metadata as Record<string, unknown> | null;
	const collectedRaw = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.collected : null;
	let extra: Record<string, string> | null = null;
	if (collectedRaw && typeof collectedRaw === 'object' && !Array.isArray(collectedRaw)) {
		extra = {};
		for (const [key, value] of Object.entries(collectedRaw as Record<string, unknown>)) {
			if (typeof value === 'string' && value.trim()) extra[key] = value.trim();
		}
	}

	return {
		name: typeof data.name === 'string' ? data.name : null,
		email: typeof data.email === 'string' ? data.email : null,
		phone: typeof data.phone === 'string' ? data.phone : null,
		extra,
	};
}

/**
 * Validate/normalise contact details that came from an untrusted source (a
 * model's structured output). Email and phone must pass the same high-precision
 * patterns used for regex capture — a value that fails is dropped, never stored.
 * The name is trimmed and length/word-capped. Any field that does not survive
 * validation is omitted, so a hallucinated value cannot reach the contact record.
 */
export function sanitizeExtractedContactDetails(raw: unknown): ExtractedContactDetails {
	const out: ExtractedContactDetails = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	const r = raw as Record<string, unknown>;
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

	const email = str(r.email);
	if (email && /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(email)) out.email = email;

	const phone = str(r.phone);
	if (phone) {
		const digits = phone.replace(/[^\d+]/g, '');
		if (digits.replace(/\D/g, '').length >= 7) out.phone = digits;
	}

	const name = str(r.name);
	// A name is at most a few words; reject anything that looks like a sentence.
	if (name && name.length <= 100 && name.split(/\s+/).length <= 6) out.name = name;

	return out;
}

/**
 * Merge custom-field answers into the contact's metadata under `collected`,
 * fill-missing only. Returns the full metadata object to write, or null when
 * every key is already on file (nothing to update).
 */
function mergeMissingCollected(metadata: unknown, extra: Record<string, string> | undefined): Record<string, unknown> | null {
	if (!extra || Object.keys(extra).length === 0) return null;
	const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
	const base: Record<string, unknown> = isPlainObject(metadata) ? { ...metadata } : {};
	const collected: Record<string, unknown> = isPlainObject(base.collected) ? { ...base.collected } : {};
	let changed = false;
	for (const [key, value] of Object.entries(extra)) {
		const existing = collected[key];
		if (typeof existing === 'string' && existing.trim()) continue;
		collected[key] = value;
		changed = true;
	}
	if (!changed) return null;
	base.collected = collected;
	return base;
}

/**
 * Validate the model's custom-field answers against the keys we actually put in
 * its output schema. An unknown key, a non-string value, or a suspiciously long
 * answer is dropped — nothing hallucinated reaches contacts.metadata.collected.
 * Returns undefined when nothing survives, so callers can skip the write.
 */
export function sanitizeCollectedCustomFields(raw: unknown, allowedKeys: string[]): Record<string, string> | undefined {
	if (allowedKeys.length === 0) return undefined;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
	const allowed = new Set(allowedKeys);
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!allowed.has(key)) continue;
		if (typeof value !== 'string') continue;
		const trimmed = value.trim();
		// A field answer is a short value, never a paragraph the model drifted into.
		if (!trimmed || trimmed.length > 200) continue;
		out[key] = trimmed;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** Fill-missing patch onto an existing contact row — never overwrites a value. */
async function fillMissingContactFields(supabase: SupabaseClient, contactId: string, details: ExtractedContactDetails): Promise<void> {
	const { data: current, error: readError } = await supabase
		.from('contacts')
		.select('name, email, phone, metadata')
		.eq('id', contactId)
		.maybeSingle();
	if (readError || !current) {
		if (readError) log.error('read_contact_failed', { error: readError });
		return;
	}
	const patch: Record<string, unknown> = {};
	if (details.name && !current.name?.trim()) patch.name = details.name;
	if (details.email && !current.email?.trim()) patch.email = details.email;
	if (details.phone && !current.phone?.trim()) patch.phone = details.phone;
	const metadata = mergeMissingCollected(current.metadata, details.extra);
	if (metadata) patch.metadata = metadata;
	if (Object.keys(patch).length === 0) return;
	const { error: updateError } = await supabase.from('contacts').update(patch).eq('id', contactId);
	if (updateError) log.error('update_contact_failed', { error: updateError });
}

/**
 * The contact this browser was linked to in an EARLIER conversation.
 *
 * conversations.visitor_id is the widget's own persistent per-browser id, and
 * it is the only thread tying an anonymous returning visitor to the contact
 * they built up last time: a new conversation starts with contact_id NULL, so
 * without this the "already on file" prompt section is empty and the AI asks
 * for name/email/phone from scratch every visit. Worse, a customer who then
 * gives only a phone number gets a DUPLICATE contact row — the email lookup
 * above cannot match them, and there is no unique index on phone.
 *
 * Deliberately ranked BELOW the email match: an email the customer typed this
 * turn is a stronger claim about who they are than the browser they typed it
 * in. That ordering is also what limits the shared-device failure mode — two
 * people on one browser stay separate as soon as either supplies an email.
 * Anyone who never gives one is still merged, which is the accepted trade in
 * every widget that treats an anonymous visitor id as identity, but it IS a
 * trade: on a kiosk or a shared family machine the second visitor inherits the
 * first one's details.
 *
 * No time bound on purpose — a returning customer is a returning customer.
 * Add one here if the product ever wants anonymous recognition to expire.
 */
async function findContactIdByVisitorHistory(
	supabase: SupabaseClient,
	conversation: Pick<ConversationLookupRecord, 'id' | 'team_id' | 'visitor_id'>,
): Promise<string | null> {
	const visitorId = conversation.visitor_id?.trim();
	if (!visitorId) return null;

	const { data, error } = await supabase
		.from('conversations')
		.select('contact_id')
		.eq('team_id', conversation.team_id)
		.eq('visitor_id', visitorId)
		.neq('id', conversation.id)
		.not('contact_id', 'is', null)
		.order('created_at', { ascending: false })
		.limit(1)
		.maybeSingle();
	if (error) {
		log.error('lookup_contact_by_visitor_history_failed', { error });
		return null;
	}
	const contactId = typeof data?.contact_id === 'string' ? data.contact_id : null;
	if (!contactId) return null;

	// The conversation row keeps pointing at a contact the team has since
	// deleted, so re-attaching it blind would resurrect erased PII.
	const { data: contact, error: contactError } = await supabase
		.from('contacts')
		.select('id')
		.eq('id', contactId)
		.eq('is_deleted', false)
		.maybeSingle();
	if (contactError) {
		log.error('verify_visitor_history_contact_failed', { error: contactError });
		return null;
	}
	return typeof contact?.id === 'string' ? contact.id : null;
}

/**
 * Reunite a contact-less conversation with the contact this browser used
 * before, attaching it. Returns the contact id, or null when the visitor is
 * genuinely new. Safe to call on every turn: it no-ops once attached, because
 * callers only reach it while contact_id is NULL.
 */
export async function linkContactFromVisitorHistory(
	supabase: SupabaseClient,
	conversation: Pick<ConversationLookupRecord, 'id' | 'team_id' | 'visitor_id'>,
): Promise<string | null> {
	const contactId = await findContactIdByVisitorHistory(supabase, conversation);
	if (!contactId) return null;
	await attachContactToConversation(supabase, conversation.id, contactId);
	log.info('contact_reunited_from_visitor_history', { conversationId: conversation.id, contactId });
	return contactId;
}

/** The team's live contact for this email — the row uq_contacts_team_email covers. */
async function findContactIdByEmail(supabase: SupabaseClient, teamId: string, email: string): Promise<string | null> {
	const { data, error } = await supabase
		.from('contacts')
		.select('id')
		.eq('team_id', teamId)
		.eq('email', email)
		.eq('is_deleted', false)
		.maybeSingle();
	if (error) {
		log.error('lookup_contact_by_email_failed', { error });
		return null;
	}
	return typeof data?.id === 'string' ? data.id : null;
}

async function attachContactToConversation(supabase: SupabaseClient, conversationId: string, contactId: string): Promise<void> {
	const { error } = await supabase.from('conversations').update({ contact_id: contactId }).eq('id', conversationId);
	if (error) log.error('attach_contact_to_conversation_failed', { error });
}

/**
 * Persist contact details onto the conversation's contact record. Fill-missing
 * only — an existing value is never overwritten. Attaches the team's existing
 * contact for that email when there is one, otherwise creates and attaches a
 * new row. All failures are logged and swallowed so the chat flow is never
 * blocked. Shared by every capture source (regex, the intent engine, and the
 * answer-model fallback).
 */
export async function persistContactDetails(
	supabase: SupabaseClient,
	input: {
		conversationId: string;
		teamId: string;
		details: ExtractedContactDetails;
		/** Called once, with the new contact's id, only when THIS call inserted the contact row. */
		onCreated?: (contactId: string) => void;
	},
): Promise<void> {
	try {
		const details = input.details;
		if (!hasAnyDetail(details)) return;

		const conversation = await getConversationById(supabase, input.conversationId);
		if (!conversation) return;
		if (conversation.team_id !== input.teamId) {
			log.error('conversation_team_mismatch_skipping_capture');
			return;
		}

		if (conversation.contact_id) {
			await fillMissingContactFields(supabase, conversation.contact_id, details);
			return;
		}

		// A returning customer normally already HAS a contact row for this team, so
		// reuse it rather than inserting a duplicate the unique index rejects —
		// a failed insert leaves the conversation contact-less, which wipes out the
		// "already on file" prompt section and makes the AI re-ask every turn.
		if (details.email) {
			const existingId = await findContactIdByEmail(supabase, input.teamId, details.email);
			if (existingId) {
				await attachContactToConversation(supabase, input.conversationId, existingId);
				await fillMissingContactFields(supabase, existingId, details);
				return;
			}
		}

		// Same browser as an earlier conversation ⇒ same person. Checked after the
		// email match (which is the stronger signal) and before the insert, so a
		// returning visitor who volunteers only a name or a phone lands on their
		// existing record instead of spawning a duplicate no lookup can find.
		const visitorContactId = await findContactIdByVisitorHistory(supabase, conversation);
		if (visitorContactId) {
			await attachContactToConversation(supabase, input.conversationId, visitorContactId);
			await fillMissingContactFields(supabase, visitorContactId, details);
			return;
		}

		const { data: inserted, error: insertError } = await supabase
			.from('contacts')
			.insert({
				id: getUuidV7(),
				team_id: input.teamId,
				name: details.name ?? null,
				email: details.email ?? null,
				phone: details.phone ?? null,
				metadata: mergeMissingCollected(null, details.extra) ?? {},
			})
			.select('id')
			.single();
		if (insertError || !inserted?.id) {
			// Two capture sources run per turn (intent engine + answer model), so both
			// can miss the lookup above and race the insert; the loser still attaches.
			if (insertError?.code === '23505' && details.email) {
				const racedId = await findContactIdByEmail(supabase, input.teamId, details.email);
				if (racedId) {
					await attachContactToConversation(supabase, input.conversationId, racedId);
					await fillMissingContactFields(supabase, racedId, details);
					return;
				}
			}
			log.error('insert_contact_failed', { error: insertError });
			return;
		}
		await attachContactToConversation(supabase, input.conversationId, inserted.id);
		input.onCreated?.(inserted.id);
	} catch (error) {
		log.error('unexpected_capture_failure', { error });
	}
}

/**
 * Regex-based capture from a raw customer message — the always-on backstop that
 * runs on every message. Delegates persistence to persistContactDetails.
 */
export async function captureContactDetailsFromMessage(
	supabase: SupabaseClient,
	input: { conversationId: string; teamId: string; message: string },
): Promise<void> {
	const details = extractVolunteeredContactDetails(input.message);
	await persistContactDetails(supabase, { conversationId: input.conversationId, teamId: input.teamId, details });
}

/**
 * Capture from one spoken turn of a live voice call.
 *
 * `question` is the assistant's previous spoken turn — the question this answer
 * replies to. The browser is the only place that pairing exists (audio streams
 * straight to Gemini, so the worker never sees the exchange), so it is sent with
 * the turn; when absent this still runs, just without the question context.
 */
export async function captureVoicedContactDetailsFromTurn(
	supabase: SupabaseClient,
	input: { conversationId: string; teamId: string; answer: string; question?: string | null },
): Promise<void> {
	const details = extractVoicedContactDetails(input.answer, input.question);
	await persistContactDetails(supabase, { conversationId: input.conversationId, teamId: input.teamId, details });
}
