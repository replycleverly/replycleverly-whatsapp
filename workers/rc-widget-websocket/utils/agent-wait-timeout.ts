import { getUuidV7 } from './keys';
import { getTriggersAlertsConfig } from './triggers-alerts';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CreateSupportTicketInput, SendAgentWaitTimeoutEmailInput } from '../lib/types/agent.dispatcher.types';
import type { CreateSupportTicketResult } from '../lib/types/agent.dispatcher.types';
import { createLogger } from './logger';
import { queryPgRead } from './pg';

const log = createLogger('agent_wait_timeout');

/** Budget for the dashboard team-alert call; SMTP itself runs server-side. */
const TEAM_ALERT_TIMEOUT_MS = 5000;

/** Ticket statuses that still need someone — the terminal ones are RESOLVED/CLOSED. */
const OPEN_TICKET_STATUSES = ['OPEN', 'PENDING'] as const;

/**
 * The open ticket for a conversation, when one exists — whoever raised it (the
 * AI, the queue watchdog, or an agent by hand).
 *
 * A conversation has at most ONE open (OPEN/PENDING) ticket at a time; the
 * database enforces it with a partial unique index (tickets_one_open_per_conversation),
 * and this lookup is what lets every creation path reuse that ticket instead of
 * tripping the index. Every AI path can fire again on a later message — the
 * no-answer gates because custody never moves, the complaint and no-agents paths
 * because a handover that ended in 'timeout' is deliberately re-admitted to the
 * queue, the queue watchdog because an agent's Release re-enqueues the chat — so
 * without it a customer who merely acknowledges their ticket files another.
 * Once the team resolves or closes the open one, a later request opens a fresh
 * ticket as before.
 *
 * Fails OPEN (returns null on any error): the index is the real guarantee, and
 * createSupportTicket recovers from its conflict, so a lookup that cannot run
 * must never drop a ticket.
 *
 * Only matches rows whose `conversation_id` is set. A ticket that took the FK
 * fallback in createSupportTicket (conversation not yet in Postgres) carries the
 * id in metadata instead and is outside the rule — rare, and the alternative is a
 * conversation whose tickets are invisible to this check either way.
 */
