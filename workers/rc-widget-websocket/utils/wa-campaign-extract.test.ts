/**
 * Run: node --experimental-strip-types utils/wa-campaign-extract.test.ts
 */
import assert from 'node:assert/strict';

import { extractCampaignItems } from './wa-campaign-extract.ts';

const statusBody = {
	object: 'whatsapp_business_account',
	entry: [
		{
			id: '1111',
			changes: [
				{
					field: 'messages',
					value: {
						metadata: { display_phone_number: '97455123456', phone_number_id: '2222' },
						statuses: [{ id: 'wamid.A', status: 'delivered', timestamp: '1760000000', recipient_id: '97450000000' }],
					},
				},
			],
		},
	],
};

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

check('status webhook becomes one phone item', () => {
	const items = extractCampaignItems(statusBody);
	assert.equal(items.length, 1);
	assert.equal(items[0].kind, 'phone');
	if (items[0].kind === 'phone') {
		assert.equal(items[0].phoneNumberId, '2222');
		assert.equal(items[0].statuses.length, 1);
		assert.equal(items[0].messages.length, 0);
	}
});

check('customer replies are extracted', () => {
	const body = {
		entry: [{ id: '1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '9' }, messages: [{ from: '97450000000', type: 'button', button: { text: 'Stop promotions', payload: 'Stop promotions' } }] } }] }],
	};
	const items = extractCampaignItems(body);
	assert.equal(items.length, 1);
	if (items[0].kind === 'phone') assert.equal(items[0].messages.length, 1);
});

check('template status update carries the WABA id from entry.id', () => {
	const body = {
		entry: [{ id: 777, changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: 55, message_template_name: 'promo' } }] }],
	};
	const items = extractCampaignItems(body);
	assert.deepEqual(items, [{ kind: 'template', wabaId: '777', value: { event: 'APPROVED', message_template_id: 55, message_template_name: 'promo' } }]);
});

check('unrelated or malformed bodies yield nothing', () => {
	assert.deepEqual(extractCampaignItems(null), []);
	assert.deepEqual(extractCampaignItems({}), []);
	assert.deepEqual(extractCampaignItems({ entry: [{ changes: [{ field: 'account_update', value: {} }] }] }), []);
	assert.deepEqual(extractCampaignItems({ entry: [{ changes: [{ field: 'messages', value: { metadata: {} , statuses: [{}] } }] }] }), []);
	assert.deepEqual(extractCampaignItems({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' } } }] }] }), []);
});

console.log(`\n${passed} checks passed`);
