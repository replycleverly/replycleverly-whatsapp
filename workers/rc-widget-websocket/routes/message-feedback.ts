import { Context } from 'hono';
import { z } from 'zod';
import { extractSessionToken, verifySessionToken } from '../utils/tokens';
import { createSupabaseClient, setMessageRating } from '../utils/supabase';
import { getDefaultWidgetConfig } from './widget-config';
import { createLogger } from '../utils/logger';

const log = createLogger('message_feedback');

/**
 * POST /widget/message-feedback — the visitor's like / dislike on one AI reply.
 *
 * Stored as `messages.rating` (1 = like, -1 = dislike, NULL = not rated). The
 * message row is normally already in Postgres: ChatRoom write-throughs each
 * message as it is sent, with the idle flush as the retry backstop. When the
 * write-through has not landed yet the update matches no row, so we retry once
 * after a short pause rather than dropping the vote silently.
 *
 * The widget middleware has already required a valid session token and an
 * enabled widget before this handler runs. Conversation and team come from the
 * verified token — never the body — so a visitor can only rate messages in
 * their own conversation.
 */

const feedbackSchema = z.object({
	message_id: z.uuid(),
	// 0 clears a vote (the visitor tapped the same thumb again).
	rating: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
});

/** How long to wait before the single retry, in ms. */
const WRITE_THROUGH_RETRY_DELAY_MS = 1_000;

export async function handleMessageFeedback(c: Context) {
	try {
		const token = extractSessionToken(c.req);
		const session = await verifySessionToken(token ?? '', c.env.WIDGET_SESSION_SECRET as string);
		if (!session || !session.conversation_id) {
			return c.json({ error: 'Unauthorized' }, 401);
		}

		const body = await c.req.json().catch(() => null);
		const parsed = feedbackSchema.safeParse(body);
		if (!parsed.success) {
			log.warn('invalid_body', { issues: parsed.error.issues });
			return c.json({ error: 'Invalid feedback payload' }, 400);
		}

		// The tenant's switch is authoritative here too — hiding the buttons in the
		// widget is presentation, not a rule.
		const widgetToken = c.req.query('widget_token');
		const config = await getDefaultWidgetConfig(c.env as Env, widgetToken, '');
		if (!config.appearance?.messageFeedbackEnabled) {
			return c.json({ error: 'Message feedback is disabled for this widget' }, 403);
		}

		const rating = parsed.data.rating === 0 ? null : parsed.data.rating;
		const supabase = createSupabaseClient(c.env as Env);
		const updated = await setMessageRating(supabase, {
			messageId: parsed.data.message_id,
			conversationId: session.conversation_id,
			rating,
		});

		if (!updated) {
			// Most likely the message write-through is still in flight; give it a
			// moment and try once more before telling the widget it failed.
			await new Promise((resolve) => setTimeout(resolve, WRITE_THROUGH_RETRY_DELAY_MS));
			const retried = await setMessageRating(supabase, {
				messageId: parsed.data.message_id,
				conversationId: session.conversation_id,
				rating,
			});
			if (!retried) {
				log.warn('message_not_found_for_rating', {
					messageId: parsed.data.message_id,
					conversationId: session.conversation_id,
				});
				return c.json({ error: 'Message not found' }, 404);
			}
		}

		log.info('rating_stored', {
			messageId: parsed.data.message_id,
			rating,
		});
		return c.json({ ok: true, rating });
	} catch (error) {
		log.error('store_rating_failed', { error });
		return c.json({ error: 'Failed to store feedback' }, 500);
	}
}
