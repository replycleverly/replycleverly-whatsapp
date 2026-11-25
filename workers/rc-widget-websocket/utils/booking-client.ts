import { RC_API_KEY_HEADER } from './rc-api-key';
import { createLogger } from './logger';

const log = createLogger('booking_client');

/**
 * The worker's side of chat booking: three calls to the dashboard.
 *
 * ── Why not query Postgres directly
 *
 * This worker already holds a read connection (utils/pg.ts), so computing
 * availability here would be entirely possible — and wrong. The booking rules
 * (which business may book, which people are bookable, minimum notice, booking
 * horizon, which slots the recurring hours minus exceptions minus existing
 * appointments actually leave) live in lib/booking on the dashboard side, and a
 * second implementation would drift from them.
 *
 * This repo already carries one such duplication with a "keep in sync" warning
 * (the agent-group routing matcher). When THAT drifts, a conversation reaches
 * the wrong pool. When a BOOKING rule drifts, a patient is given a time the
 * clinic will not honour. So: one rule, two transports.
 *
 * ── Failure is never silent here
 *
 * Every function returns a discriminated result rather than throwing, and the
 * caller is expected to fall back to the ordinary AI answer or to escalate. A
 * booking feature that quietly does nothing when the dashboard is unreachable
 * is worse than one that says "let me get somebody to help" — the customer at
 * least knows they were not served.
 */

/** Hard ceiling on a booking call. The customer is waiting on this turn. */
const BOOKING_TIMEOUT_MS = 8_000;

export type OfferedSlot = { startsAt: string; endsAt: string };

export type OfferedResource = {
	resourceId: string;
	displayName: string;
	specialty: string | null;
	timezone: string;
	slots: OfferedSlot[];
};

export type SlotsResult =
	| { ok: true; resources: OfferedResource[] }
	/** A normal conversational outcome: no times, booking off, nobody matching. */
	| { ok: false; reason: string; code: string }
	/** The call itself failed. Distinct because the caller should ESCALATE. */
	| { ok: false; reason: string; code: 'unreachable'; unreachable: true };

export type HoldResult =
	| {
			ok: true;
			appointmentId: string;
			startsAt: string;
			endsAt: string;
			timezone: string;
			resourceName: string;
			holdExpiresAt: string;
	  }
	| { ok: false; reason: string; code: string };

export type ConfirmResult = { ok: true } | { ok: false; reason: string; code: string };

/** What the customer is told when the dashboard cannot be reached at all. */
const UNREACHABLE_REASON =
	"I can't check appointment times right now. Let me get someone to help you with that.";

/** Slots this business can offer. Read-only. */
export async function fetchSlots(
	env: Env,
	input: {
		teamId: string;
		specialty?: string | null;
		resourceId?: string | null;
		/** One day only: `{ weekday }` (0 = Sunday) or `{ dayOffset }` (0 = today), resolved in the clinic's zone. */
		requestedDay?: { weekday?: number; dayOffset?: number; weekOffset?: number } | null;
	},
): Promise<SlotsResult> {
	const response = await call<{ ok: boolean; resources?: OfferedResource[]; reason?: string; code?: string }>(
		env,
		'slots',
		// Ask for the endpoint's maximum per person: the flow pages through what it
		// has already shown, so a short list here means "no other times" too soon.
		{
			teamId: input.teamId,
			specialty: input.specialty ?? null,
			resourceId: input.resourceId ?? null,
			limit: 10,
			requestedDay: input.requestedDay ?? null,
		},
	);

	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable', unreachable: true };
	}
	if (!response.ok) {
		return { ok: false, reason: response.reason ?? UNREACHABLE_REASON, code: response.code ?? 'unavailable' };
	}

	return { ok: true, resources: response.resources ?? [] };
}

/**
 * Take a slot off the market while the customer confirms.
 *
 * `startsAt` MUST be an instant that came back from fetchSlots. The dashboard
 * re-derives the grid and refuses anything else, which is what stops a time the
 * model composed from ever becoming a hold — the customer says "21 September
 * evening, 3 o'clock" and nothing anywhere has to turn that back into an
 * instant.
 */
export async function holdSlot(
	env: Env,
	input: { teamId: string; resourceId: string; startsAt: string; conversationId?: string | null; contactId?: string | null },
): Promise<HoldResult> {
	const response = await call<HoldResult>(env, 'hold', input);
	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable' };
	}
	return response;
}

