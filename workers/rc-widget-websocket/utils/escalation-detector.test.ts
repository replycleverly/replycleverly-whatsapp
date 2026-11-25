/**
 * Tests for the intent-engine result parser. No test framework is configured,
 * so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/escalation-detector.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 *
 * The headline case is the one that reached production: the model classified a
 * contact-details reply as `contact_info` — a label the parser did not know —
 * so the whole turn was discarded and the customer's email address was sent to
 * the knowledge base as a question. Retrieval found nothing (it never could),
 * the sufficiency gate read that as "no answer", and a customer who had just
 * handed over their details was told "I don't have that specific information
 * on hand."
 */
import assert from 'node:assert/strict';

import {
	buildQuestionEnrichmentSystemPrompt,
	buildQuestionEnrichmentUserPrompt,
	deferToDataCollectionAsk,
	hasIntentEngine,
	isExplicitAgentRequest,
	parseEnrichmentResult,
	preprocessConversationTurn,
	resolveIntentProviders,
	shouldTriggerEscalation,
} from './escalation-detector.ts';
import { INTENT_ENGINE_DEEPSEEK_MODEL, INTENT_ENGINE_OPENAI_MODEL } from '../lib/constants/escalation-detector.constants.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const RAW_MESSAGE = 'nadiawmukadam@gmail.com and 30447074';

// ── booking: read from meaning, only when the business takes appointments ──
check('the booking section and field are in the prompt only when booking is on', () => {
	const on = buildQuestionEnrichmentSystemPrompt({ currentMessage: 'x', conversationSummary: '', bookingEnabled: true });
	const off = buildQuestionEnrichmentSystemPrompt({ currentMessage: 'x', conversationSummary: '' });
	assert.match(on, /# Appointment Booking/);
	assert.match(on, /"booking": \{ "intent": "new \| check \| reschedule \| cancel"/);
	assert.doesNotMatch(off, /Appointment Booking|"booking"/);
});

check('a booking read survives parsing on the enriched and reply paths', () => {
	const enriched = parseEnrichmentResult(
		JSON.stringify({
			updated_summary: 'Customer wants to see their bookings.',
			type: 'enriched',
			rewritten_question: 'Show me my bookings',
			should_escalate: false,
			confidence: 0.95,
			reason: 'Booking lookup',
			booking: { intent: 'check', day: null },
		}),
		'show me my bookngs',
	);
	assert.deepEqual(enriched.booking, { intent: 'check', day: null });

	const greeting = parseEnrichmentResult(
		JSON.stringify({
			updated_summary: 'Customer wants to move to Monday next week.',
			type: 'greeting',
			response: 'Sure!',
			should_escalate: false,
			confidence: 0.95,
			reason: 'Reschedule',
			booking: { intent: 'reschedule', day: 'Monday next week' },
		}),
		'can we do monday next week instead',
	);
	assert.deepEqual(greeting.booking, { intent: 'reschedule', day: 'Monday next week' });
});

check('an unknown booking intent is dropped, never acted on', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			updated_summary: 's',
			type: 'enriched',
			rewritten_question: 'What is your cancellation policy?',
			should_escalate: false,
			confidence: 0.9,
			reason: 'policy',
			booking: { intent: 'policy_question', day: 'null' },
		}),
		'what is your cancellation policy?',
	);
	assert.equal(turn.booking, null);
});

console.log('escalation-detector parser (worker)');

// ── contact_info: the turn that used to be thrown away ──
check('a contact-details reply is kept, not sent to retrieval', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			updated_summary: 'Customer provided email and phone.',
			type: 'contact_info',
			response: "Thank you, Nadia! I've noted your details. How can I help you today?",
			rewritten_question: '',
			content_type: 'contact',
			should_escalate: false,
			confidence: 0.99,
			reason: 'Customer provided contact details as requested.',
			collected_contact: { name: 'Nadia Mukadam', email: 'nadiawmukadam@gmail.com', phone: '30447074' },
		}),
		RAW_MESSAGE,
	);

	assert.equal(turn.type, 'contact_info');
	assert.equal(turn.response, "Thank you, Nadia! I've noted your details. How can I help you today?");
	// The whole point: no question, so nothing reaches the knowledge base.
	assert.equal(turn.rewritten_question, null);
	assert.equal(turn.collected_contact?.email, 'nadiawmukadam@gmail.com');
	assert.equal(turn.collected_contact?.phone, '30447074');
});

