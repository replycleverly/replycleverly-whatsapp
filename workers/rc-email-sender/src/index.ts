/**
 * Staff-notification email sender.
 *
 * Dashboard → POST /send → Cloudflare Email Service binding. Exists so the
 * dashboard (hosted on Vercel) never holds a Cloudflare account id or API token:
 * the binding is the credential, and only this worker has it.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, compared in constant time. The
 * worker refuses everything when the secret is unset. `GET /health` is the one
 * open route: it reports whether the secret and binding are configured.
 *
 * The sender is set by the worker (FROM_EMAIL, default notifications@mail.replycleverly.xyz,
 * and the binding is restricted to allowed addresses in wrangler.jsonc), so a caller
 * chooses recipients and content, never the From address. This is
 * for transactional staff mail, not a general relay: recipient count and body
 * sizes are capped.
 */

import { createLogger, startTimer } from './logger';

const log = createLogger('email_sender');

export interface Env {
	EMAIL: SendEmail;
	/** Bearer secret — must match the dashboard's CRON_SECRET. */
	CRON_SECRET: string;
	/** Optional sender address override. It must be listed in `allowed_sender_addresses` in wrangler.jsonc. */
	FROM_EMAIL?: string;
}

const DEFAULT_FROM_EMAIL = 'notifications@mail.replycleverly.com';
const FROM_NAME = 'ReplyCleverly';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 20;
const MAX_SUBJECT = 200;
const MAX_BODY = 100_000;
const MAX_ATTACHMENTS = 3;
// Email Service caps the whole message at 5 MiB; base64 text is what counts against it.
const MAX_ATTACHMENT_TOTAL = 4 * 1024 * 1024;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

interface Attachment {
	filename: string;
	type: string;
	content: string;
}

interface SendBody {
	to: string[];
	subject: string;
	html: string;
	text: string;
	replyTo?: string;
	attachments?: Attachment[];
}

function json(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' },
	});
}

/** Constant-time string compare (hash first so lengths don't leak). */
async function safeEqual(a: string, b: string): Promise<boolean> {
	const enc = new TextEncoder();
	const [ha, hb] = await Promise.all([
		crypto.subtle.digest('SHA-256', enc.encode(a)),
		crypto.subtle.digest('SHA-256', enc.encode(b)),
	]);
	const x = new Uint8Array(ha);
	const y = new Uint8Array(hb);
	let diff = 0;
	for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
	return diff === 0;
}

function base64ToBytes(b64: string): Uint8Array {
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes;
}

/** The incoming body with each attachment's base64 `content` replaced by its length. */
function redactForLog(raw: unknown): unknown {
	if (!raw || typeof raw !== 'object') return raw;
	const b = raw as Record<string, unknown>;
	if (!Array.isArray(b.attachments)) return b;
	return {
		...b,
		attachments: b.attachments.map((a) =>
			a && typeof a === 'object'
				? { ...a, content: `<${String((a as Record<string, unknown>).content ?? '').length} base64 chars>` }
				: a,
		),
	};
}