/** Promote a hold to a real appointment, or hand the slot back. */
export async function confirmBooking(
	env: Env,
	input: {
		teamId: string;
		appointmentId: string;
		patientName?: string | null;
		patientEmail?: string | null;
		patientPhone?: string | null;
		contactId?: string | null;
		release?: boolean;
	},
): Promise<ConfirmResult> {
	const response = await call<ConfirmResult>(env, 'confirm', input);
	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable' };
	}
	return response;
}

/**
 * One POST to /api/internal/booking/<path>.
 *
 * Returns null for anything that is not a well-formed reply — unset config,
 * transport failure, non-2xx, unparseable body. Null means "this call did not
 * happen", which every caller turns into an escalation rather than into a
 * guess about availability.
 */
async function call<T>(env: Env, path: string, body: Record<string, unknown>): Promise<T | null> {
	const baseUrl = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
	const apiKey = env.RC_API_KEY?.trim();

	if (!baseUrl) {
		log.warn('app_base_url_not_configured', { fn: 'call', path });
		return null;
	}
	if (!apiKey) {
		log.warn('rc_api_key_not_configured', { fn: 'call', path });
		return null;
	}

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		[RC_API_KEY_HEADER]: apiKey,
	};

	// Vercel Deployment Protection bypass (staging/preview only), matching
	// utils/agent-wait-timeout.ts — without it every staging call is a 401 that
	// looks exactly like a misconfigured key.
	const bypass = env.VERCEL_PROTECTION_BYPASS?.trim();
	if (bypass) {
		headers['x-vercel-protection-bypass'] = bypass;
		headers['x-vercel-set-bypass-cookie'] = 'false';
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), BOOKING_TIMEOUT_MS);
	const startedAt = Date.now();

	try {
		const response = await fetch(`${baseUrl}/api/internal/booking/${path}`, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: controller.signal,
		});

		const durationMs = Date.now() - startedAt;

		if (!response.ok) {
			log.error('booking_call_failed', {
				fn: 'call',
				path,
				status: 'error',
				httpStatus: response.status,
				durationMs,
				body: await response.text().catch(() => ''),
			});
			return null;
		}

		const payload = (await response.json().catch(() => null)) as T | null;
		if (!payload) {
			log.error('booking_call_unparseable', { fn: 'call', path, status: 'error', durationMs });
			return null;
		}

		log.info('booking_call_completed', { fn: 'call', path, status: 'success', durationMs });
		return payload;
	} catch (error) {
		log.error('booking_call_threw', {
			fn: 'call',
			path,
			status: 'error',
			durationMs: Date.now() - startedAt,
			error,
		});
		return null;
	} finally {
		clearTimeout(timeout);
	}
}

/* ─────────────────────────── Existing bookings ─────────────────────────── */

export type CustomerAppointment = {
	appointmentId: string;
	resourceId: string;
	resourceName: string;
	specialty: string | null;
	timezone: string;
	startsAt: string;
	endsAt: string;
	status: 'hold' | 'confirmed';
	patientName: string | null;
};

export type LookupResult =
	| { ok: true; appointments: CustomerAppointment[] }
	| { ok: false; reason: string; code: 'unreachable'; unreachable: true };

/** The customer's live, upcoming bookings, by whatever identity we hold. */
export async function lookupAppointments(
	env: Env,
	input: { teamId: string; contactId?: string | null; visitorId?: string | null; phone?: string | null; email?: string | null },
): Promise<LookupResult> {
	const response = await call<{ ok: boolean; appointments?: CustomerAppointment[] }>(env, 'lookup', input);
	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable', unreachable: true };
	}
	return { ok: true, appointments: response.appointments ?? [] };
}

export type CancelResult = { ok: true } | { ok: false; reason: string; code: string };

export async function cancelAppointment(env: Env, input: { teamId: string; appointmentId: string }): Promise<CancelResult> {
	const response = await call<CancelResult>(env, 'cancel', input);
	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable' };
	}
	return response;
}

export type RescheduleResult =
	| { ok: true; appointmentId: string; startsAt: string; endsAt: string; timezone: string; resourceName: string }
	| { ok: false; reason: string; code: string };

/** `startsAt` MUST have come from fetchSlots, as with holdSlot. */
export async function rescheduleAppointment(
	env: Env,
	input: { teamId: string; appointmentId: string; startsAt: string; conversationId?: string | null },
): Promise<RescheduleResult> {
	const response = await call<RescheduleResult>(env, 'reschedule', input);
	if (!response) {
		return { ok: false, reason: UNREACHABLE_REASON, code: 'unreachable' };
	}
	return response;
}
