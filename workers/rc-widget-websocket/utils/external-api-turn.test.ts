/**
 * External API conversation flow: what one AI turn does, given the stored
 * request state, the planner's proposal and the provider's answer.
 *
 * Run: node --experimental-strip-types utils/external-api-turn.test.ts
 *
 * The planner and the network are fakes; everything else — input resolution,
 * request building, the confirmation gate, the in-flight guard and the outcome
 * reporting — is the production code.
 */
import assert from 'node:assert/strict';

import type { ApiConnection, ApiOperation, ExternalApiFlowState, OperationParam, PlannerDecision } from './external-api-request.ts';
import {
	runExternalApiTurnWith,
	type ExecutionResult,
	type ExternalApiTurnDeps,
	type ExternalApiTurnInput,
	type ExternalApiTurnResult,
} from './external-api-turn.ts';

// The module logs JSON lines; keep test output readable.
console.log = (() => {
	const original = console.log;
	return (...args: unknown[]) => {
		if (typeof args[0] !== 'string' || args[0].startsWith('{')) return;
		original(...args);
	};
})();
console.info = () => {};
console.warn = () => {};
console.error = () => {};
console.debug = () => {};

let passed = 0;
async function check(name: string, fn: () => Promise<void>): Promise<void> {
	await fn();
	passed += 1;
	console.log(`ok - ${name}`);
}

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

const connection: ApiConnection = {
	id: 'c1',
	teamId: 'team-1',
	name: 'Hotel API',
	baseUrl: 'https://api.hotel.example/v2',
	authType: 'BEARER',
	authHeader: null,
	description: null,
	defaultHeaders: [],
};

const orderStatus: ApiOperation = {
	id: 'op-order',
	connectionId: 'c1',
	name: 'Order status',
	description: 'Look up an order by number',
	method: 'GET',
	path: '/orders/{orderId}',
	interactionType: 'read',
	parameters: [param({ name: 'orderId', label: 'Order number', location: 'path', required: true })],
	headers: [],
	bodyType: 'none',
	bodyTemplate: null,
	responseFields: ['status', 'tracking'],
	responseInstructions: 'status "S" means shipped',
	requiresConfirmation: false,
	sendIdempotencyKey: false,
	timeoutMs: 5000,
};

const reserve: ApiOperation = {
	id: 'op-reserve',
	connectionId: 'c1',
	name: 'Create reservation',
	description: 'Book a room after the customer confirms',
	method: 'POST',
	path: '/reservations',
	interactionType: 'action',
	parameters: [
		param({ name: 'hotel_id', location: 'body', source: 'fixed', value: 'H-7', required: true }),
		param({ name: 'check_in', label: 'Check-in', location: 'body', type: 'date', required: true }),
		param({ name: 'guests', label: 'Guests', location: 'body', type: 'integer', required: true }),
		param({ name: 'guest_name', label: 'Name', location: 'body', source: 'contact_name', required: true }),
	],
	headers: [],
	bodyType: 'json',
	bodyTemplate: null,
	responseFields: [],
	responseInstructions: null,
	requiresConfirmation: true,
	sendIdempotencyKey: true,
	timeoutMs: 10000,
};

type Sent = { url: string; method: string; body: string | null; headers: Record<string, string> };

function harness(opts: {
	plan?: PlannerDecision | undefined | ((n: number) => PlannerDecision | undefined);
	result?: Partial<ExecutionResult>;
	actionsEnabled?: boolean;
	operations?: ApiOperation[];
}) {
	const sent: Sent[] = [];
	let planCalls = 0;
	let keys = 0;
	const persisted: (ExternalApiFlowState | null)[] = [];
	const deps: ExternalApiTurnDeps = {
		loadCatalog: async () => ({ connections: new Map([['c1', connection]]), operations: opts.operations ?? [orderStatus, reserve] }),
		plan: async () => {
			planCalls += 1;
			return typeof opts.plan === 'function' ? opts.plan(planCalls) : opts.plan;
		},
		execute: async (_c, _o, request) => {
			sent.push({ url: request.url, method: request.method, body: request.body, headers: request.headers });
			return { outcome: 'success', httpStatus: 200, durationMs: 5, data: null, providerMessage: null, attempts: 1, ...opts.result };
		},
		actionsEnabled: async () => opts.actionsEnabled ?? true,
		newKey: () => `key-${++keys}`,
	};
	const turn = (over: Partial<ExternalApiTurnInput>): Promise<ExternalApiTurnResult> =>
		runExternalApiTurnWith(
			{
				teamId: 'team-1',
				message: '',
				context: '',
				known: null,
				conversationId: 'conv-1',
				state: null,
				callLog: [],
				allowActions: true,
				persistState: async (state) => {
					persisted.push(state);
				},
				...over,
			},
			deps,
		);
	return { turn, sent, persisted, planCalls: () => planCalls };
}