export async function findOpenTicketForConversation(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<{ id: string; reference: string | null } | null> {
	try {
		const { data, error } = await supabase
			.from('tickets')
			.select('id, reference')
			.eq('conversation_id', conversationId)
			.eq('is_deleted', false)
			.in('status', OPEN_TICKET_STATUSES as unknown as string[])
			.order('created_at', { ascending: true })
			.limit(1)
			.maybeSingle();
		if (error) {
			log.error('find_open_ticket_failed', { conversationId, error });
			return null;
		}
		if (!data) return null;
		return { id: data.id as string, reference: (data.reference as string | null) ?? null };
	} catch (error) {
		log.error('find_open_ticket_threw', { conversationId, error });
		return null;
	}
}

/** Platform kill switch for ticket creation — app_config key, seeded `true`. */
const TICKETS_APP_CONFIG_KEY = 'tickets.enabled';

/**
 * May this business open a NEW ticket? Both switches must be on: the business's
 * own (`teams.is_tickets_enabled`) and the platform's (`app_config` row
 * `tickets.enabled`). Same rule as the dashboard's lib/tickets/eligibility.ts —
 * keep them in step.
 *
 * Fails OPEN on any read error, like every app_config switch: a ticket is the
 * durable record of a customer's request, so a database hiccup must never drop
 * one. A missing row or column value means ON.
 */
export async function isTicketCreationEnabled(supabase: SupabaseClient, env: Env, teamId: string): Promise<boolean> {
	try {
		const { data, error } = await supabase.from('teams').select('is_tickets_enabled').eq('id', teamId).maybeSingle();
		if (error) {
			log.warn('ticket_team_switch_read_failed_defaulting_on', { fn: 'isTicketCreationEnabled', teamId, error });
		} else if (data && data.is_tickets_enabled === false) {
			return false;
		}
	} catch (error) {
		log.warn('ticket_team_switch_read_threw_defaulting_on', { fn: 'isTicketCreationEnabled', teamId, error });
	}

	try {
		const result = await queryPgRead<{ value: unknown }>(env, `SELECT value FROM app_config WHERE key = $1 LIMIT 1`, [TICKETS_APP_CONFIG_KEY]);
		const row = result?.rows?.[0];
		return row ? row.value !== false : true;
	} catch (error) {
		log.warn('ticket_kill_switch_read_failed_defaulting_on', { fn: 'isTicketCreationEnabled', error });
		return true;
	}
}

/** Create a support ticket when no agent becomes available within the wait window.
 *
 * Writes to the dashboard's `tickets` table (single source of truth). The
 * human-friendly reference (e.g. TKT-01008) and the "created" timeline event
 * are produced by DB triggers (trg_tickets_set_reference /
 * trg_tickets_log_creation), so no ticket-number RPC call is needed here.
 *
 * Both notification side-effects honour the team's Customer Service →
 * Triggers & Alerts settings: the bell/Alerts row is written only when
 * `dashboardAlertsEnabled`, and the internal team email only when
 * `emailAlertsEnabled` with at least one recipient. Neither can fail the
 * ticket itself.
 *
 * @param supabase - The Supabase client.
 * @param env - Worker env (dashboard base URL + RC_API_KEY for the team alert).
 * @param input - The input.
 * @returns The result of the create support ticket operation.
 */
export async function createSupportTicket(
	supabase: SupabaseClient,
	env: Env,
	input: CreateSupportTicketInput,
): Promise<CreateSupportTicketResult> {
	// Ticket creation switched off (business or platform): no insert, no alert,
	// no email. Callers see `disabled` and keep the conversation with a person.
	if (!(await isTicketCreationEnabled(supabase, env, input.teamId))) {
		log.info('support_ticket_skipped_creation_disabled', {
			fn: 'createSupportTicket',
			teamId: input.teamId,
			conversationId: input.conversationId,
			source: input.source ?? null,
			status: 'skipped',
		});
		return { ok: false, error: 'Ticket creation is disabled', disabled: true };
	}

	// One open ticket per conversation, whoever raised it — see
	// findOpenTicketForConversation. Reusing it means no second insert, no second
	// alert row and no second email; the caller still replies to the customer.
	const existing = await findOpenTicketForConversation(supabase, input.conversationId);
	if (existing) {
		log.info('support_ticket_deduped', {
			fn: 'createSupportTicket',
			conversationId: input.conversationId,
			ticketId: existing.id,
			source: input.source ?? null,
			status: 'skipped',
		});
		return { ok: true, ticketId: existing.id, ticketNumber: existing.reference ?? existing.id, customerEmailed: false, deduped: true };
	}

	const id = getUuidV7();

	// triggerWords is what the dashboard's ticket detail reads for its "AI
	// Trigger" chip (readAiTrigger in lib/tickets/queries.ts) — only written when
	// the escalation actually came from configured keywords.
	const triggerWords = (input.triggerWords ?? []).filter((word) => typeof word === 'string' && word.trim().length > 0);

	// The dashboard's ticket list and drawer read the customer from
	// tickets.contact_id, so carry the conversation's contact across — without it
	// every widget ticket shows as "Unknown customer". A failed read still files
	// the ticket, just without the customer attached.
	const { data: convRow, error: convError } = await supabase
		.from('conversations')
		.select('contact_id')
		.eq('id', input.conversationId)
		.maybeSingle();
	if (convError) {
		log.warn('ticket_contact_lookup_failed', { fn: 'createSupportTicket', conversationId: input.conversationId, error: convError });
	}
	const contactId = (convRow?.contact_id as string | null | undefined) ?? null;

	const baseRow = {
		id, // UUIDv7, chronologically sorted, database can easily handle
		team_id: input.teamId,
		contact_id: contactId,
		subject: input.summary,
		description: input.reason ?? 'No agents available',
		status: 'OPEN',
		priority: 'HIGH',
		source: input.source ?? 'escalation_timeout',
		channel: 'web',
		metadata: {
			createdByWidget: true,
			guestEmail: input.guestEmail,
			...(triggerWords.length > 0 ? { triggerWords } : {}),
		},
	};

	let { data, error } = await supabase
		.from('tickets')
		.insert({ ...baseRow, conversation_id: input.conversationId })
		.select('id, reference')
		.single();

	// The tickets table has an FK on conversation_id; if the conversation row
	// is somehow not in Postgres yet, still create the ticket and keep the
	// conversation id in metadata instead of losing the ticket entirely.
	if (error?.code === '23503') {
		({ data, error } = await supabase
			.from('tickets')
			.insert({
				...baseRow,
				metadata: { ...baseRow.metadata, conversationId: input.conversationId },
			})
			.select('id, reference')
			.single());
	}

	// Lost a race: another path opened a ticket for this conversation between the
	// lookup above and this insert, and tickets_one_open_per_conversation refused
	// ours. Reuse theirs.
	if (error?.code === '23505') {
		const winner = await findOpenTicketForConversation(supabase, input.conversationId);
		if (winner) {
			log.info('support_ticket_deduped_on_conflict', { fn: 'createSupportTicket', conversationId: input.conversationId, ticketId: winner.id, status: 'skipped' });
			return { ok: true, ticketId: winner.id, ticketNumber: winner.reference ?? winner.id, customerEmailed: false, deduped: true };
		}
	}

	if (error || !data) {
		log.error('create_support_ticket_failed', { error });
		return { ok: false, error: error?.message ?? 'Failed to create ticket' };
	}

	const ticketId = data.id as string;
	const ticketNumber = (data.reference as string | null) ?? ticketId;

	// Owner's alert preferences (Customer Service → Triggers & Alerts). A failed
	// read falls back to defaults, so a config problem never silences alerts.
	const alertPrefs = await getTriggersAlertsConfig(supabase, input.teamId);

	// Dashboard notification (bell + Alerts page), matching the app's own
	// AI-escalation path. Best-effort: an alert failure must not fail the ticket.
	// alerts.id has no DB default (the app generates ids in JS), so supply one.
	if (alertPrefs.dashboardAlertsEnabled) {
		const { error: alertError } = await supabase.from('alerts').insert({
			id: getUuidV7(),
			team_id: input.teamId,
			type: 'TICKET_RAISED',
			severity: 'WARNING',
			title: `New ticket ${ticketNumber}: ${input.summary}`,
			body: input.reason ?? 'No agents available',
			conversation_id: input.conversationId,
			ticket_id: ticketId,
			metadata: { from: 'widget_escalation_timeout' },
		});
		if (alertError) {
			log.warn('ticket_created_but_alert_insert_failed', { error: alertError });
		}
	} else {
		log.info('dashboard_alerts_disabled_team_skipping_alert_row', { teamId: input.teamId });
	}

	// Ticket emails — the internal team alert AND the owner's "Ticket Created"
	// template for the customer. Both need the business's SMTP (nodemailer + the
	// Vault password), which only the dashboard can do, so post to its internal
	// endpoint and let it decide what to send from the stored config. Always
	// called: keeping every toggle/template check on one side avoids the two
	// copies drifting. Best-effort; the ticket is already committed.
	const notified = await requestTicketNotifications(env, { teamId: input.teamId, ticketId });

	log.info('support_ticket_created', { ticketNumber, ticketId, conversationId: input.conversationId, status: 'success' });
	return { ok: true, ticketId, ticketNumber, customerEmailed: notified.customerEmailed };
}

/** Ask the dashboard to send the ticket-raised emails (team alert + the
 *  customer's "Ticket Created" template).
 *
 * Only ids cross the wire: the dashboard re-reads the recipients, the toggles,
 * the templates and the SMTP settings from the DB, so this call cannot be used
 * to mail arbitrary content. Never throws — a missing base URL / API key, or an
 * error response, is logged and ignored.
 *
 * Preview/staging dashboards sit behind Vercel Deployment Protection, which
 * rejects this POST at the edge (401 "Protected deployment") before the route
 * runs. Setting VERCEL_PROTECTION_BYPASS to the project's Protection Bypass for
 * Automation secret sends the header that skips it; unset, nothing is sent,
 * which is what an unprotected production dashboard wants.
 *
 * @param env - Worker env (APP_BASE_URL + RC_API_KEY, optional bypass secret).
 * @param input - Team + ticket ids.
 * @returns Whether the customer received the templated confirmation, so the
 *   caller can skip its own hardcoded notice instead of double-emailing.
 */
async function requestTicketNotifications(
	env: Env,
	input: { teamId: string; ticketId: string },
): Promise<{ customerEmailed: boolean }> {
	const baseUrl = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
	const apiKey = env.RC_API_KEY?.trim();
	if (!baseUrl) {
		log.warn('app_base_url_not_configured_skipping_ticket_emails', { ticketId: input.ticketId });
		return { customerEmailed: false };
	}
	if (!apiKey) {
		log.warn('rc_api_key_not_configured_skipping_ticket_emails', { ticketId: input.ticketId });
		return { customerEmailed: false };
	}

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		'X-RC-API-KEY': apiKey,
	};

	// Vercel Deployment Protection bypass (staging/preview only — see above).
	// `x-vercel-set-bypass-cookie: false` keeps it a per-request bypass rather
	// than having Vercel hand back a session cookie the worker never reuses.
	const bypass = env.VERCEL_PROTECTION_BYPASS?.trim();
	if (bypass) {
		headers['x-vercel-protection-bypass'] = bypass;
		headers['x-vercel-set-bypass-cookie'] = 'false';
	}

	// Hard timeout: the collect-fallback path sends the customer's confirmation
	// AFTER this returns, so an unreachable dashboard must not stall the chat.
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), TEAM_ALERT_TIMEOUT_MS);

	try {
		const response = await fetch(`${baseUrl}/api/internal/ticket-alert`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ teamId: input.teamId, ticketId: input.ticketId }),
			signal: controller.signal,
		});

		if (!response.ok) {
			log.error('ticket_email_request_failed', { httpStatus: response.status, body: await response.text().catch(() => '') });
			return { customerEmailed: false };
		}

		const payload = (await response.json().catch(() => null)) as { customerEmailed?: unknown } | null;
		log.info('ticket_emails_requested', { ticketId: input.ticketId, payload });
		return { customerEmailed: payload?.customerEmailed === true };
	} catch (error) {
		log.error('ticket_email_request_threw', { ticketId: input.ticketId, error });
		return { customerEmailed: false };
	} finally {
		clearTimeout(timeout);
	}
}