function parseBody(raw: unknown): SendBody | string {
	if (!raw || typeof raw !== 'object') return 'Body must be a JSON object.';
	const b = raw as Record<string, unknown>;
	if (!Array.isArray(b.to) || b.to.length === 0 || b.to.length > MAX_RECIPIENTS) {
		return `"to" must be 1-${MAX_RECIPIENTS} addresses.`;
	}
	if (!b.to.every((e) => typeof e === 'string' && EMAIL_RE.test(e) && e.length <= 254)) {
		return '"to" contains an invalid address.';
	}
	if (typeof b.subject !== 'string' || !b.subject.trim() || b.subject.length > MAX_SUBJECT) {
		return `"subject" must be 1-${MAX_SUBJECT} characters.`;
	}
	if (/[\r\n]/.test(b.subject)) return '"subject" must be a single line.';
	for (const k of ['html', 'text'] as const) {
		const v = b[k];
		if (typeof v !== 'string' || !v || v.length > MAX_BODY) {
			return `"${k}" must be 1-${MAX_BODY} characters.`;
		}
	}
	if (b.replyTo !== undefined && (typeof b.replyTo !== 'string' || !EMAIL_RE.test(b.replyTo))) {
		return '"replyTo" is not a valid address.';
	}
	let attachments: Attachment[] | undefined;
	if (b.attachments !== undefined) {
		if (!Array.isArray(b.attachments) || b.attachments.length > MAX_ATTACHMENTS) {
			return `"attachments" must be an array of at most ${MAX_ATTACHMENTS} files.`;
		}
		let total = 0;
		for (const a of b.attachments as Record<string, unknown>[]) {
			if (
				!a ||
				typeof a.filename !== 'string' ||
				!a.filename.trim() ||
				a.filename.length > 200 ||
				/[\r\n\\/]/.test(a.filename) ||
				typeof a.type !== 'string' ||
				!/^[\w.+-]+\/[\w.+-]+$/.test(a.type) ||
				typeof a.content !== 'string' ||
				!a.content ||
				!B64_RE.test(a.content)
			) {
				return '"attachments" contains an invalid file.';
			}
			total += a.content.length;
		}
		if (total > MAX_ATTACHMENT_TOTAL) return '"attachments" are too large.';
		attachments = (b.attachments as Attachment[]).map(({ filename, type, content }) => ({ filename, type, content }));
	}
	return {
		to: b.to as string[],
		subject: b.subject,
		html: b.html as string,
		text: b.text as string,
		...(b.replyTo ? { replyTo: b.replyTo as string } : {}),
		...(attachments?.length ? { attachments } : {}),
	};
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);

		// Unauthenticated liveness + config check. Sends nothing and reveals only
		// whether the secret and the email binding are present, never their values.
		if (url.pathname === '/health') {
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				return json({ error: 'Method not allowed.' }, 405);
			}
			const secretConfigured = Boolean(env.CRON_SECRET?.trim());
			const emailBinding = typeof env.EMAIL?.send === 'function';
			const ok = secretConfigured && emailBinding;
			return json({ ok, secretConfigured, emailBinding }, ok ? 200 : 503);
		}

		if (url.pathname !== '/send') return json({ error: 'Not found.' }, 404);
		if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

		const secret = env.CRON_SECRET?.trim();
		if (!secret) {
			log.error('secret_missing', { status: 'error' });
			return json({ error: 'Not configured.' }, 503);
		}
		const provided = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
		if (!provided || !(await safeEqual(provided, secret))) {
			log.warn('unauthorized', { status: 'skipped' });
			return json({ error: 'Unauthorized.' }, 401);
		}

		let raw: unknown;
		try {
			raw = await request.json();
		} catch {
			return json({ error: 'Body must be JSON.' }, 400);
		}
		// Only reached with a valid secret. Attachment content is base64 file data, so it is
		// logged as a size, never as the bytes.
		log.info('request_received', { status: 'success', body: redactForLog(raw) });
		const body = parseBody(raw);
		if (typeof body === 'string') {
			log.warn('invalid_body', { status: 'error', reason: body });
			return json({ error: body }, 400);
		}

		const elapsed = startTimer();
		try {
			const res = await env.EMAIL.send({
				to: body.to,
				from: { email: env.FROM_EMAIL?.trim() || DEFAULT_FROM_EMAIL, name: FROM_NAME },
				subject: body.subject,
				html: body.html,
				text: body.text,
				...(body.replyTo ? { replyTo: body.replyTo } : {}),
				...(body.attachments
					? {
							// Decode to bytes: a string `content` is not reliably treated as base64, and
							// sending the base64 text itself produces a corrupt file.
							attachments: body.attachments.map((a) => ({
								filename: a.filename,
								type: a.type,
								content: base64ToBytes(a.content),
								disposition: 'attachment' as const,
							})),
						}
					: {}),
			});
			// Recipients are not logged: they are personal data.
			log.info('email_sent', {
				status: 'success',
				recipientCount: body.to.length,
				attachmentCount: body.attachments?.length ?? 0,
				messageId: res.messageId,
				durationMs: elapsed(),
			});
			return json({ ok: true, messageId: res.messageId }, 200);
		} catch (error) {
			log.error('email_send_failed', {
				status: 'error',
				recipientCount: body.to.length,
				error,
				durationMs: elapsed(),
			});
			return json({ error: 'Send failed.' }, 502);
		}
	},
} satisfies ExportedHandler<Env>;
