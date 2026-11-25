import { Context } from 'hono';
import { z } from 'zod';
import { extractSessionToken, verifySessionToken } from '../utils/tokens';
import { verifyHmacSha256Hex } from '../utils/hmac';
import { getIdentityVerificationSecret, upsertVerifiedContact } from '../utils/identity';
import { dispatchWebhookEventByTeam } from '../utils/webhook-dispatch';
import { createLogger } from '../utils/logger';

const log = createLogger('set_user');

/**
 * POST /widget/set-user — tenant-vouched visitor identity (Intercom-style
 * identity verification).
 *
 * The tenant's BACKEND computes `hash = HMAC-SHA256(userId || email, secret)`
 * with the team's identity-verification secret and renders it into the page;
 * the widget forwards it here together with the identity fields. A matching
 * hash proves the tenant's server vouches for this visitor, so the contact is
 * linked/created as verified and attached to the session's conversation.
 *
 * The widget middleware has already required a valid session token and an
 * enabled widget before this handler runs.
 */

const setUserSchema = z
	.object({
		userId: z.string().trim().min(1).max(128).optional(),
		email: z.email().max(254).optional(),
		name: z.string().trim().min(1).max(120).optional(),
		phone: z.string().trim().min(3).max(32).optional(),
		hash: z.string().regex(/^[0-9a-fA-F]{64}$/),
	})
	.refine((data) => Boolean(data.userId || data.email), {
		message: 'userId or email is required',
	});

export async function handleSetUser(c: Context) {
	try {
		const token = extractSessionToken(c.req);
		const session = await verifySessionToken(token ?? '', c.env.WIDGET_SESSION_SECRET as string);
		if (!session) {
			return c.json({ error: 'Unauthorized' }, 401);
		}

		const body = await c.req.json().catch(() => null);
		const parsed = setUserSchema.safeParse(body);
		if (!parsed.success) {
			log.warn('invalid_body', { issues: parsed.error.issues });
			return c.json({ error: 'Invalid setUser payload' }, 400);
		}

		if (!session.conversation_id) {
			// The conversation is created on the first message / form submit; the
			// widget retries setUser once it exists.
			return c.json({ error: 'no_conversation', message: 'Conversation not created yet' }, 409);
		}

		const secret = await getIdentityVerificationSecret(c.env as Env, session.team_id);
		if (!secret) {
			log.warn('identity_verification_not_configured_for_team', { team_id: session.team_id });
			return c.json({ error: 'not_configured', message: 'Identity verification is not configured for this team' }, 409);
		}

		// The HMAC is computed over userId when present, else email — the widget
		// docs/snippet pin this convention for tenant backends.
		const identifier = parsed.data.userId ?? parsed.data.email ?? '';
		const valid = await verifyHmacSha256Hex(secret, identifier, parsed.data.hash);
		if (!valid) {
			log.warn('invalid_identity_hash', { teamId: session.team_id });
			return c.json({ error: 'invalid_hash', message: 'Identity hash verification failed' }, 401);
		}

		const contactId = await upsertVerifiedContact(c.env as Env, {
			teamId: session.team_id,
			conversationId: session.conversation_id,
			identity: {
				userId: parsed.data.userId ?? null,
				email: parsed.data.email ?? null,
				name: parsed.data.name ?? null,
				phone: parsed.data.phone ?? null,
			},
			// A verified visitor the team has never seen is a new lead.
			onCreated: (newContactId) =>
				c.executionCtx.waitUntil(
					dispatchWebhookEventByTeam(c.env as Env, session.team_id, 'lead.created', {
						contactId: newContactId,
						conversationId: session.conversation_id,
						channel: 'web',
						name: parsed.data.name ?? null,
						email: parsed.data.email ?? null,
						phone: parsed.data.phone ?? null,
					}),
				),
		});
		if (!contactId) {
			return c.json({ error: 'Failed to link contact' }, 500);
		}

		log.info('verified_identity_linked', {
			teamId: session.team_id,
			conversationId: session.conversation_id,
			contactId,
		});
		return c.json({ ok: true, contact_id: contactId, verified: true }, 200);
	} catch (error) {
		log.error('error', { error });
		return c.json({ error: 'Internal server error' }, 500);
	}
}
