/**
 * Run with `node --experimental-strip-types utils/knowledge-tool.test.ts`.
 */

import assert from 'node:assert/strict';
import {
	KNOWLEDGE_TOOL_NAME,
	MAX_TOOL_PASSAGES,
	buildKnowledgeTool,
	knowledgeCalls,
	knowledgeResponse,
	knowledgeToolMode,
	mustSearchFirst,
	queryKey,
	queryOfCall,
	skippedResponse,
} from './knowledge-tool.ts';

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

check('the mode is off unless explicitly tools', () => {
	assert.equal(knowledgeToolMode(undefined), 'off');
	assert.equal(knowledgeToolMode({}), 'off');
	assert.equal(knowledgeToolMode({ KNOWLEDGE_TOOL: '' }), 'off');
	assert.equal(knowledgeToolMode({ KNOWLEDGE_TOOL: 'tool' }), 'off');
	assert.equal(knowledgeToolMode({ KNOWLEDGE_TOOL: 'json' }), 'off');
	assert.equal(knowledgeToolMode({ KNOWLEDGE_TOOL: 'tools' }), 'tools');
	assert.equal(knowledgeToolMode({ KNOWLEDGE_TOOL: ' Tools ' }), 'tools');
});

check('the declaration has one string parameter and none required', () => {
	const tool = buildKnowledgeTool();
	assert.equal(tool.name, KNOWLEDGE_TOOL_NAME);
	assert.deepEqual(Object.keys(tool.parameters.properties ?? {}), ['query']);
	assert.equal(tool.parameters.properties?.query?.type, 'STRING');
	assert.equal('required' in tool.parameters, false);
});

check('calls to other functions are ignored', () => {
	const calls = [{ name: 'save_contact_details', args: { name: 'A' } }, { name: KNOWLEDGE_TOOL_NAME, args: { query: 'locations' } }, {}];
	assert.deepEqual(knowledgeCalls(calls), [calls[1]]);
	assert.deepEqual(knowledgeCalls(undefined), []);
});

check('a query is trimmed, collapsed and capped', () => {
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: { query: '  branches \n  locations ' } }), 'branches locations');
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: { query: 'x'.repeat(500) } })?.length, 200);
});

check('a missing, blank or non-string query is not searchable', () => {
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME }), null);
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: {} }), null);
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: { query: '   ' } }), null);
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: { query: 42 } }), null);
	assert.equal(queryOfCall({ name: KNOWLEDGE_TOOL_NAME, args: ['locations'] as never }), null);
});

check('the same search in another case or spacing is the same key', () => {
	assert.equal(queryKey('Branch  Locations'), queryKey(' branch locations '));
	assert.notEqual(queryKey('branches'), queryKey('locations'));
});

check('a search that ran returns its passages, capped, blanks dropped', () => {
	assert.deepEqual(knowledgeResponse(['  Address:  226 Rue de Rivoli ', '', '   ']), { passages: ['Address: 226 Rue de Rivoli'] });
	const many = Array.from({ length: 12 }, (_, i) => `p${i}`);
	assert.equal((knowledgeResponse(many).passages as string[]).length, MAX_TOOL_PASSAGES);
});

check('a search with no hits says so, rather than returning nothing', () => {
	const none = knowledgeResponse([]);
	assert.deepEqual(none.passages, []);
	assert.match(String(none.note), /nothing matched/i);
});

check('every skip reason tells the model what to do next', () => {
	for (const reason of ['empty_query', 'already_searched', 'limit_reached', 'failed'] as const) {
		const body = skippedResponse(reason);
		assert.deepEqual(body.passages, []);
		assert.ok(String(body.note).length > 10);
	}
});

check('the first search is forced only for a weak retrieval of a real question', () => {
	assert.equal(mustSearchFirst('partial', true), true);
	assert.equal(mustSearchFirst('insufficient', true), true);
	assert.equal(mustSearchFirst('sufficient', true), false);
	assert.equal(mustSearchFirst('partial', false), false);
	assert.equal(mustSearchFirst('insufficient', false), false);
});

console.log(`\n${passed} knowledge-tool checks passed`);