check('a contact_info turn without a response is not accepted', () => {
	const turn = parseEnrichmentResult(JSON.stringify({ type: 'contact_info', response: '   ' }), RAW_MESSAGE);
	// No usable reply to salvage → the hard fallback, which is allowed to guess.
	assert.equal(turn.type, 'enriched');
	assert.equal(turn.rewritten_question, RAW_MESSAGE);
});

// ── salvage: an unknown label must not cost the reply ──
check('an unrecognised type keeps its reply instead of searching the raw message', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'some_future_label',
			response: 'Thanks! Noted.',
			rewritten_question: '',
			collected_contact: { name: null, email: 'nadiawmukadam@gmail.com', phone: null },
			updated_summary: 'Customer gave an email.',
		}),
		RAW_MESSAGE,
	);

	assert.equal(turn.type, 'passthrough');
	assert.equal(turn.response, 'Thanks! Noted.');
	assert.notEqual(turn.rewritten_question, RAW_MESSAGE);
	assert.equal(turn.rewritten_question, null);
	assert.equal(turn.collected_contact?.email, 'nadiawmukadam@gmail.com');
	assert.equal(turn.updated_summary, 'Customer gave an email.');
});

check('a salvaged turn keeps a real rewritten question when the model wrote one', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({ type: 'mystery', response: 'One moment.', rewritten_question: 'What are your opening hours?' }),
		RAW_MESSAGE,
	);
	assert.equal(turn.type, 'passthrough');
	assert.equal(turn.rewritten_question, 'What are your opening hours?');
});

check('a salvaged turn does not lose an escalation signal', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'complaint',
			response: 'I understand, let me get someone to help.',
			should_escalate: true,
			behaviour_escalation: true,
			escalation_topics: ['complaint intent', ''],
			confidence: 0.95,
		}),
		RAW_MESSAGE,
	);
	assert.equal(turn.should_escalate, true);
	assert.equal(turn.behaviour_escalation, true);
	assert.deepEqual(turn.escalation_topics, ['complaint intent']);
	assert.equal(turn.confidence, 0.95);
});

check('an unrecognised label never steers retrieval with its content type', () => {
	const turn = parseEnrichmentResult(JSON.stringify({ type: 'whatever', response: 'Noted.', content_type: 'contact' }), RAW_MESSAGE);
	assert.equal(turn.content_type, null);
});

// ── the hard fallback still exists for genuinely broken output ──
check('unparseable output falls back to the raw message as the question', () => {
	const turn = parseEnrichmentResult('not json at all', RAW_MESSAGE);
	assert.equal(turn.type, 'enriched');
	assert.equal(turn.rewritten_question, RAW_MESSAGE);
	assert.equal(turn.response, null);
});

check('a well-formed enriched turn is untouched', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'enriched',
			rewritten_question: 'What are your opening hours on Friday?',
			content_type: 'faq',
			entities: ['Friday', ''],
			confidence: 0.99,
			reason: 'Asked about hours.',
			updated_summary: 'Customer asked about Friday hours.',
		}),
		RAW_MESSAGE,
	);
	assert.equal(turn.type, 'enriched');
	assert.equal(turn.rewritten_question, 'What are your opening hours on Friday?');
	assert.equal(turn.content_type, 'faq');
	assert.deepEqual(turn.entities, ['Friday']);
	assert.equal(turn.response, null);
});

check('greeting / offensive / irrelevant still parse as before', () => {
	for (const type of ['greeting', 'offensive', 'irrelevant'] as const) {
		const turn = parseEnrichmentResult(JSON.stringify({ type, response: 'Hello there!' }), RAW_MESSAGE);
		assert.equal(turn.type, type);
		assert.equal(turn.response, 'Hello there!');
		assert.equal(turn.rewritten_question, null);
	}
});