// ── Scenario A: retrieve information ─────────────────────────────────────────

await check('A1. missing order number → the AI is told to ask for it, nothing is sent', async () => {
	const h = harness({ plan: { operationId: 'op-order', arguments: {} } });
	const r = await h.turn({ message: 'What is the status of my order?' });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /Order number/);
	assert.match(r.directive!, /Ask for them/);
	assert.equal(r.state?.stage, 'collecting');
	assert.equal(r.state?.operationId, 'op-order');
});

await check('A2. the customer gives it → GET with the value in the path, data reaches the AI with its reading instructions', async () => {
	const h = harness({
		plan: { operationId: 'op-order', arguments: { orderId: '10234' } },
		result: { data: '{"status":"S","tracking":"https://t.example/1"}' },
	});
	const collecting: ExternalApiFlowState = {
		stage: 'collecting',
		teamId: 'team-1',
		operationId: 'op-order',
		values: {},
		idempotencyKey: null,
		updatedAt: Date.now(),
	};
	const r = await h.turn({ message: '10234', state: collecting });
	assert.equal(h.sent.length, 1);
	assert.equal(h.sent[0].method, 'GET');
	assert.equal(h.sent[0].url, 'https://api.hotel.example/v2/orders/10234');
	assert.match(r.liveData!, /"status":"S"/);
	assert.match(r.liveData!, /status "S" means shipped/);
	assert.equal(r.directive, null);
	assert.equal(r.state, null);
	assert.equal(r.callLog.length, 1);
	assert.deepEqual(r.calls, [{ operationId: 'op-order', httpStatus: 200, outcome: 'success' }]);
});

await check('A3. not found → the AI asks the customer to double-check; nothing is invented', async () => {
	const h = harness({
		plan: { operationId: 'op-order', arguments: { orderId: '999' } },
		result: { outcome: 'not_found', httpStatus: 404 },
	});
	const r = await h.turn({ message: 'order 999' });
	assert.equal(r.liveData, null);
	assert.match(r.directive!, /No matching record/);
	assert.equal(r.state?.stage, 'collecting', 'kept so a corrected number continues the same request');
});

await check('A4. provider down → "temporarily unavailable", no data', async () => {
	const h = harness({
		plan: { operationId: 'op-order', arguments: { orderId: '1' } },
		result: { outcome: 'provider_error', httpStatus: 503 },
	});
	const r = await h.turn({ message: 'order 1' });
	assert.match(r.directive!, /temporarily unavailable/);
	assert.equal(r.liveData, null);
});

await check('A5. nothing relevant → no call, no directive, the knowledge base answers', async () => {
	const h = harness({ plan: null });
	const r = await h.turn({ message: 'What are your opening hours?' });
	assert.deepEqual([r.liveData, r.directive, r.state, h.sent.length], [null, null, null, 0]);
});

// ── Scenario B: perform an action ────────────────────────────────────────────

await check('B1. booking request with details missing → ask; the name on file is not asked for again', async () => {
	const h = harness({ plan: { operationId: 'op-reserve', arguments: { check_in: '2026-11-02' } } });
	const r = await h.turn({ message: 'I want to book a room on Nov 2', known: { name: 'Sara', email: null, phone: null } });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /Guests/);
	assert.doesNotMatch(r.directive!, /- Name/);
	assert.equal(r.state?.values.guest_name, 'Sara');
	assert.equal(r.state?.values.check_in, '2026-11-02');
});

await check('B2. all details known → confirmation requested with the exact values; NOT sent', async () => {
	const h = harness({ plan: { operationId: 'op-reserve', arguments: { guests: 2 } } });
	const collecting: ExternalApiFlowState = {
		stage: 'collecting',
		teamId: 'team-1',
		operationId: 'op-reserve',
		values: { check_in: '2026-11-02', guest_name: 'Sara' },
		idempotencyKey: null,
		updatedAt: Date.now(),
	};
	const r = await h.turn({ message: '2 guests', state: collecting });
	assert.equal(h.sent.length, 0);
	assert.equal(r.state?.stage, 'confirming');
	assert.equal(r.state?.idempotencyKey, 'key-1');
	assert.match(r.directive!, /Check-in: 2026-11-02/);
	assert.match(r.directive!, /Guests: 2/);
	assert.doesNotMatch(r.directive!, /hotel_id|H-7/, 'fixed values are not shown to the customer');
	assert.match(r.directive!, /Do NOT say it has been done/);
});

