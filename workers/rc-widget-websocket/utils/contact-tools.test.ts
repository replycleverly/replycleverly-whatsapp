/**
 * Run with `node --experimental-strip-types utils/contact-tools.test.ts`.
 */

import assert from 'node:assert/strict';
import { CONTACT_TOOL_NAME, buildContactTool, contactCalls, contactCaptureMode, contactFromFunctionCalls } from './contact-tools.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	try {
		fn();
		passed += 1;
		console.log(`ok - ${name}`);
	} catch (error) {
		console.error(`FAIL - ${name}`);
		throw error;
	}
}

check('the mode is json unless explicitly tools', () => {
	assert.equal(contactCaptureMode(undefined), 'json');
	assert.equal(contactCaptureMode({}), 'json');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: '' }), 'json');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: 'json' }), 'json');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: 'tool' }), 'json');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: 7 }), 'json');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: 'tools' }), 'tools');
	assert.equal(contactCaptureMode({ CONTACT_CAPTURE: ' Tools ' }), 'tools');
});

check('the declaration has the three built-ins and nothing is required', () => {
	const tool = buildContactTool([]);
	assert.equal(tool.name, CONTACT_TOOL_NAME);
	assert.deepEqual(Object.keys(tool.parameters.properties ?? {}), ['name', 'email', 'phone']);
	assert.equal('required' in tool.parameters, false);
});

check('custom fields join the declaration with their label and type', () => {
	const tool = buildContactTool([
		{ key: 'company', label: 'Company name', type: 'text' },
		{ key: 'party_size', label: 'Party size', type: 'number' },
	]);
	const props = tool.parameters.properties ?? {};
	assert.deepEqual(Object.keys(props), ['name', 'email', 'phone', 'company', 'party_size']);
	assert.equal(props.company.description, 'Company name');
	assert.equal(props.party_size.description, 'Party size (number)');
});

check('a custom key that collides with a built-in does not replace it', () => {
	const tool = buildContactTool([{ key: 'email', label: 'Work email', type: 'text' }]);
	assert.match(tool.parameters.properties?.email.description ?? '', /email address/i);
	assert.equal(Object.keys(tool.parameters.properties ?? {}).length, 3);
});

check('arguments are split into built-ins and custom fields, unsanitized', () => {
	const out = contactFromFunctionCalls([{ name: CONTACT_TOOL_NAME, args: { name: 'Dana', email: 'not-an-email', company: 'Acme' } }]);
	// The bad email is passed through on purpose: the shared sanitizer drops it.
	assert.deepEqual(out.contact, { name: 'Dana', email: 'not-an-email' });
	assert.deepEqual(out.customFields, { company: 'Acme' });
});

check('empty, null and non-string values are left out', () => {
	const out = contactFromFunctionCalls([{ name: CONTACT_TOOL_NAME, args: { name: '  ', email: null, phone: 5, company: '' } }]);
	assert.deepEqual(out, { contact: null, customFields: null });
});

check('several calls merge; the first non-empty value for a key wins', () => {
	const out = contactFromFunctionCalls([
		{ name: CONTACT_TOOL_NAME, args: { name: 'Dana' } },
		{ name: CONTACT_TOOL_NAME, args: { name: 'Someone Else', phone: '+97455500001' } },
	]);
	assert.deepEqual(out.contact, { name: 'Dana', phone: '+97455500001' });
});

check('calls to other functions, and malformed args, are ignored', () => {
	assert.deepEqual(contactFromFunctionCalls(undefined), { contact: null, customFields: null });
	assert.deepEqual(contactFromFunctionCalls([]), { contact: null, customFields: null });
	assert.deepEqual(
		contactFromFunctionCalls([
			{ name: 'create_order', args: { name: 'Bob' } },
			{ name: CONTACT_TOOL_NAME },
			{ name: CONTACT_TOOL_NAME, args: ['x'] as never },
		]),
		{ contact: null, customFields: null },
	);
});

check('contactCalls keeps only this tool', () => {
	const calls = [{ name: 'other' }, { name: CONTACT_TOOL_NAME, args: {} }];
	assert.equal(contactCalls(calls).length, 1);
	assert.equal(contactCalls(undefined).length, 0);
});

console.log(`\n${passed} contact-tools checks passed`);