type EmailDeliveryStatus = 'sent' | 'failed' | 'not_sent';

/** Record one outcome in the email delivery log (email_deliveries — see
 *  lib/email/deliveries.ts in the dashboard for the kinds and statuses).
 *  Best-effort: a log row is never worth failing an email. */
async function recordEmailDelivery(
	supabase: SupabaseClient,
	input: SendAgentWaitTimeoutEmailInput,
	subject: string,
	status: EmailDeliveryStatus,
	error: string | null,
): Promise<void> {
	const { error: insertError } = await supabase.from('email_deliveries').insert({
		id: getUuidV7(),
		team_id: input.teamId,
		provider: 'resend',
		kind: 'agent_wait_timeout',
		status,
		recipient: input.to.trim() || null,
		subject,
		error: error ? error.slice(0, 1000) : null,
		ticket_id: input.ticketId ?? null,
		conversation_id: input.conversationId,
	});
	if (insertError) {
		log.warn('email_delivery_insert_failed', {
			fn: 'recordEmailDelivery',
			conversationId: input.conversationId,
			teamId: input.teamId,
			error: insertError,
			status: 'error',
		});
	}
}

/** Notify the visitor by email that a support ticket was created after the agent wait window expired.
 *  Every call is recorded in email_deliveries with its outcome.
 *
 * @param supabase - The Supabase client (for the delivery log).
 * @param env - The environment.
 * @param input - The input.
 * @returns The result of the send agent wait timeout email operation.
 */
