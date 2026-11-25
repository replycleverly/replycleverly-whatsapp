/**
 * External API operations: request building, input resolution, URL/header
 * safety, response handling and confirmation reading.
 *
 * Run: node --experimental-strip-types utils/external-api-request.test.ts
 *
 * These are the guarantees the chat relies on — the model proposes values,
 * this module decides what is actually sent, so every check here is one a
 * prompt could not be trusted to enforce.
 */
import assert from 'node:assert/strict';

import {
	buildRequest,
	coerceValue,
	describeValues,
	headerProblem,
	normalizeHeaders,
	normalizeParameters,
	parsePlannerReply,
	rateLimitProblem,
	readConfirmation,
	readPath,
	redactSensitive,
	renderBodyTemplate,
	resolveArguments,
	sameRequest,
	summarizeResponse,
	urlSafetyProblem,
	type ApiConnection,
	type ApiOperation,
	type OperationParam,
} from './external-api-request.ts';

let passed = 0;
function check(name: string, fn: () => void): void {
	fn();
	passed += 1;
	console.log(`ok - ${name}`);
}

const conn = (over: Partial<ApiConnection> = {}): ApiConnection => ({
	id: 'c1',
	teamId: 't1',
	name: 'Shop',
	baseUrl: 'https://api.example.com/v1',
	authType: 'HEADER',
	authHeader: 'X-Api-Key',
	description: null,
	defaultHeaders: [],
	...over,
});

const param = (over: Partial<OperationParam> & { name: string }): OperationParam => ({
	label: null,
	location: 'query',
	type: 'string',
	required: false,
	description: null,
	source: 'customer',
	value: null,
	options: [],
	pattern: null,
	...over,
});

const op = (over: Partial<ApiOperation> = {}): ApiOperation => ({
	id: 'o1',
	connectionId: 'c1',
	name: 'Get order',
	description: 'Look up an order',
	method: 'GET',
	path: '/orders/{orderId}',
	interactionType: 'read',
	parameters: [param({ name: 'orderId', location: 'path', required: true })],
	headers: [],
	bodyType: 'none',
	bodyTemplate: null,
	responseFields: [],
	responseInstructions: null,
	requiresConfirmation: false,
	sendIdempotencyKey: true,
	timeoutMs: 10_000,
	...over,
});

// ── GET with path and query parameters ──────────────────────────────────────

check('GET path parameter is encoded into its own segment under the base path', () => {
	const built = buildRequest(conn(), op(), { orderId: 'A 12/3' });
	assert.ok(built.ok);
	assert.equal(built.request.url, 'https://api.example.com/v1/orders/A%2012%2F3');
	assert.equal(built.request.method, 'GET');
	assert.equal(built.request.body, null);
	assert.equal(built.request.logTarget, 'GET api.example.com/v1/orders/{orderId}', 'log target carries the template, never the value');
});

check('GET query parameters are appended and URL-encoded; unset optional ones are left out', () => {
	const operation = op({
		path: '/orders',
		parameters: [param({ name: 'status' }), param({ name: 'page', type: 'integer' }), param({ name: 'q' })],
	});
	const built = buildRequest(conn(), operation, { status: 'shipped & paid', page: 2 });
	assert.ok(built.ok);
	assert.equal(built.request.url, 'https://api.example.com/v1/orders?status=shipped+%26+paid&page=2');
});

check('path and query parameters together', () => {
	const operation = op({
		path: '/customers/{customerId}/orders',
		parameters: [param({ name: 'customerId', location: 'path', required: true }), param({ name: 'limit', type: 'integer' })],
	});
	const built = buildRequest(conn(), operation, { customerId: 'c-9', limit: 5 });
	assert.ok(built.ok);
	assert.equal(built.request.url, 'https://api.example.com/v1/customers/c-9/orders?limit=5');
});

check('a dot-segment value cannot climb out of the path', () => {
	assert.equal(coerceValue(param({ name: 'id', location: 'path' }), '..').ok, false);
	const built = buildRequest(conn(), op(), { orderId: '..' });
	assert.equal(built.ok, false);
});

check('an encoded traversal attempt stays inside its segment', () => {
	const built = buildRequest(conn(), op(), { orderId: '%2e%2e/admin' });
	assert.ok(built.ok);
	assert.equal(built.request.url, 'https://api.example.com/v1/orders/%252e%252e%2Fadmin');
});