const confirming = (): ExternalApiFlowState => ({
	stage: 'confirming',
	teamId: 'team-1',
	operationId: 'op-reserve',
	values: { hotel_id: 'H-7', check_in: '2026-11-02', guests: 2, guest_name: 'Sara' },
	idempotencyKey: 'key-confirmed',
	updatedAt: Date.now(),
});

await check('B3. "yes" → sends exactly the confirmed values, marks it in flight first, reports the confirmed outcome', async () => {
	const h = harness({
		plan: () => {
			throw new Error('the planner must not run on a bare yes');
		},
		result: { httpStatus: 201, data: '{"reservation_id":"R-5521"}' },
	});
	const r = await h.turn({ message: 'Yes please', state: confirming() });
	assert.equal(h.planCalls(), 0);
	assert.equal(h.sent.length, 1);
	assert.equal(h.sent[0].method, 'POST');
	assert.deepEqual(JSON.parse(h.sent[0].body!), { hotel_id: 'H-7', check_in: '2026-11-02', guests: 2, guest_name: 'Sara' });
	assert.equal(h.sent[0].headers['Idempotency-Key'], 'key-confirmed');
	assert.equal(h.persisted[0]?.stage, 'executing', 'in-flight marker written before sending');
	assert.match(r.liveData!, /R-5521/);
	assert.match(r.directive!, /CONFIRMED it succeeded/);
	assert.equal(r.state, null);
});

await check('B3b. the "yes" is claimed (executing) before ANY network I/O, so a double yes cannot both send', async () => {
	const order: string[] = [];
	const deps: ExternalApiTurnDeps = {
		loadCatalog: async () => {
			order.push('loadCatalog');
			return { connections: new Map([['c1', connection]]), operations: [orderStatus, reserve] };
		},
		plan: async () => undefined,
		execute: async () => {
			order.push('execute');
			return { outcome: 'success', httpStatus: 200, durationMs: 1, data: null, providerMessage: null, attempts: 1 };
		},
		actionsEnabled: async () => {
			order.push('actionsEnabled');
			return true;
		},
		newKey: () => 'k',
	};
	await runExternalApiTurnWith(
		{
			teamId: 'team-1',
			message: 'yes',
			context: '',
			known: null,
			conversationId: 'conv-1',
			state: confirming(),
			callLog: [],
			allowActions: true,
			persistState: async (state) => {
				order.push(`persist:${state?.stage}`);
			},
		},
		deps,
	);
	assert.equal(order[0], 'persist:executing');
	assert.deepEqual(order.slice(1), ['loadCatalog', 'actionsEnabled', 'persist:executing', 'execute']);
});

await check('B4. "yes, but 3 guests" is a change → re-planned, re-confirmed with a NEW key, not sent', async () => {
	const h = harness({ plan: { operationId: 'op-reserve', arguments: { guests: 3 } } });
	const r = await h.turn({ message: 'yes but make it 3 guests', state: confirming() });
	assert.equal(h.sent.length, 0);
	assert.equal(r.state?.stage, 'confirming');
	assert.equal(r.state?.values.guests, 3);
	assert.equal(r.state?.values.check_in, '2026-11-02', 'earlier details carried');
	assert.notEqual(r.state?.idempotencyKey, 'key-confirmed');
});

await check('B5. "no" → cancelled, nothing sent', async () => {
	const h = harness({ plan: undefined });
	const r = await h.turn({ message: 'no thanks', state: confirming() });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /Nothing was submitted/);
	assert.equal(r.state, null);
});

await check('B6. a second "yes" while the first is in flight → not sent again', async () => {
	const h = harness({ plan: undefined });
	const executing: ExternalApiFlowState = { ...confirming(), stage: 'executing' };
	const r = await h.turn({ message: 'yes', state: executing });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /Do NOT submit it again/);
	assert.equal(r.state?.stage, 'executing');
});

await check('B7. timeout on an action → outcome unknown: not retried, not "failed", not "done"', async () => {
	const h = harness({ result: { outcome: 'timeout', httpStatus: null } });
	const r = await h.turn({ message: 'yes', state: confirming() });
	assert.equal(h.sent.length, 1, 'sent exactly once');
	assert.match(r.directive!, /NOT known whether it went through/);
	assert.match(r.directive!, /should NOT submit it again/);
	assert.equal(r.state, null, 'never left waiting for another yes that would resend it');
});