// ── which turns yield to a pending data-collection ask ──
check('only the question-free turns defer to a data-collection ask', () => {
	assert.equal(deferToDataCollectionAsk('greeting'), true);
	assert.equal(deferToDataCollectionAsk('contact_info'), true);
	assert.equal(deferToDataCollectionAsk('passthrough'), true);
	// Never ask an abusive or off-topic message for a phone number.
	assert.equal(deferToDataCollectionAsk('offensive'), false);
	assert.equal(deferToDataCollectionAsk('irrelevant'), false);
	// An enriched turn goes to the answer engine on its own merits.
	assert.equal(deferToDataCollectionAsk('enriched'), false);
});

// ── asking for a human ──
// A production conversation was filed as a ticket instead of ringing an agent
// because the customer typed "Talk to an agentt". The keyword path cannot see
// that; the intent engine can. These lock in both halves.
check('the keyword fast path still catches clean phrasings', () => {
	assert.equal(isExplicitAgentRequest('talk to an agent'), true);
	assert.equal(isExplicitAgentRequest('I want to talk to a human'), true);
	assert.equal(isExplicitAgentRequest('  Talk To An Agent  '), true);
	assert.equal(isExplicitAgentRequest('can I speak to a representative'), true);
});

check('the keyword fast path misses typos — which is why the model decides too', () => {
	// Not a bug to fix in the regex: \b…\b cannot match "agentt", and loosening
	// it would drag in "agenda" and "supportive". The model is the safety net.
	assert.equal(isExplicitAgentRequest('Talk to an agentt'), false);
	assert.equal(isExplicitAgentRequest('spk to a humna'), false);
	assert.equal(isExplicitAgentRequest(''), false);
	assert.equal(isExplicitAgentRequest('what are your opening hours?'), false);
});

check('a model-flagged request for a human escalates', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			updated_summary: 'Customer asked to speak to a person.',
			type: 'greeting',
			response: 'Let me connect you with someone.',
			explicit_agent_request: true,
			should_escalate: true,
			confidence: 0.95,
			reason: 'Customer asked for a human agent (misspelled).',
		}),
		'Talk to an agentt',
	);

	assert.equal(turn.explicit_agent_request, true);
	assert.equal(turn.should_escalate, true);
	// Both must hold or chat-room.ts never reaches the handoff branch.
	assert.equal(shouldTriggerEscalation(turn), true);
});

check('the flag survives on an enriched turn too', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'enriched',
			rewritten_question: 'Can I speak to a person about my order?',
			explicit_agent_request: true,
			should_escalate: false,
			confidence: 0.9,
		}),
		'can i speek to sombody about my order',
	);

	assert.equal(turn.explicit_agent_request, true);
	// The model contradicted itself (asked for a human, should_escalate false).
	// The request wins — otherwise the bot answers someone who asked for a person.
	assert.equal(turn.should_escalate, true);
	assert.equal(shouldTriggerEscalation(turn), true);
});

check('low model confidence cannot bury an explicit request', () => {
	// shouldTriggerEscalation gates on confidence, so an unfloored 0.4 would
	// throw the model's own decision away one line later.
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'enriched',
			rewritten_question: 'Customer wants a human.',
			explicit_agent_request: true,
			should_escalate: true,
			confidence: 0.4,
		}),
		'get me a persn',
	);

	assert.equal(shouldTriggerEscalation(turn), true);
});

check('an ordinary turn is untouched — no flag, no forced escalation', () => {
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'enriched',
			rewritten_question: 'What are the opening hours?',
			should_escalate: false,
			confidence: 0.99,
		}),
		'opening hours?',
	);

	assert.equal(turn.explicit_agent_request, undefined);
	assert.equal(turn.should_escalate, false);
	assert.equal(shouldTriggerEscalation(turn), false);
	// Untouched means untouched: a real confidence is not floored.
	assert.equal(turn.confidence, 0.99);
});

check('a salvaged turn keeps the request for a human', () => {
	// Unknown type → salvage path. A customer asking for a person must not lose
	// their handoff to a label the parser does not recognise.
	const turn = parseEnrichmentResult(
		JSON.stringify({
			type: 'some_new_label',
			response: 'One moment, connecting you.',
			explicit_agent_request: true,
			confidence: 0.5,
		}),
		'need a humen please',
	);

	assert.equal(turn.type, 'passthrough');
	assert.equal(turn.explicit_agent_request, true);
	assert.equal(shouldTriggerEscalation(turn), true);
});