check('a missing path value refuses to build', () => {
	assert.equal(buildRequest(conn(), op(), {}).ok, false);
});

// ── Bodies ──────────────────────────────────────────────────────────────────

const reservation = op({
	name: 'Create reservation',
	method: 'POST',
	path: '/reservations',
	interactionType: 'action',
	requiresConfirmation: true,
	bodyType: 'json',
	bodyTemplate: JSON.stringify({
		hotel_id: '{{hotel_id}}',
		stay: { check_in: '{{check_in}}', check_out: '{{check_out}}' },
		guests: '{{guests}}',
		note: 'Booked via chat for {{guest_name}}',
		optional_field: '{{not_given}}',
	}),
	parameters: [
		param({ name: 'hotel_id', location: 'body', source: 'fixed', value: 'H-7', required: true }),
		param({ name: 'check_in', location: 'body', type: 'date', required: true }),
		param({ name: 'check_out', location: 'body', type: 'date', required: true }),
		param({ name: 'guests', location: 'body', type: 'integer', required: true }),
		param({ name: 'guest_name', location: 'body', source: 'contact_name', required: true }),
		param({ name: 'not_given', location: 'body' }),
	],
});

check('POST JSON body is rendered by structure with typed values; unset placeholders are dropped', () => {
	const built = buildRequest(
		conn(),
		reservation,
		{ hotel_id: 'H-7', check_in: '2026-11-02', check_out: '2026-11-05', guests: 2, guest_name: 'Sara "x", y' },
		{ idempotencyKey: 'k-1' },
	);
	assert.ok(built.ok);
	assert.equal(built.request.headers['Content-Type'], 'application/json');
	assert.equal(built.request.headers['Idempotency-Key'], 'k-1');
	assert.deepEqual(JSON.parse(built.request.body!), {
		hotel_id: 'H-7',
		stay: { check_in: '2026-11-02', check_out: '2026-11-05' },
		guests: 2,
		note: 'Booked via chat for Sara "x", y',
	});
});

check('a value cannot break out of its JSON field', () => {
	const rendered = renderBodyTemplate('{"name":"{{n}}","admin":false}', { n: '","admin":true,"x":"' }) as Record<string, unknown>;
	assert.equal(rendered.admin, false);
	assert.equal(rendered.name, '","admin":true,"x":"');
});

check('PATCH without a template builds the body from body inputs, dotted names nest', () => {
	const operation = op({
		method: 'PATCH',
		path: '/orders/{orderId}',
		interactionType: 'action',
		bodyType: 'json',
		parameters: [
			param({ name: 'orderId', location: 'path', required: true }),
			param({ name: 'shipping.address', location: 'body', required: true }),
			param({ name: 'shipping.city', location: 'body', required: true }),
		],
	});
	const built = buildRequest(conn(), operation, { orderId: '42', 'shipping.address': '1 Main St', 'shipping.city': 'Doha' });
	assert.ok(built.ok);
	assert.equal(built.request.method, 'PATCH');
	assert.deepEqual(JSON.parse(built.request.body!), { shipping: { address: '1 Main St', city: 'Doha' } });
});

check('form-encoded bodies', () => {
	const operation = op({
		method: 'PUT',
		path: '/tickets',
		bodyType: 'form',
		parameters: [param({ name: 'subject', location: 'body' }), param({ name: 'priority', location: 'body', type: 'integer' })],
	});
	const built = buildRequest(conn(), operation, { subject: 'Late & broken', priority: 2 });
	assert.ok(built.ok);
	assert.equal(built.request.headers['Content-Type'], 'application/x-www-form-urlencoded');
	assert.equal(built.request.body, 'subject=Late+%26+broken&priority=2');
});

// ── Headers and auth ────────────────────────────────────────────────────────

