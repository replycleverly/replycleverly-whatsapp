/**
 * External API operations as Gemini function declarations, and back.
 *
 * Run: node --experimental-strip-types utils/external-api-tools.test.ts
 */
import assert from 'node:assert/strict';

import type { ApiOperation, OperationParam } from './external-api-request.ts';
import { buildToolset, comparePlannerDecisions, decisionFromFunctionCalls, toolNameFor } from './external-api-tools.ts';

let passed = 0;
function check(name: string, fn: () => void): void {
	fn();
	passed += 1;
	console.log(`ok - ${name}`);
}

const param = (over: Partial<OperationParam>): OperationParam => ({
	name: 'order_number',
	label: null,
	location: 'query',
	type: 'string',
	required: true,
	description: null,
	source: 'customer',
	value: null,
	options: [],
	pattern: null,
	...over,
});

const operation = (over: Partial<ApiOperation>): ApiOperation => ({
	id: '0f2c9a4e-1111-2222-3333-444455556666',
	connectionId: 'c1',
	name: 'Order status',
	description: 'Look up an order by its number.',
	method: 'GET',
	path: '/orders',
	interactionType: 'read',
	parameters: [param({})],
	headers: [],
	bodyType: 'none',
	bodyTemplate: null,
	responseFields: [],
	responseInstructions: null,
	requiresConfirmation: false,
	sendIdempotencyKey: false,
	timeoutMs: 8000,
	...over,
});

check('a declaration carries the operation, its purpose and its customer inputs', () => {
	const { declarations } = buildToolset([operation({})]);
	assert.equal(declarations.length, 1);
	assert.match(declarations[0].name, /^order_status_0f2c9a4e$/);
	assert.match(declarations[0].description, /Order status\. Look up an order by its number\. Looks up live information\./);
	assert.equal(declarations[0].parameters.type, 'OBJECT');
	assert.deepEqual(Object.keys(declarations[0].parameters.properties ?? {}), ['order_number']);
});

check('inputs the customer never supplies are not declared', () => {
	const { declarations } = buildToolset([
		operation({
			parameters: [param({}), param({ name: 'api_version', source: 'fixed', value: '2' }), param({ name: 'cid', source: 'conversation_id' })],
		}),
	]);
	assert.deepEqual(Object.keys(declarations[0].parameters.properties ?? {}), ['order_number']);
});

check('nothing is marked required, so the model is never pushed to invent a value', () => {
	const { declarations } = buildToolset([operation({})]);
	assert.equal('required' in declarations[0].parameters, false);
	assert.match(declarations[0].parameters.properties!.order_number.description!, /leave it out if the customer has not said it/);
});

check('types and enums map to the declared schema', () => {
	const { declarations } = buildToolset([
		operation({
			parameters: [
				param({ name: 'qty', type: 'integer' }),
				param({ name: 'price', type: 'number' }),
				param({ name: 'vip', type: 'boolean' }),
				param({ name: 'day', type: 'date' }),
				param({ name: 'size', options: ['S', 'M', 'L'] }),
			],
		}),
	]);
	const p = declarations[0].parameters.properties!;
	assert.equal(p.qty.type, 'INTEGER');
	assert.equal(p.price.type, 'NUMBER');
	assert.equal(p.vip.type, 'BOOLEAN');
	assert.equal(p.day.type, 'STRING');
	assert.match(p.day.description!, /YYYY-MM-DD/);
	assert.deepEqual(p.size.enum, ['S', 'M', 'L']);
});

check('an action says to call it only when the customer wants it done', () => {
	const { declarations } = buildToolset([operation({ interactionType: 'action', name: 'Book a table' })]);
	assert.match(declarations[0].description, /only when the customer wants it done/);
});

check('names are valid, unique and stable', () => {
	const a = operation({ id: 'aaaaaaaa-0000', name: 'Same name' });
	const b = operation({ id: 'aaaaaaaa-1111', name: 'Same name' });
	const { declarations } = buildToolset([a, b]);
	const names = declarations.map((d) => d.name);
	assert.equal(new Set(names).size, 2);
	for (const name of names) assert.match(name, /^[A-Za-z_][A-Za-z0-9_]{0,63}$/);
	assert.equal(toolNameFor(a), toolNameFor(a));
	assert.match(toolNameFor(operation({ name: '123 !!!' })), /^[A-Za-z_]/);
});

