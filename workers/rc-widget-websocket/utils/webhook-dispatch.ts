import { queryPgRead } from './pg';
import { getUuidV7 } from './keys';
import { createLogger } from './logger';

const log = createLogger('webhook_dispatch');

/**
 * Outbound customer-webhook dispatch from the worker — the channel-webhook
 * counterpart of lib/integrations/dispatch.ts in the Next.js app.
 *
 * One queue message per subscribed webhook, published on the WEBHOOK_QUEUE
 * producer binding (queue "rc-webhooks"). The rc-webhook-consumer Worker does
 * the delivery: it resolves the URL + Vault signing secret, signs the
 * pre-serialized body (HMAC-SHA256 → X-RC-Signature), POSTs, records
 * last_status, and retries with exponential backoff.
 *
 * Fire-and-forget: never throws, so webhook fan-out can never break message
 * intake. When the queue binding is absent (local dev without the queue),
 * events are dropped with a warning.
 */

/** Mirrors WebhookDeliveryJob in the consumer and lib/integrations/delivery.ts. */
type DeliveryJob = {
	webhookId: string;
	teamId: string;
	event: string;
	/** Stable per event — the `id` in the body and the X-RC-Event-Id header. */
	eventId: string;
	/** Pre-serialized JSON payload — signed as-is so retries sign identically. */
	body: string;
};

type WebhookRow = { id: string; events: string };

/**
 * Deliver `event` to every active webhook owned by `teamId`. Webhooks are
 * team-scoped, so an event only reaches the team it happened in.
 * Payload shape matches the app dispatcher: { id, event, teamId, data, sentAt }
 * — `id` is minted once per event and rides along on every retry and replay, so
 * receivers can de-duplicate on it.
 *
 * `data` may be a function: it is only called once we know at least one webhook
 * is subscribed, so a payload that needs a database read costs nothing for the
 * (many) teams that have no webhooks.
 */
export async function dispatchWebhookEventByTeam(
	env: Env,
	teamId: string,
	event: string,
	data: unknown | (() => Promise<unknown>),
): Promise<void> {
	try {
		const queue = env.WEBHOOK_QUEUE;
		if (!queue) {
			log.warn('webhook_queue_binding_missing_dropping', { event });
			return;
		}

		const hooks = await queryPgRead<WebhookRow>(
			env,
			`SELECT id, events FROM webhooks WHERE team_id = $1 AND is_active = true AND events LIKE $2`,
			[teamId, `%${event}%`],
		);
		const subscribed = hooks.rows.filter((h) => h.events.split(',').includes(event));
		if (subscribed.length === 0) return;

		const eventId = getUuidV7();
		const payload = typeof data === 'function' ? await (data as () => Promise<unknown>)() : data;
		const body = JSON.stringify({
			id: eventId,
			event,
			teamId,
			data: payload,
			sentAt: new Date().toISOString(),
		});

		await Promise.all(
			subscribed.map((hook) => {
				const job: DeliveryJob = { webhookId: hook.id, teamId, event, eventId, body };
				return queue.send(job).catch((error) => {
					log.error('queue_send_failed', { event, id: hook.id, error });
				});
			}),
		);
	} catch (error) {
		log.error('dispatch_failed', { event, error });
	}
}