// ── provider selection ──
// The intent engine is the only thing that can read a misspelled or
// non-English request for a human, and the Gemini answer engine downstream has
// no escalation path at all — so losing it means losing those handoffs. These
// pin the failover wiring, where a mistake removes the safety net silently.
const envWith = (vars: Record<string, string>) => vars as unknown as Cloudflare.Env;

check('DeepSeek is primary and OpenAI is the fallback, in that order', () => {
	const providers = resolveIntentProviders(envWith({ DEEPSEEK_API_KEY: 'ds', OPENAI_API_KEY: 'oa' }));
	assert.deepEqual(
		providers.map((p) => p.name),
		['deepseek', 'openai'],
	);
	assert.equal(providers[0].model, INTENT_ENGINE_DEEPSEEK_MODEL);
	assert.equal(providers[1].model, INTENT_ENGINE_OPENAI_MODEL);
	// `thinking` is DeepSeek's own switch; OpenAI 400s on unknown parameters.
	assert.ok(providers[0].extraBody);
	assert.equal(providers[1].extraBody, undefined);
});

check('the OpenAI model is overridable per environment', () => {
	const [, openai] = resolveIntentProviders(
		envWith({ DEEPSEEK_API_KEY: 'ds', OPENAI_API_KEY: 'oa', OPENAI_INTENT_MODEL: 'gpt-nano-next' }),
	);
	assert.equal(openai.model, 'gpt-nano-next');
});

check('an empty model var falls back to the code default, not to empty', () => {
	const [, openai] = resolveIntentProviders(envWith({ DEEPSEEK_API_KEY: 'ds', OPENAI_API_KEY: 'oa', OPENAI_INTENT_MODEL: '  ' }));
	assert.equal(openai.model, INTENT_ENGINE_OPENAI_MODEL);
});

check('either key alone still gives a working engine', () => {
	assert.deepEqual(
		resolveIntentProviders(envWith({ DEEPSEEK_API_KEY: 'ds' })).map((p) => p.name),
		['deepseek'],
	);
	// OpenAI-only: it is the primary then, and gets the primary's time budget.
	const openaiOnly = resolveIntentProviders(envWith({ OPENAI_API_KEY: 'oa' }));
	assert.deepEqual(
		openaiOnly.map((p) => p.name),
		['openai'],
	);
	assert.equal(openaiOnly[0].timeoutMs, resolveIntentProviders(envWith({ DEEPSEEK_API_KEY: 'ds' }))[0].timeoutMs);
});

check('no keys means no engine — the caller must skip preprocessing', () => {
	assert.deepEqual(resolveIntentProviders(envWith({})), []);
	assert.equal(hasIntentEngine(envWith({})), false);
	assert.equal(hasIntentEngine(envWith({ DEEPSEEK_API_KEY: '   ' })), false);
	assert.equal(hasIntentEngine(envWith({ OPENAI_API_KEY: 'oa' })), true);
});

// ── failover, exercised against a stubbed transport ──
const TURN_JSON = JSON.stringify({
	type: 'greeting',
	response: 'Let me connect you with someone.',
	explicit_agent_request: true,
	should_escalate: true,
	confidence: 0.95,
	reason: 'Customer asked for a human agent.',
	updated_summary: 'Customer asked for a person.',
});