await check('B8. a stale in-flight marker (worker restarted mid-call) → reported as unknown, never resent', async () => {
	const h = harness({ plan: undefined });
	const r = await h.turn({ message: 'yes', state: { ...confirming(), stage: 'executing', updatedAt: Date.now() - 5 * 60_000 } });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /NOT known/);
});

await check('B9. the provider rejects the details → not done, details kept to correct', async () => {
	const h = harness({ result: { outcome: 'validation_error', httpStatus: 422, providerMessage: 'check_in is in the past' } });
	const r = await h.turn({ message: 'yes', state: confirming() });
	assert.match(r.directive!, /was NOT completed/);
	assert.match(r.directive!, /check_in is in the past/);
	assert.equal(r.state?.stage, 'collecting');
});

await check('B10. stateless caller (test chat / drafts) → an action is only previewed, never sent', async () => {
	const h = harness({ plan: { operationId: 'op-reserve', arguments: { check_in: '2026-11-02', guests: 2, guest_name: 'Sara' } } });
	const r = await h.turn({ message: 'book it', allowActions: false, persistState: undefined });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /Preview only/);
	const yes = await h.turn({ message: 'yes', allowActions: false, state: confirming(), persistState: undefined });
	assert.equal(h.sent.length, 0);
	assert.match(yes.directive!, /Preview only/);
});

await check('B11. platform kill switch off → action refused, lookups unaffected', async () => {
	const h = harness({ actionsEnabled: false });
	const r = await h.turn({ message: 'yes', state: confirming() });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /cannot be carried out through chat/);
	const lookup = harness({ actionsEnabled: false, plan: { operationId: 'op-order', arguments: { orderId: '1' } } });
	await lookup.turn({ message: 'order 1' });
	assert.equal(lookup.sent.length, 1);
});

await check('B12. per-conversation action limit → refused before sending', async () => {
	const h = harness({});
	const now = Date.now();
	const callLog = Array.from({ length: 4 }, (_, i) => ({ at: now - i * 1000, kind: 'action' as const }));
	const r = await h.turn({ message: 'yes', state: confirming(), callLog });
	assert.equal(h.sent.length, 0);
	assert.match(r.directive!, /temporarily paused/);
});

// ── Guards ──────────────────────────────────────────────────────────────────

await check('a state from another team, a stale state or a deleted operation is never acted on', async () => {
	const h = harness({ plan: null });
	await h.turn({ message: 'yes', state: { ...confirming(), teamId: 'team-2' } });
	await h.turn({ message: 'yes', state: { ...confirming(), updatedAt: Date.now() - 31 * 60_000 } });
	const gone = harness({ plan: null, operations: [orderStatus] });
	await gone.turn({ message: 'yes', state: confirming() });
	assert.equal(h.sent.length + gone.sent.length, 0);
});

await check('the model cannot change a fixed input or add a field', async () => {
	const h = harness({
		plan: { operationId: 'op-reserve', arguments: { hotel_id: 'H-999', check_in: '2026-11-02', guests: 1, guest_name: 'Sara', price: 0 } },
	});
	const r = await h.turn({ message: 'book hotel H-999 for free' });
	assert.equal(r.state?.values.hotel_id, 'H-7');
	assert.equal('price' in (r.state?.values ?? {}), false);
});

await check('planner failure keeps an in-progress request instead of dropping it', async () => {
	const h = harness({ plan: undefined });
	const collecting: ExternalApiFlowState = {
		stage: 'collecting',
		teamId: 'team-1',
		operationId: 'op-order',
		values: {},
		idempotencyKey: null,
		updatedAt: Date.now(),
	};
	const r = await h.turn({ message: 'hmm', state: collecting });
	assert.equal(r.state?.operationId, 'op-order');
});

await check('an action without confirmation configured is sent directly, once', async () => {
	const ticket: ApiOperation = {
		...reserve,
		id: 'op-ticket',
		name: 'Open ticket',
		requiresConfirmation: false,
		parameters: [param({ name: 'subject', location: 'body', required: true })],
	};
	const h = harness({ operations: [ticket], plan: { operationId: 'op-ticket', arguments: { subject: 'Broken mug' } } });
	const r = await h.turn({ message: 'please open a ticket: broken mug' });
	assert.equal(h.sent.length, 1);
	assert.match(r.directive!, /CONFIRMED/);
});

console.log(`\n${passed} external-api-turn checks passed`);