check('input names Gemini would reject are mapped and mapped back', () => {
	const op = operation({ parameters: [param({ name: 'customer.email', type: 'email' })] });
	const toolset = buildToolset([op]);
	assert.deepEqual(Object.keys(toolset.declarations[0].parameters.properties ?? {}), ['customer_email']);
	const decision = decisionFromFunctionCalls([{ name: toolset.declarations[0].name, args: { customer_email: 'a@b.co' } }], toolset);
	assert.deepEqual(decision, { operationId: op.id, arguments: { 'customer.email': 'a@b.co' } });
});

check('a function call becomes a planner decision', () => {
	const op = operation({});
	const toolset = buildToolset([op]);
	const decision = decisionFromFunctionCalls([{ name: toolset.declarations[0].name, args: { order_number: 'A-1001' } }], toolset);
	assert.deepEqual(decision, { operationId: op.id, arguments: { order_number: 'A-1001' } });
});

check('no call, an unknown name, or an empty list is "no operation"', () => {
	const toolset = buildToolset([operation({})]);
	assert.equal(decisionFromFunctionCalls(undefined, toolset), null);
	assert.equal(decisionFromFunctionCalls([], toolset), null);
	assert.equal(decisionFromFunctionCalls([{ name: 'made_up_tool', args: {} }], toolset), null);
	assert.equal(decisionFromFunctionCalls([{ args: {} }], toolset), null);
});

check('undeclared keys and non-primitive values are dropped', () => {
	const op = operation({});
	const toolset = buildToolset([op]);
	const decision = decisionFromFunctionCalls(
		[{ name: toolset.declarations[0].name, args: { order_number: 42, extra: 'x', nested: { a: 1 } } }],
		toolset,
	);
	assert.deepEqual(decision, { operationId: op.id, arguments: { order_number: 42 } });
});

check('only the first usable call counts', () => {
	const a = operation({ id: 'aaaaaaaa-0000', name: 'First' });
	const b = operation({ id: 'bbbbbbbb-0000', name: 'Second' });
	const toolset = buildToolset([a, b]);
	const [da, db] = toolset.declarations;
	const decision = decisionFromFunctionCalls(
		[
			{ name: 'unknown', args: {} },
			{ name: db.name, args: {} },
			{ name: da.name, args: {} },
		],
		toolset,
	);
	assert.equal(decision?.operationId, b.id);
});

const d = (operationId: string, args: Record<string, unknown> = {}) => ({ operationId, arguments: args });

check('shadow: identical decisions are "same"', () => {
	assert.equal(comparePlannerDecisions(d('a', { x: 1 }), d('a', { x: 1 })).verdict, 'same');
	assert.equal(comparePlannerDecisions(d('a'), d('a')).verdict, 'same');
});

check('shadow: spelling is not disagreement (case, whitespace, 4 vs "4")', () => {
	assert.equal(comparePlannerDecisions(d('a', { name: 'Sam', n: 4 }), d('a', { name: ' sam ', n: '4' })).verdict, 'same');
});

check('shadow: both deciding "no operation" is "both_none"', () => {
	assert.equal(comparePlannerDecisions(null, null).verdict, 'both_none');
});

check('shadow: one picking an operation and the other none names which', () => {
	assert.equal(comparePlannerDecisions(d('a'), null).verdict, 'json_only');
	assert.equal(comparePlannerDecisions(null, d('a')).verdict, 'tools_only');
});

check('shadow: a different operation is reported as such', () => {
	assert.equal(comparePlannerDecisions(d('a'), d('b')).verdict, 'different_operation');
});

check('shadow: argument differences list names only, never values', () => {
	const c = comparePlannerDecisions(d('a', { only_json: 'secret-1', both: 'x', same: 1 }), d('a', { only_tools: 'secret-2', both: 'y', same: '1' }));
	assert.equal(c.verdict, 'different_arguments');
	assert.deepEqual(c.argsOnlyJson, ['only_json']);
	assert.deepEqual(c.argsOnlyTools, ['only_tools']);
	assert.deepEqual(c.argsDiffering, ['both']);
	assert.equal(JSON.stringify(c).includes('secret'), false);
});

check('shadow: a failed planner is never counted as a disagreement', () => {
	assert.equal(comparePlannerDecisions(undefined, d('a')).verdict, 'json_failed');
	assert.equal(comparePlannerDecisions(d('a'), undefined).verdict, 'tools_failed');
	assert.equal(comparePlannerDecisions(undefined, undefined).verdict, 'both_failed');
	assert.equal(comparePlannerDecisions(undefined, null).verdict, 'json_failed');
});

console.log(`\n${passed} passed`);
