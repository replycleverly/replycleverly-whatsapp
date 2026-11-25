/**
 * Pulls the WhatsApp Campaigns events out of a Meta WhatsApp webhook body.
 * PURE (no imports) so it is unit-tested under plain node.
 *
 * Meta's shape (entry[].changes[]):
 *   field "messages"                       value.metadata.phone_number_id,
 *                                          value.statuses[]  (sent/delivered/read/failed)
 *                                          value.messages[]  (customer replies, button taps)
 *   field "message_template_status_update" entry.id = WABA id, value = the template event
 */

export type CampaignWebhookItem =
	| { kind: 'phone'; phoneNumberId: string; statuses: unknown[]; messages: unknown[] }
	| { kind: 'template'; wabaId: string; value: Record<string, unknown> };

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function extractCampaignItems(body: unknown): CampaignWebhookItem[] {
	if (!isRecord(body) || !Array.isArray(body.entry)) return [];
	const out: CampaignWebhookItem[] = [];
	for (const entry of body.entry) {
		if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
		for (const change of entry.changes) {
			if (!isRecord(change) || !isRecord(change.value)) continue;
			const value = change.value;
			if (change.field === 'messages') {
				const meta = isRecord(value.metadata) ? value.metadata : null;
				const phoneNumberId = typeof meta?.phone_number_id === 'string' ? meta.phone_number_id : null;
				if (!phoneNumberId) continue;
				const statuses = Array.isArray(value.statuses) ? value.statuses : [];
				const messages = Array.isArray(value.messages) ? value.messages : [];
				if (statuses.length === 0 && messages.length === 0) continue;
				out.push({ kind: 'phone', phoneNumberId, statuses, messages });
			} else if (change.field === 'message_template_status_update') {
				const wabaId = typeof entry.id === 'string' ? entry.id : typeof entry.id === 'number' ? String(entry.id) : null;
				if (wabaId) out.push({ kind: 'template', wabaId, value });
			}
		}
	}
	return out;
}