check('static headers are sent; reserved and auth headers can never be configured', () => {
	assert.equal(headerProblem('Authorization', 'x'), 'is set automatically and cannot be overridden');
	assert.equal(headerProblem('Host', 'evil.com') !== null, true);
	assert.equal(headerProblem('X-Api-Key', 'x', 'X-Api-Key'), 'is the authentication header');
	assert.equal(headerProblem('X-Store', 'a\r\nInjected: 1') !== null, true);
	const headers = normalizeHeaders(
		[
			{ name: 'X-Store', value: 'eu' },
			{ name: 'Authorization', value: 'Bearer stolen' },
			{ name: 'X-Api-Key', value: 'k' },
		],
		'X-Api-Key',
	);
	assert.deepEqual(headers, [{ name: 'X-Store', value: 'eu' }]);
	const built = buildRequest(
		conn({ defaultHeaders: [{ name: 'X-Store', value: 'eu' }] }),
		op({ headers: [{ name: 'X-Version', value: '2' }] }),
		{ orderId: '1' },
	);
	assert.ok(built.ok);
	assert.equal(built.request.headers['X-Store'], 'eu');
	assert.equal(built.request.headers['X-Version'], '2');
	assert.equal(built.request.headers.Authorization, undefined, 'auth is added by the executor from Vault, not here');
});

// ── SSRF ────────────────────────────────────────────────────────────────────

check('URL safety: https only, no internal hosts, no private IPs, no credentials', () => {
	assert.equal(urlSafetyProblem('https://api.example.com'), null);
	assert.equal(urlSafetyProblem('https://8.8.8.8/x'), null);
	assert.notEqual(urlSafetyProblem('http://api.example.com'), null);
	for (const bad of [
		'https://localhost/x',
		'https://127.0.0.1',
		'https://2130706433/',
		'https://0x7f000001/',
		'https://10.1.2.3',
		'https://172.20.0.1',
		'https://192.168.1.1',
		'https://169.254.169.254/latest/meta-data',
		'https://100.64.0.1',
		'https://[::1]/',
		'https://[fd00::1]/',
		'https://[::ffff:127.0.0.1]/',
		'https://metadata.google.internal/',
		'https://printer.local/',
		'https://intranet/',
		'https://user:pass@api.example.com',
		'https://api.example.com:22/',
	]) {
		assert.notEqual(urlSafetyProblem(bad), null, bad);
	}
});

check('a request can never leave the configured origin or base path', () => {
	const legacy = op({ legacy: true, path: '/', parameters: [param({ name: 'path', required: true })] });
	assert.equal(buildRequest(conn(), legacy, { path: '//evil.com/x' }).ok, false);
	assert.equal(buildRequest(conn(), legacy, { path: 'https://evil.com/x' }).ok, false);
	assert.equal(buildRequest(conn({ baseUrl: 'https://10.0.0.1' }), op(), { orderId: '1' }).ok, false);
	const ok = buildRequest(conn(), legacy, { path: '/v1/orders/12?x=1' });
	assert.ok(ok.ok);
	assert.equal(ok.request.url, 'https://api.example.com/v1/orders/12?x=1');
	assert.equal(buildRequest(conn(), legacy, { path: '/admin' }).ok, false, 'legacy paths stay under the base path');
});

// ── Inputs ──────────────────────────────────────────────────────────────────

check(
	'missing required inputs are reported; contact details and fixed values fill in; the model cannot set fixed or unknown inputs',
	() => {
		const resolved = resolveArguments({
			operation: reservation,
			proposed: { check_in: '2026-11-02', hotel_id: 'H-HACKED', is_admin: true },
			known: { name: 'Sara', email: null, phone: null },
		});
		assert.equal(resolved.values.hotel_id, 'H-7');
		assert.equal(resolved.values.guest_name, 'Sara');
		assert.equal('is_admin' in resolved.values, false);
		assert.deepEqual(
			resolved.missing.map((p) => p.name),
			['check_out', 'guests'],
		);
	},
);

check('carried values survive between turns and a new proposal overrides them', () => {
	const resolved = resolveArguments({
		operation: reservation,
		proposed: { guests: '3' },
		carried: { check_in: '2026-11-02', check_out: '2026-11-04', guests: 2 },
		known: { name: 'Sara', email: null, phone: null },
	});
	assert.equal(resolved.values.guests, 3);
	assert.equal(resolved.values.check_out, '2026-11-04');
	assert.equal(resolved.missing.length, 0);
});