const okResponse = (body: string) =>
	new Response(JSON.stringify({ choices: [{ message: { content: body } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
		status: 200,
		headers: { 'Content-Type': 'application/json' },
	});

/** Run `fn` with fetch stubbed; records every URL called. */
async function withFetch(handler: (url: string) => Promise<Response>, fn: () => Promise<unknown>) {
	const original = globalThis.fetch;
	const calls: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
		calls.push(url);
		return handler(url);
	}) as typeof fetch;
	try {
		const result = await fn();
		return { result, calls };
	} finally {
		globalThis.fetch = original;
	}
}

// A message the keyword shortcut cannot match, so the model path actually runs.
const TYPO_INPUT = { currentMessage: 'Talk to an agentt', conversationSummary: '' };
const BOTH_KEYS = envWith({ DEEPSEEK_API_KEY: 'ds', OPENAI_API_KEY: 'oa', NODE_ENV: 'production' });

await (async () => {
	const { result, calls } = await withFetch(
		async (url) => (url.includes('deepseek') ? new Response('{"error":{"message":"upstream"}}', { status: 503 }) : okResponse(TURN_JSON)),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	const turn = result as Awaited<ReturnType<typeof preprocessConversationTurn>>;
	check('a DeepSeek 5xx fails over to OpenAI and the turn survives', () => {
		assert.equal(calls.length, 2);
		assert.ok(calls[0].includes('deepseek'));
		assert.ok(calls[1].includes('openai'));
		assert.equal(turn?.provider, 'openai');
		assert.equal(turn?.model, INTENT_ENGINE_OPENAI_MODEL);
		// The whole point: the request for a human is not lost with the primary.
		assert.equal(turn?.explicit_agent_request, true);
		assert.equal(shouldTriggerEscalation(turn!), true);
	});
})();

await (async () => {
	const { result, calls } = await withFetch(
		async (url) => {
			if (url.includes('deepseek')) throw new TypeError('network unreachable');
			return okResponse(TURN_JSON);
		},
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	check('a thrown network error fails over too', () => {
		assert.equal(calls.length, 2);
		assert.equal((result as { provider?: string } | null)?.provider, 'openai');
	});
})();

await (async () => {
	const { result, calls } = await withFetch(
		async (url) => (url.includes('deepseek') ? okResponse('not json at all') : okResponse(TURN_JSON)),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	check('unparseable primary output also fails over', () => {
		// The salvage path inside the parser handles a bad LABEL; output that is
		// not JSON at all is a provider failure, and the backup may do better.
		assert.equal(calls.length, 2);
		assert.equal((result as { provider?: string } | null)?.provider, 'openai');
	});
})();

await (async () => {
	const { result, calls } = await withFetch(
		async () => okResponse(TURN_JSON),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	check('a healthy primary is never charged twice', () => {
		assert.equal(calls.length, 1);
		assert.ok(calls[0].includes('deepseek'));
		assert.equal((result as { provider?: string } | null)?.provider, 'deepseek');
	});
})();

await (async () => {
	const { result, calls } = await withFetch(
		async () => new Response('{"error":{"message":"down"}}', { status: 500 }),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	check('both providers failing returns null, exactly as before', () => {
		assert.equal(calls.length, 2);
		assert.equal(result, null);
	});
})();

await (async () => {
	const { result, calls } = await withFetch(
		async () => okResponse(TURN_JSON),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', { currentMessage: 'talk to an agent', conversationSummary: '' }),
	);
	check('the keyword shortcut still answers without calling any provider', () => {
		assert.equal(calls.length, 0);
		assert.equal((result as { explicit_agent_request?: boolean } | null)?.explicit_agent_request, true);
	});
})();

// --- an unrecognised type must not cost the customer their escalation -------
// Regression: gpt-4.1-nano answers a misspelled request for a human with the
// right semantics and the wrong label — `type: "explicit_agent_request"` (the
// boolean's name in the enum's place) and `response: null`, so the salvage
// path that needs a reply cannot catch it. It used to fall to the hard
// fallback, which zeroes should_escalate, and the request for a person was
// lost. Verified against the live API: nano does this 6/6, gpt-4.1-mini 0/6.
const NANO_MISLABELLED_ESCALATION = JSON.stringify({
	updated_summary: 'Customer requested to talk to an agent.',
	type: 'explicit_agent_request',
	response: null,
	rewritten_question: 'Talk to an agent',
	is_broad: false,
	content_type: null,
	should_escalate: true,
	explicit_agent_request: true,
	behaviour_escalation: false,
	escalation_topics: [],
	confidence: 0.99,
	reason: 'Customer explicitly asked to speak to an agent.',
});

check('an unrecognised type with no reply still escalates an explicit request', () => {
	const result = parseEnrichmentResult(NANO_MISLABELLED_ESCALATION, 'Talk to an agentt');
	assert.equal(result.should_escalate, true);
	assert.equal(result.explicit_agent_request, true);
	assert.equal(shouldTriggerEscalation(result), true);
	// Not a parse failure: escalating IS the answer, so the chain stops here
	// rather than spending the fallback's budget on a better wording.
	assert.equal(result.parse_failed, undefined);
	// The model's own question survives for callers that still hit retrieval.
	assert.equal(result.rewritten_question, 'Talk to an agent');
});

check('the rescued escalation always clears the confidence gate', () => {
	const lowConfidence = JSON.parse(NANO_MISLABELLED_ESCALATION);
	lowConfidence.confidence = 0.1;
	const result = parseEnrichmentResult(JSON.stringify(lowConfidence), 'Talk to an agentt');
	assert.ok(result.confidence >= 0.75);
	assert.equal(shouldTriggerEscalation(result), true);
});

check('a behaviour escalation survives an unrecognised type too', () => {
	const complaint = JSON.parse(NANO_MISLABELLED_ESCALATION);
	complaint.explicit_agent_request = false;
	complaint.behaviour_escalation = true;
	complaint.escalation_topics = ['complaint'];
	const result = parseEnrichmentResult(JSON.stringify(complaint), 'this is a joke');
	assert.equal(result.should_escalate, true);
	assert.equal(result.behaviour_escalation, true);
	assert.deepEqual(result.escalation_topics, ['complaint']);
	assert.equal(result.explicit_agent_request, undefined);
});

const BARE_COMPLAINT = {
	updated_summary: 'Customer wants to complain.',
	type: 'enriched',
	response: null,
	rewritten_question: 'I want to complain',
	should_escalate: true,
	behaviour_escalation: true,
	complaint_needs_details: true,
	escalation_topics: ['complaint intent'],
	confidence: 0.95,
	reason: 'Customer expresses intent to complain.',
};

check('a bare complaint is marked as needing its details', () => {
	const result = parseEnrichmentResult(JSON.stringify(BARE_COMPLAINT), 'I want to complain');
	assert.equal(result.behaviour_escalation, true);
	assert.equal(result.complaint_needs_details, true);
	assert.equal(shouldTriggerEscalation(result), true);
});

check('a complaint that says what went wrong files straight away', () => {
	const described = { ...BARE_COMPLAINT, complaint_needs_details: false };
	assert.equal(parseEnrichmentResult(JSON.stringify(described), 'my order arrived broken').complaint_needs_details, undefined);
	// A model that omits the field keeps the old behaviour: file immediately.
	const withoutField: Record<string, unknown> = { ...BARE_COMPLAINT };
	delete withoutField.complaint_needs_details;
	assert.equal(parseEnrichmentResult(JSON.stringify(withoutField), 'I want to complain').complaint_needs_details, undefined);
});

check('the complaint is read from the whole conversation, trimmed', () => {
	const earlier = { ...BARE_COMPLAINT, complaint_needs_details: false, complaint_details: '  Lost a bag at the restaurant today. ' };
	const result = parseEnrichmentResult(JSON.stringify(earlier), 'I want to complain');
	assert.equal(result.complaint_details, 'Lost a bag at the restaurant today.');
});

check('a blank or missing complaint leaves the caller to file the message', () => {
	for (const blank of [null, '', '   ', 42]) {
		const result = parseEnrichmentResult(JSON.stringify({ ...BARE_COMPLAINT, complaint_details: blank }), 'I want to complain');
		assert.equal(result.complaint_details, undefined);
	}
});

check('complaint details never outlive the behaviour escalation', () => {
	const notBehaviour = { ...BARE_COMPLAINT, behaviour_escalation: false, complaint_details: 'Lost a bag.' };
	assert.equal(parseEnrichmentResult(JSON.stringify(notBehaviour), 'x').complaint_details, undefined);
	const rescued = JSON.parse(NANO_MISLABELLED_ESCALATION);
	rescued.explicit_agent_request = false;
	rescued.behaviour_escalation = true;
	rescued.complaint_details = 'Lost a bag.';
	assert.equal(parseEnrichmentResult(JSON.stringify(rescued), 'x').complaint_details, 'Lost a bag.');
});

check('needing details never outlives the behaviour escalation itself', () => {
	const notBehaviour = { ...BARE_COMPLAINT, behaviour_escalation: false };
	assert.equal(parseEnrichmentResult(JSON.stringify(notBehaviour), 'I want to complain').complaint_needs_details, undefined);
});

check('needing details survives the escalation rescue', () => {
	const complaint = JSON.parse(NANO_MISLABELLED_ESCALATION);
	complaint.explicit_agent_request = false;
	complaint.behaviour_escalation = true;
	complaint.complaint_needs_details = true;
	const result = parseEnrichmentResult(JSON.stringify(complaint), 'I want to complain');
	assert.equal(result.complaint_needs_details, true);
});

check('a turn with nothing to escalate still takes the hard fallback', () => {
	const nothing = JSON.parse(NANO_MISLABELLED_ESCALATION);
	nothing.should_escalate = false;
	nothing.explicit_agent_request = false;
	nothing.behaviour_escalation = false;
	const result = parseEnrichmentResult(JSON.stringify(nothing), 'raw message');
	assert.equal(result.parse_failed, true);
	assert.equal(result.should_escalate, false);
	assert.equal(result.rewritten_question, 'raw message');
});

check('a salvageable reply still wins over the escalation rescue', () => {
	const withReply = JSON.parse(NANO_MISLABELLED_ESCALATION);
	withReply.response = 'Let me get someone for you.';
	const result = parseEnrichmentResult(JSON.stringify(withReply), 'Talk to an agentt');
	assert.equal(result.type, 'passthrough');
	assert.equal(result.response, 'Let me get someone for you.');
	assert.equal(result.should_escalate, true);
});

// The chain must now ACCEPT the rescued turn rather than burning the fallback.
await (async () => {
	const { result, calls } = await withFetch(
		async (url) => (url.includes('deepseek') ? okResponse(NANO_MISLABELLED_ESCALATION) : okResponse(TURN_JSON)),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	const turn = result as Awaited<ReturnType<typeof preprocessConversationTurn>>;
	check('a mislabelled escalation from the PRIMARY stops the chain, no fallback spent', () => {
		assert.equal(calls.length, 1);
		assert.ok(calls[0].includes('deepseek'));
		assert.equal(turn?.provider, 'deepseek');
		assert.equal(shouldTriggerEscalation(turn!), true);
	});
})();

// The case that started this: the LAST provider mislabels and there is no
// safety net left. Previously null — the customer was answered by the bot.
await (async () => {
	const { result } = await withFetch(
		async (url) => (url.includes('deepseek') ? new Response('{}', { status: 503 }) : okResponse(NANO_MISLABELLED_ESCALATION)),
		() => preprocessConversationTurn(BOTH_KEYS, 'ds', TYPO_INPUT),
	);
	const turn = result as Awaited<ReturnType<typeof preprocessConversationTurn>>;
	check('DeepSeek down + a mislabelled OpenAI turn still reaches a human', () => {
		assert.notEqual(turn, null);
		assert.equal(turn?.provider, 'openai');
		assert.equal(turn?.explicit_agent_request, true);
		assert.equal(shouldTriggerEscalation(turn!), true);
	});
})();

// ── the last messages a short reply is answering ──
check('the user prompt shows the question a bare "thats it." is replying to', () => {
	const prompt = buildQuestionEnrichmentUserPrompt({
		currentMessage: 'thats it.',
		conversationSummary: 'Customer asked to speak to someone; a support ticket was raised.',
		recentMessages: [
			{ role: 'customer', content: 'Can I speak to someone' },
			{ role: 'notice', content: "I've created support ticket TKT-01024. Is there anything else I can help you with?" },
		],
	});
	assert.ok(prompt.includes('# Last Messages'));
	assert.ok(prompt.includes('Notice: I\'ve created support ticket TKT-01024. Is there anything else I can help you with?'));
	// The messages sit between the summary and the question, so the question stays last.
	assert.ok(prompt.indexOf('## Summary') < prompt.indexOf('# Last Messages'));
	assert.ok(prompt.indexOf('# Last Messages') < prompt.indexOf('# Customer Question'));
});

check('without recent messages the user prompt is unchanged', () => {
	const bare = buildQuestionEnrichmentUserPrompt({ currentMessage: 'hi', conversationSummary: '' });
	assert.ok(!bare.includes('# Last Messages'));
	assert.equal(bare, buildQuestionEnrichmentUserPrompt({ currentMessage: 'hi', conversationSummary: '', recentMessages: [] }));
});

console.log(`\n${passed} escalation-detector checks passed`);