export async function sendAgentWaitTimeoutEmail(
	supabase: SupabaseClient,
	env: Env,
	input: SendAgentWaitTimeoutEmailInput,
): Promise<boolean> {
	const teamLabel = input.teamName?.trim() || 'Support';
	const subject = `${teamLabel}: we received your request`;

	const fromAddress = env.SUPPORT_EMAIL_FROM?.trim();
	if (!fromAddress) {
		log.warn('support_email_not_configured_skipping_timeout_email');
		await recordEmailDelivery(supabase, input, subject, 'not_sent', 'SUPPORT_EMAIL_FROM not configured');
		return false;
	}

	const apiKey = env.RESEND_API_KEY?.trim();
	if (!apiKey) {
		log.warn('resend_api_key_not_configured_skipping_timeout_email');
		await recordEmailDelivery(supabase, input, subject, 'not_sent', 'RESEND_API_KEY not configured');
		return false;
	}

	const text = [
		`Thank you for contacting ${teamLabel}.`,
		'',
		'Unfortunately no agents were available to join your chat in real time.',
		'A support ticket has been created and our team will contact you by email shortly.',
		input.ticketReference ? `Reference: ${input.ticketReference}` : null,
	]
		.filter(Boolean)
		.join('\n');

	try {
		const response = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${apiKey}`,
				'Content-Type': 'application/json',
				'User-Agent': 'rc-widget-websocket/1.0',
			},
			body: JSON.stringify({
				from: `${teamLabel} <${fromAddress}>`,
				to: [input.to],
				subject,
				text,
				html: text.replace(/\n/g, '<br>'),
			}),
		});

		if (!response.ok) {
			const body = await response.text();
			log.error('resend_api_error', { httpStatus: response.status, body });
			await recordEmailDelivery(supabase, input, subject, 'failed', `resend_http_${response.status}: ${body}`);
			return false;
		}
		log.info('successfully_sent_timeout_email_to', { to: input.to });
		await recordEmailDelivery(supabase, input, subject, 'sent', null);
		return true;
	} catch (error) {
		log.error('send_timeout_email_failed', { error });
		await recordEmailDelivery(supabase, input, subject, 'failed', error instanceof Error ? error.message : 'send failed');
		return false;
	}
}
