import assert from 'node:assert/strict';
import { hasSubstantiveContent, isBareAgentRequest } from './agent-request-reason.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`ok - ${name}`);
}

check('plain requests for a person are bare', () => {
	for (const text of [
		'I want to talk to an agent',
		'i want to talk t agent',
		'Can I speak to someone?',
		'agent',
		'human please',
		'connect me to a real person now',
		'Hi, I need to speak with a human agent',
		'talk to an agentt',
		"I'd rather talk to a human",
	]) {
		assert.equal(isBareAgentRequest(text), true, text);
	}
});

check('a request that says why is not bare', () => {
	for (const text of [
		'I want to talk to an agent about my refund',
		'agent please, my booking is wrong',
		'I need a human to cancel my order',
		'Can I speak to someone about the delivery address?',
	]) {
		assert.equal(isBareAgentRequest(text), false, text);
	}
});

check('anything unreadable counts as content, so it escalates as before', () => {
	assert.equal(isBareAgentRequest('أريد التحدث مع موظف'), false);
	assert.equal(isBareAgentRequest('👍'), false);
	assert.equal(isBareAgentRequest('???'), false);
	assert.equal(hasSubstantiveContent('hi'), false);
});

console.log(`${passed} agent-request-reason checks passed`);