check('typed validation: dates, numbers, emails, options, patterns', () => {
	assert.equal(coerceValue(param({ name: 'd', type: 'date' }), '2026-02-30').ok, false);
	assert.equal(coerceValue(param({ name: 'n', type: 'integer' }), '2.5').ok, false);
	assert.deepEqual(coerceValue(param({ name: 'n', type: 'number' }), '1,250.5'), { ok: true, value: 1250.5 });
	assert.equal(coerceValue(param({ name: 'e', type: 'email' }), 'not-an-email').ok, false);
	assert.deepEqual(coerceValue(param({ name: 'r', options: ['Single', 'Double'] }), 'double'), { ok: true, value: 'Double' });
	assert.equal(coerceValue(param({ name: 'r', options: ['Single', 'Double'] }), 'suite').ok, false);
	assert.equal(coerceValue(param({ name: 'o', pattern: '#?\\d{4,8}' }), 'abc').ok, false);
	assert.equal(coerceValue(param({ name: 'o', pattern: '#?\\d{4,8}' }), '#12345').ok, true);
	const resolved = resolveArguments({ operation: op(), proposed: { orderId: 'x'.repeat(600) } });
	assert.equal(resolved.invalid.length, 1);
});

check('stored parameters are normalised defensively; path inputs are always required', () => {
	const params = normalizeParameters([
		{ name: 'id', location: 'path', required: false },
		{ name: 'bad name!' },
		{ name: 'id' },
		'garbage',
		{ name: 'when', type: 'nonsense', options: ['a', 3, ''] },
	]);
	assert.equal(params.length, 2);
	assert.equal(params[0].required, true);
	assert.equal(params[1].type, 'string');
	assert.deepEqual(params[1].options, ['a']);
});

// ── Responses ───────────────────────────────────────────────────────────────

check('success: selected fields only, credentials redacted', () => {
	const body = JSON.stringify({
		order: { id: 7, status: 'shipped', api_token: 'sk_live_123' },
		customer: { email: 'a@b.c', password: 'x' },
		items: [{ name: 'Mug' }, { name: 'Cap' }],
	});
	const all = summarizeResponse({ status: 200, contentType: 'application/json', body, truncated: false }, { responseFields: [] });
	assert.equal(all.outcome, 'success');
	assert.ok(!all.data!.includes('sk_live_123'));
	assert.ok(!all.data!.includes('"x"'));
	const picked = summarizeResponse(
		{ status: 200, contentType: 'application/json', body, truncated: false },
		{ responseFields: ['order.status', 'items[].name'] },
	);
	assert.equal(picked.data, JSON.stringify({ 'order.status': 'shipped', 'items[].name': ['Mug', 'Cap'] }));
});

