import { queryPgRead, withWritePgClient } from './pg';
import { getUuidV7 } from './keys';
import { createLogger } from './logger';

const log = createLogger('identity');

/**
 * Visitor identity verification (the `setUser` flow).
 *
 * A tenant's backend computes HMAC-SHA256(userId || email, secret) with the
 * team's identity-verification secret and renders it into the page; the widget
 * sends it to POST /widget/set-user, which verifies the hash and binds the
 * verified identity to the conversation's contact. The secret lives in
 * Supabase Vault under `identity_<team_id>` (managed from the dashboard's
 * Settings → Integrations page).
 */

export type VerifiedIdentity = {
	userId: string | null;
	email: string | null;
	name: string | null;
	phone: string | null;
};

/** The team's identity-verification secret, or null when not configured. */
export async function getIdentityVerificationSecret(env: Env, teamId: string): Promise<string | null> {
	if (!teamId) return null;
	try {
		const result = await queryPgRead<{ decrypted_secret: string }>(
			env,
			`SELECT ds.decrypted_secret
			   FROM vault.decrypted_secrets ds
			  WHERE ds.name = 'identity_' || $1::text
			  LIMIT 1`,
			[teamId],
		);
		return result.rows[0]?.decrypted_secret ?? null;
	} catch (error) {
		log.error('read_identity_secret_failed', { teamId, error });
		return null;
	}
}

type IdRow = { id: string };

/**
 * Upsert the verified contact and attach it to the conversation.
 *
 * Match order: verified_user_id (this identity was linked before) → email →
 * phone. Merging into an existing contact by email is safe HERE — unlike the
 * self-reported pre-chat form — because the tenant's server vouched for the
 * identity via the HMAC. Runs on the write connection (read-after-write).
 */
export async function upsertVerifiedContact(
	env: Env,
	{
		teamId,
		conversationId,
		identity,
		onCreated,
	}: {
		teamId: string;
		conversationId: string;
		identity: VerifiedIdentity;
		/** Called once, with the new contact's id, only when this call inserted the contact row. */
		onCreated?: (contactId: string) => void;
	},
): Promise<string | null> {
	try {
		const { userId, email, phone, name } = identity;

		let contactId: string | null = null;
		let created = false;
		if (userId) {
			const found = await withWritePgClient<IdRow>(
				env,
				`SELECT id FROM contacts
				  WHERE team_id = $1 AND verified_user_id = $2 AND is_deleted = false
				  LIMIT 1`,
				[teamId, userId],
			);
			contactId = found.rows[0]?.id ?? null;
		}
		if (!contactId && email) {
			const found = await withWritePgClient<IdRow>(
				env,
				`SELECT id FROM contacts WHERE team_id = $1 AND email = $2 AND is_deleted = false LIMIT 1`,
				[teamId, email],
			);
			contactId = found.rows[0]?.id ?? null;
		}
		if (!contactId && phone) {
			const found = await withWritePgClient<IdRow>(
				env,
				`SELECT id FROM contacts WHERE team_id = $1 AND phone = $2 AND is_deleted = false LIMIT 1`,
				[teamId, phone],
			);
			contactId = found.rows[0]?.id ?? null;
		}

		if (contactId) {
			await withWritePgClient(
				env,
				`UPDATE contacts
				    SET name = COALESCE($2, name),
				        email = COALESCE($3, email),
				        phone = COALESCE($4, phone),
				        verified_user_id = COALESCE($5, verified_user_id),
				        identity_verified = true,
				        last_contacted_at = now(),
				        updated_at = now()
				  WHERE id = $1`,
				[contactId, name, email, phone, userId],
			);
		} else {
			const newId = getUuidV7();
			const inserted = await withWritePgClient<IdRow>(
				env,
				`INSERT INTO contacts (id, team_id, name, email, phone, verified_user_id, identity_verified, last_contacted_at)
				 VALUES ($1, $2, $3, $4, $5, $6, true, now())
				 RETURNING id`,
				[newId, teamId, name, email, phone, userId],
			);
			contactId = inserted.rows[0]?.id ?? null;
			created = contactId !== null;
		}
		if (!contactId) return null;

		// Attach to the conversation; the team check guards against a session
		// token from one team naming a conversation of another.
		await withWritePgClient(
			env,
			`UPDATE conversations SET contact_id = $2 WHERE id = $1 AND team_id = $3`,
			[conversationId, contactId, teamId],
		);

		// After the attach, so a webhook consumer that looks the conversation up sees the link.
		if (created) onCreated?.(contactId);
		return contactId;
	} catch (error) {
		log.error('upsert_verified_contact_failed', { teamId, conversationId, error });
		return null;
	}
}