check('empty results are reported as empty, not as data', () => {
	assert.equal(
		summarizeResponse({ status: 200, contentType: 'application/json', body: '[]', truncated: false }, { responseFields: [] }).outcome,
		'empty',
	);
	assert.equal(
		summarizeResponse(
			{ status: 200, contentType: 'application/json', body: '{"results":[],"total":0}', truncated: false },
			{ responseFields: [] },
		).outcome,
		'empty',
	);
	assert.equal(summarizeResponse({ status: 204, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome, 'empty');
	assert.equal(
		summarizeResponse(
			{ status: 200, contentType: 'application/json', body: '{"a":1}', truncated: false },
			{ responseFields: ['missing.field'] },
		).outcome,
		'empty',
	);
});

check('errors are classified and the provider message is kept short and credential-free', () => {
	const v = summarizeResponse(
		{ status: 422, contentType: 'application/json', body: '{"errors":[{"message":"check_out must be after check_in"}]}', truncated: false },
		{ responseFields: [] },
	);
	assert.equal(v.outcome, 'validation_error');
	assert.equal(v.providerMessage, 'check_out must be after check_in');
	assert.equal(v.data, null);
	assert.equal(
		summarizeResponse(
			{ status: 401, contentType: 'application/json', body: '{"message":"Invalid API key abc"}', truncated: false },
			{ responseFields: [] },
		).providerMessage,
		null,
	);
	assert.equal(
		summarizeResponse({ status: 401, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome,
		'auth_error',
	);
	assert.equal(
		summarizeResponse({ status: 404, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome,
		'not_found',
	);
	assert.equal(
		summarizeResponse({ status: 429, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome,
		'rate_limited',
	);
	assert.equal(
		summarizeResponse({ status: 503, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome,
		'provider_error',
	);
	assert.equal(
		summarizeResponse({ status: 302, contentType: null, body: '', truncated: false }, { responseFields: [] }).outcome,
		'redirect_blocked',
	);
});

check('HTML and broken JSON are unexpected formats; an over-limit body is too_large; never relayed', () => {
	const fields = { responseFields: [] };
	assert.equal(
		summarizeResponse({ status: 200, contentType: 'text/html', body: '<html>login</html>', truncated: false }, fields).outcome,
		'unexpected_format',
	);
	assert.equal(
		summarizeResponse({ status: 200, contentType: 'application/json', body: '{"a":', truncated: false }, fields).outcome,
		'unexpected_format',
	);
	const tooLarge = summarizeResponse({ status: 200, contentType: 'application/json', body: '{"a":', truncated: true }, fields);
	assert.equal(tooLarge.outcome, 'too_large');
	assert.equal(tooLarge.data, null);
});

check('large responses are capped', () => {
	const big = JSON.stringify({ items: Array.from({ length: 500 }, (_, i) => ({ i, text: 'x'.repeat(200) })) });
	const summary = summarizeResponse({ status: 200, contentType: 'application/json', body: big, truncated: false }, { responseFields: [] });
	assert.ok(summary.data!.length <= 6_100);
	const redacted = redactSensitive({ list: Array.from({ length: 40 }, () => 1) }) as { list: unknown[] };
	assert.equal(redacted.list.length, 26);
});

check('readPath handles nested, indexed and mapped arrays', () => {
	const data = { a: { b: [{ c: 1 }, { c: 2 }, {}] } };
	assert.deepEqual(readPath(data, 'a.b[].c'), [1, 2]);
	assert.equal(readPath(data, 'a.b[1].c'), 2);
	assert.equal(readPath(data, 'a.x.y'), undefined);
});

// ── Confirmation and duplicates ─────────────────────────────────────────────

check('only a bare affirmation confirms; a change is not a yes', () => {
	for (const yes of ['yes', 'Yes please', 'ok', 'YES!!', 'go ahead', 'confirm', 'نعم', 'تمام', 'sure, thanks', 'yes yes']) {
		assert.equal(readConfirmation(yes), 'yes', yes);
	}
	for (const no of ['no', 'No thanks', 'cancel', 'never mind', 'لا']) {
		assert.equal(readConfirmation(no), 'no', no);
	}
	for (const other of [
		'yes but make it 3 guests',
		'no, change the date to the 5th please',
		'what time is check in?',
		'okay and also book breakfast',
	]) {
		assert.equal(readConfirmation(other), 'other', other);
	}
});

check('the confirmation summary lists only what the customer supplied', () => {
	const lines = describeValues(reservation, { hotel_id: 'H-7', check_in: '2026-11-02', guests: 2, guest_name: 'Sara' });
	assert.deepEqual(lines, ['check in: 2026-11-02', 'guests: 2', 'guest name: Sara']);
});

check('sameRequest detects a changed detail (which needs a fresh confirmation)', () => {
	assert.equal(sameRequest({ operationId: 'o', values: { a: 1, b: 'x' } }, { operationId: 'o', values: { b: 'x', a: 1 } }), true);
	assert.equal(sameRequest({ operationId: 'o', values: { a: 1 } }, { operationId: 'o', values: { a: 2 } }), false);
	assert.equal(sameRequest({ operationId: 'o', values: { a: 1 } }, { operationId: 'p', values: { a: 1 } }), false);
});

check('per-conversation rate limits, stricter for actions', () => {
	const now = 1_000_000;
	const actions = Array.from({ length: 4 }, (_, i) => ({ at: now - i * 1000, kind: 'action' as const }));
	assert.notEqual(rateLimitProblem(actions, 'action', now), null);
	assert.equal(rateLimitProblem(actions, 'read', now), null);
	const old = Array.from({ length: 20 }, () => ({ at: now - 11 * 60_000, kind: 'read' as const }));
	assert.equal(rateLimitProblem(old, 'read', now), null);
});

// ── Planner ─────────────────────────────────────────────────────────────────

check('planner replies: unknown operations and non-scalar arguments are discarded', () => {
	const ids = new Set(['o1']);
	assert.equal(parsePlannerReply('{"operation_id":"nope"}', ids), null);
	assert.equal(parsePlannerReply('not json', ids), null);
	assert.equal(parsePlannerReply('{"operation_id":null}', ids), null);
	assert.deepEqual(parsePlannerReply('```json\n{"operation_id":"o1","arguments":{"orderId":"12","x":{"y":1},"n":3}}\n```', ids), {
		operationId: 'o1',
		arguments: { orderId: '12', n: 3 },
	});
});

console.log(`\n${passed} external-api-request checks passed`);
