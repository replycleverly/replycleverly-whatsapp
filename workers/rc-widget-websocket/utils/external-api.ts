import { GoogleGenAI } from '@google/genai';
import { GEMINI_CONFIG } from './gemini/gemini';
import { queryPgRead, withWritePgClient } from './pg';
import { buildToolset, comparePlannerDecisions, decisionFromFunctionCalls } from './external-api-tools';
import { createLogger } from './logger';
import {
	buildRequest,
	isCustomerFacing,
	MAX_RESPONSE_BYTES,
	normalizeHeaders,
	normalizeParameters,
	normalizeResponseFields,
	paramLabel,
	parsePlannerReply,
	resolveArguments,
	summarizeResponse,
	HTTP_METHODS,
	type ApiConnection,
	type ApiOperation,
	type BuiltRequest,
	type CallOutcome,
	type OperationParam,
	type PlannerDecision,
} from './external-api-request';
import {
	runExternalApiTurnWith,
	type ExecutionResult,
	type ExternalApiCatalog,
	type ExternalApiTurnInput,
	type ExternalApiTurnResult,
	type PlanInput,
} from './external-api-turn';

export type { ExternalApiTurnResult } from './external-api-turn';

const log = createLogger('external_api');

/**
 * Live data and actions from the team's External API connections (dashboard →
 * Settings → API & Webhooks). Shared by every channel: the widget, WhatsApp,
 * Telegram, Instagram… all reach the AI through ChatRoom.triggerBotResponse →
 * generateChatAnswer, which calls `runExternalApiTurn` once per AI turn.
 *
 *   1. Load the team's ACTIVE operations of ACTIVE connections. A connection
 *      with no operations at all is offered as one legacy "GET a path"
 *      operation, so connections created before operations existed still work.
 *   2. Continue an in-progress request (Durable Object state): a pending
 *      confirmation is answered by a strict, deterministic yes/no read — a
 *      model never decides that the customer agreed.
 *   3. Otherwise a planner LLM call picks at most ONE operation and proposes
 *      values for its customer-supplied inputs. It proposes; it never builds.
 *   4. Inputs are resolved and validated (utils/external-api-request.ts).
 *      Missing or invalid → the AI asks for exactly those. An action that
 *      needs confirmation → the AI shows the exact details and asks; the
 *      values are frozen until a "yes".
 *   5. The request is built from configuration, sent with the Vault-held
 *      credential (auth always wins over static headers), https only,
 *      same-origin, no redirects, timeout, capped response. A GET lookup may
 *      be retried once on a transient failure; an action never is.
 *   6. The outcome goes back to the answer prompt as data (`liveData`) plus a
 *      directive saying what this reply must do — e.g. never claim a booking
 *      succeeded unless the provider confirmed it.
 *
 * Fail-quiet for lookups: anything unexpected degrades to "answer from the
 * knowledge base". Actions are the exception — an action whose outcome is
 * unknown is reported as unknown, never as failed (a retry could duplicate it)
 * and never as done.
 */

// ─── Loading ────────────────────────────────────────────────────────────────

type ConnectionRow = {
	id: string;
	team_id: string;
	name: string;
	base_url: string;
	auth_type: string;
	auth_header: string | null;
	description: string | null;
	default_headers: unknown;
	is_active: boolean;
};

type OperationRow = {
	id: string;
	connection_id: string;
	name: string;
	description: string;
	method: string;
	path: string;
	interaction_type: string;
	parameters: unknown;
	headers: unknown;
	body_type: string;
	body_template: string | null;
	response_fields: unknown;
	response_instructions: string | null;
	requires_confirmation: boolean;
	send_idempotency_key: boolean;
	timeout_ms: number;
	is_active: boolean;
};

type SecretRow = { decrypted_secret: string };

const LEGACY_PREFIX = 'legacy:';
const PLANNER_MAX_OUTPUT_TOKENS = 400;
const PLANNER_CONTEXT_CHARS = 4_000;

function toConnection(row: ConnectionRow): ApiConnection {
	return {
		id: row.id,
		teamId: row.team_id,
		name: row.name,
		baseUrl: row.base_url,
		authType: row.auth_type,
		authHeader: row.auth_header,
		description: row.description,
		defaultHeaders: normalizeHeaders(row.default_headers, row.auth_header),
	};
}

export function toOperation(row: OperationRow, connection: ApiConnection): ApiOperation {
	const method = (HTTP_METHODS as readonly string[]).includes(row.method) ? (row.method as ApiOperation['method']) : 'GET';
	return {
		id: row.id,
		connectionId: row.connection_id,
		name: row.name,
		description: row.description,
		method,
		path: row.path,
		interactionType: row.interaction_type === 'action' ? 'action' : 'read',
		parameters: normalizeParameters(row.parameters),
		headers: normalizeHeaders(row.headers, connection.authHeader),
		bodyType: row.body_type === 'json' || row.body_type === 'form' ? row.body_type : 'none',
		bodyTemplate: row.body_template,
		responseFields: normalizeResponseFields(row.response_fields),
		responseInstructions: row.response_instructions,
		// A read never needs confirming; an action follows its setting.
		requiresConfirmation: row.interaction_type === 'action' && row.requires_confirmation !== false,
		sendIdempotencyKey: row.send_idempotency_key !== false,
		timeoutMs: Math.min(Math.max(Number(row.timeout_ms) || 10_000, 1_000), 20_000),
	};
}

/** The pre-operations behaviour for a connection that has none. */
export function legacyOperation(connection: ApiConnection): ApiOperation {
	return {
		id: `${LEGACY_PREFIX}${connection.id}`,
		connectionId: connection.id,
		name: connection.name,
		description: connection.description?.trim() || 'No description provided.',
		method: 'GET',
		path: '/',
		interactionType: 'read',
		parameters: [
			{
				name: 'path',
				label: 'path',
				location: 'path',
				type: 'string',
				required: true,
				description:
					'GET path relative to the API base URL, query string allowed, e.g. "/orders/12345" — only a path the purpose above clearly supports',
				source: 'customer',
				value: null,
				options: [],
				pattern: null,
			},
		],
		headers: [],
		bodyType: 'none',
		bodyTemplate: null,
		responseFields: [],
		responseInstructions: null,
		requiresConfirmation: false,
		sendIdempotencyKey: false,
		timeoutMs: 8_000,
		legacy: true,
	};
}

const CONNECTION_COLUMNS = `c.id, c.team_id, c.name, c.base_url, c.auth_type, c.auth_header, c.description, c.default_headers, c.is_active`;
const OPERATION_COLUMNS = `o.id, o.connection_id, o.name, o.description, o.method, o.path, o.interaction_type, o.parameters, o.headers,
	o.body_type, o.body_template, o.response_fields, o.response_instructions, o.requires_confirmation, o.send_idempotency_key,
	o.timeout_ms, o.is_active`;

export async function loadExternalApiCatalog(env: Env, teamId: string): Promise<ExternalApiCatalog> {
	const connRes = await queryPgRead<ConnectionRow>(
		env,
		`SELECT ${CONNECTION_COLUMNS} FROM external_api_connections c WHERE c.team_id = $1 AND c.is_active = true ORDER BY c.created_at ASC`,
		[teamId],
	);
	const connections = new Map(connRes.rows.map((row) => [row.id, toConnection(row)]));
	if (connections.size === 0) return { connections, operations: [] };

	// ALL operations (active or not): a connection whose operations are merely
	// disabled must NOT fall back to the free-path legacy mode.
	const opRes = await queryPgRead<OperationRow>(
		env,
		`SELECT ${OPERATION_COLUMNS} FROM external_api_operations o WHERE o.team_id = $1 ORDER BY o.created_at ASC`,
		[teamId],
	);
	const withOperations = new Set(opRes.rows.map((row) => row.connection_id));
	const operations: ApiOperation[] = [];
	for (const row of opRes.rows) {
		const connection = connections.get(row.connection_id);
		if (row.is_active && connection) operations.push(toOperation(row, connection));
	}
	for (const connection of connections.values()) {
		if (!withOperations.has(connection.id)) operations.push(legacyOperation(connection));
	}
	return { connections, operations };
}

/**
 * One operation (or a legacy connection) of THIS team, active or not — for the
 * dashboard's test button. Team scoping is in the SQL, not after it.
 */
export async function loadOperationForTest(
	env: Env,
	teamId: string,
	target: { operationId?: string | null; connectionId?: string | null },
): Promise<{ connection: ApiConnection; operation: ApiOperation | null } | null> {
	if (target.operationId) {
		const res = await queryPgRead<OperationRow & { c: ConnectionRow }>(
			env,
			`SELECT ${OPERATION_COLUMNS}, row_to_json(c) AS c
			   FROM external_api_operations o
			   JOIN external_api_connections c ON c.id = o.connection_id AND c.team_id = o.team_id
			  WHERE o.id = $1 AND o.team_id = $2
			  LIMIT 1`,
			[target.operationId, teamId],
		);
		const row = res.rows[0];
		if (!row) return null;
		const connection = toConnection(row.c);
		return { connection, operation: toOperation(row, connection) };
	}
	if (target.connectionId) {
		const res = await queryPgRead<ConnectionRow>(
			env,
			`SELECT ${CONNECTION_COLUMNS} FROM external_api_connections c WHERE c.id = $1 AND c.team_id = $2 LIMIT 1`,
			[target.connectionId, teamId],
		);
		const row = res.rows[0];
		return row ? { connection: toConnection(row), operation: null } : null;
	}
	return null;
}

/** Platform kill switch for actions. Missing row / failed read = ON (fail open, like every app_config switch). */
async function areActionsEnabled(env: Env): Promise<boolean> {
	try {
		const res = await queryPgRead<{ value: unknown }>(env, `SELECT value FROM app_config WHERE key = $1 LIMIT 1`, [
			'external_api.actions_enabled',
		]);
		const row = res.rows[0];
		return row ? row.value !== false : true;
	} catch (error) {
		log.warn('kill_switch_read_failed_defaulting_on', { fn: 'areActionsEnabled', error });
		return true;
	}
}

// ─── Executing ──────────────────────────────────────────────────────────────

/** Vault-held credential → auth headers. Never logged, never returned. */
async function resolveAuthHeaders(env: Env, connection: ApiConnection): Promise<Record<string, string> | null> {
	if (connection.authType === 'NONE') return {};
	const res = await queryPgRead<SecretRow>(env, `SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1`, [
		`external_api_${connection.teamId}_${connection.id}`,
	]);
	const secret = res.rows[0]?.decrypted_secret;
	if (!secret) {
		log.warn('no_vault_credential_for_connection', { connectionId: connection.id });
		return null;
	}
	switch (connection.authType) {
		case 'BEARER':
			return { Authorization: `Bearer ${secret}` };
		case 'BASIC':
			try {
				return { Authorization: `Basic ${btoa(secret)}` };
			} catch {
				return { Authorization: `Basic ${btoa(unescape(encodeURIComponent(secret)))}` };
			}
		case 'HEADER':
			return connection.authHeader ? { [connection.authHeader]: secret } : null;
		default:
			return null;
	}
}

async function readCapped(res: Response): Promise<{ text: string; truncated: boolean }> {
	if (!res.body) return { text: '', truncated: false };
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let text = '';
	let bytes = 0;
	let truncated = false;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		bytes += value.byteLength;
		if (bytes > MAX_RESPONSE_BYTES) {
			truncated = true;
			const keep = value.byteLength - (bytes - MAX_RESPONSE_BYTES);
			text += decoder.decode(value.subarray(0, Math.max(keep, 0)));
			await reader.cancel().catch(() => {});
			break;
		}
		text += decoder.decode(value, { stream: true });
	}
	return { text, truncated };
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

/**
 * Send a built request. A GET lookup is retried ONCE on a network error or a
 * transient status; anything else (and every action) is sent exactly once —
 * a POST that timed out may well have been carried out.
 */
export async function executeBuiltRequest(
	env: Env,
	connection: ApiConnection,
	operation: ApiOperation,
	built: BuiltRequest,
): Promise<ExecutionResult> {
	const start = Date.now();
	const auth = await resolveAuthHeaders(env, connection);
	if (auth === null) {
		return { outcome: 'auth_error', httpStatus: null, durationMs: Date.now() - start, data: null, providerMessage: null, attempts: 0 };
	}
	const retryable = operation.interactionType === 'read' && built.method === 'GET';
	let attempts = 0;
	for (;;) {
		attempts += 1;
		try {
			const res = await fetch(built.url, {
				method: built.method,
				// Auth LAST: no configured header can replace it.
				headers: { ...built.headers, ...auth },
				body: built.body ?? undefined,
				// A redirect could hop off-origin; report it instead of following.
				redirect: 'manual',
				signal: AbortSignal.timeout(operation.timeoutMs),
			});
			if (retryable && attempts === 1 && RETRYABLE_STATUS.has(res.status)) {
				await res.body?.cancel().catch(() => {});
				const retryAfter = Number(res.headers.get('retry-after'));
				await new Promise((resolve) =>
					setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 1_500) : 400),
				);
				continue;
			}
			const { text, truncated } = await readCapped(res);
			const summary = summarizeResponse(
				{ status: res.status, contentType: res.headers.get('content-type'), body: text, truncated },
				operation,
			);
			return { ...summary, httpStatus: res.status, durationMs: Date.now() - start, attempts };
		} catch (error) {
			const name = (error as { name?: unknown } | null)?.name;
			const timedOut = name === 'TimeoutError' || name === 'AbortError';
			if (retryable && attempts === 1 && !timedOut) continue;
			return {
				outcome: timedOut ? 'timeout' : 'network_error',
				httpStatus: null,
				durationMs: Date.now() - start,
				data: null,
				providerMessage: null,
				attempts,
			};
		}
	}
}

/** Safe diagnostics for the dashboard — no values, no bodies. */
export async function recordOperationCall(
	env: Env,
	operationId: string,
	result: { httpStatus: number | null; outcome: CallOutcome },
): Promise<void> {
	if (operationId.startsWith(LEGACY_PREFIX)) return;
	try {
		await withWritePgClient(
			env,
			`UPDATE external_api_operations SET last_called_at = now(), last_status = $2, last_outcome = $3 WHERE id = $1`,
			[operationId, result.httpStatus, result.outcome],
		);
	} catch (error) {
		log.warn('record_operation_call_failed', { operationId, error });
	}
}

// ─── Planning ───────────────────────────────────────────────────────────────

function describeInput(param: OperationParam): string {
	const parts = [param.type, param.required ? 'required' : 'optional'];
	let line = `    - ${param.name} (${parts.join(', ')})`;
	if (param.label && param.label !== param.name) line += ` "${param.label}"`;
	if (param.description) line += `: ${param.description}`;
	if (param.options.length > 0) line += ` [one of: ${param.options.join(', ')}]`;
	if (param.source.startsWith('contact_')) line += " [the customer's own contact detail]";
	return line;
}

function describeOperation(operation: ApiOperation): string {
	const inputs = operation.parameters.filter(isCustomerFacing);
	return [
		`- id: ${operation.id}`,
		`  name: ${operation.name}`,
		`  kind: ${operation.interactionType === 'action' ? "action (changes something in the business's system)" : 'read (looks up information)'}`,
		`  purpose: ${operation.description.trim()}`,
		inputs.length > 0 ? `  inputs:\n${inputs.map(describeInput).join('\n')}` : '  inputs: none',
	].join('\n');
}

/** The in-progress request, as the planner is told about it. Empty when there is none. */
function pendingBlockFor(input: PlanInput): string {
	const pending = input.state ? input.operations.find((operation) => operation.id === input.state!.operationId) : null;
	return input.state && pending
		? `\nIn-progress request: the customer is in the middle of "${pending.name}" (id ${pending.id}). Values gathered so far: ${JSON.stringify(
				input.state.values,
			)}. ${input.state.stage === 'confirming' ? 'They were just asked to confirm these details.' : 'Some details were still missing.'}
If the latest message continues or changes that request, choose the same operation and include every new or changed value. If the customer clearly moved on to something else, choose another operation or none.\n`
		: '';
}

function knownBlockFor(input: PlanInput): string {
	return input.known && (input.known.name || input.known.email || input.known.phone)
		? `\nKnown customer details: ${JSON.stringify(input.known)}\n`
		: '';
}

/**
 * Which planner runs:
 *   'json'   — the JSON-prompt planner (default; also anything unrecognised).
 *   'tools'  — native Gemini function calling: operations are declared as tools.
 *   'shadow' — runs BOTH and logs how they differ (`planner_shadow`), but acts
 *              only on the JSON planner's decision. Customers see no change; it
 *              doubles the planner's model calls, so it is for staging and short
 *              production samples, not a standing setting.
 * Unset means 'json', so shipping this code changes nothing until the
 * EXTERNAL_API_PLANNER var is set.
 */
type PlannerMode = 'json' | 'tools' | 'shadow';
function plannerMode(env: unknown): PlannerMode {
	const mode = (env as { EXTERNAL_API_PLANNER?: string } | null)?.EXTERNAL_API_PLANNER?.trim().toLowerCase();
	return mode === 'tools' || mode === 'shadow' ? mode : 'json';
}

async function planOperation(apiKey: string, input: PlanInput): Promise<PlannerDecision | undefined> {
	const pendingBlock = pendingBlockFor(input);
	const known = knownBlockFor(input);
	const context = input.context.length > PLANNER_CONTEXT_CHARS ? input.context.slice(-PLANNER_CONTEXT_CHARS) : input.context;

	const prompt = `You connect customer-support conversations to a business's configured API operations.

Decide whether the customer's latest message, read in the context of the conversation, needs ONE of the operations below — to look up live information (order status, availability, an existing booking…) or to carry out something the customer asked for. Questions answerable from general business knowledge (policies, opening hours, product descriptions) do NOT need an operation.

Operations:
${input.operations.map(describeOperation).join('\n')}
${pendingBlock}${known}
Conversation so far:
${context.trim() || '(none)'}

Customer's latest message: ${input.message.trim()}

Today's date (UTC): ${new Date().toISOString().slice(0, 10)}

Reply with JSON only: {"operation_id": string or null, "arguments": {"<input name>": value}}
Rules:
- "arguments" holds ONLY values the customer actually stated in this conversation, or the known customer details above. Never guess, invent, or use placeholder or example values; leave out anything not stated.
- Use each input's type: dates as YYYY-MM-DD, date-times as YYYY-MM-DDTHH:MM, numbers as numbers, and an exact listed option when options are given.
- Choose the operation even when some required inputs are still missing — the system will ask the customer for them.
- Choose an action only when the customer wants that action carried out, not when they merely ask about it.
- When unsure, reply {"operation_id": null, "arguments": {}}.`;

	try {
		const ai = new GoogleGenAI({ apiKey });
		const result = await ai.models.generateContent({
			model: GEMINI_CONFIG.GENERATION_MODEL,
			contents: prompt,
			config: { temperature: 0, maxOutputTokens: PLANNER_MAX_OUTPUT_TOKENS, responseMimeType: 'application/json' },
		});
		return parsePlannerReply(result.text, new Set(input.operations.map((operation) => operation.id)));
	} catch (error) {
		log.warn('planner_failed', { fn: 'planOperation', error });
		// Undefined = "could not decide" (keep any in-progress request);
		// null = "decided: no operation".
		return undefined;
	}
}

/**
 * The same job as `planOperation`, through native function calling. The
 * operations are declared as tools instead of being listed in the prompt, so
 * argument types and enums are enforced by the API. The model still only
 * proposes: what comes back is the same `PlannerDecision`, and every value goes
 * through `resolveArguments` and the confirmation gate exactly as before.
 *
 * `mode: 'AUTO'` lets the model answer without a call ("no operation").
 */
async function planOperationWithTools(apiKey: string, input: PlanInput): Promise<PlannerDecision | undefined> {
	const toolset = buildToolset(input.operations);
	const context = input.context.length > PLANNER_CONTEXT_CHARS ? input.context.slice(-PLANNER_CONTEXT_CHARS) : input.context;

	const systemInstruction = `You connect customer-support conversations to a business's configured API operations, which are available to you as functions.

Decide whether the customer's latest message, read in the context of the conversation, needs ONE of them — to look up live information (order status, availability, an existing booking…) or to carry out something the customer asked for. Questions answerable from general business knowledge (policies, opening hours, product descriptions) need NO function: do not call one.

Rules:
- Pass ONLY values the customer actually stated in this conversation, or the known customer details. Never guess, invent, or use placeholder or example values; leave out anything not stated.
- Call the function even when some of its inputs are still missing: the system will ask the customer for them.
- Call an action only when the customer wants that action carried out, not when they merely ask about it.
- When unsure, call nothing.
${pendingBlockFor(input)}${knownBlockFor(input)}
Today's date (UTC): ${new Date().toISOString().slice(0, 10)}`;

	const contents = `Conversation so far:\n${context.trim() || '(none)'}\n\nCustomer's latest message: ${input.message.trim()}`;

	try {
		const ai = new GoogleGenAI({ apiKey });
		const result = await ai.models.generateContent({
			model: GEMINI_CONFIG.GENERATION_MODEL,
			contents,
			config: {
				systemInstruction,
				temperature: 0,
				maxOutputTokens: PLANNER_MAX_OUTPUT_TOKENS,
				// Declarations use the SDK's OpenAPI-subset shape; the string literals
				// match its `Type` enum, so a cast is all the SDK's types need.
				tools: [{ functionDeclarations: toolset.declarations as never }],
				toolConfig: { functionCallingConfig: { mode: 'AUTO' as never } },
			},
		});
		const decision = decisionFromFunctionCalls(result.functionCalls, toolset);
		log.info('planner_tool_decision', {
			fn: 'planOperationWithTools',
			called: result.functionCalls?.map((call) => call.name) ?? [],
			operationId: decision?.operationId ?? null,
			status: 'success',
		});
		return decision;
	} catch (error) {
		log.warn('planner_failed', { fn: 'planOperationWithTools', error });
		// Same contract as the JSON planner: undefined = "could not decide".
		return undefined;
	}
}

/**
 * Both planners on the same turn, concurrently; the JSON planner's decision is
 * the one returned. The tools planner can never change what happens: it is
 * measured and logged. `planOperation*` already turn their own errors into
 * `undefined`, so a failure here is a `*_failed` verdict, not an exception.
 *
 * What is logged is names and counts, never the customer's words or argument
 * values (see `comparePlannerDecisions`).
 */
async function planInShadow(
	apiKey: string,
	input: PlanInput,
	ctx: { teamId: string; conversationId: string | null },
): Promise<PlannerDecision | undefined> {
	const timed = async (run: () => Promise<PlannerDecision | undefined>) => {
		const start = Date.now();
		const value = await run();
		return { value, ms: Date.now() - start };
	};
	const [json, tools] = await Promise.all([timed(() => planOperation(apiKey, input)), timed(() => planOperationWithTools(apiKey, input))]);
	const comparison = comparePlannerDecisions(json.value, tools.value);
	log.info('planner_shadow', {
		fn: 'planInShadow',
		teamId: ctx.teamId,
		conversationId: ctx.conversationId,
		...comparison,
		jsonOperationId: json.value?.operationId ?? null,
		toolsOperationId: tools.value?.operationId ?? null,
		jsonMs: json.ms,
		toolsMs: tools.ms,
		operations: input.operations.length,
		pendingStage: input.state?.stage ?? null,
		status: 'success',
	});
	return json.value;
}

// ─── One AI turn ────────────────────────────────────────────────────────────

/**
 * Everything external for one AI turn — the state machine lives in
 * utils/external-api-turn.ts; this wires it to the database, the planner and
 * the network. Never throws.
 */
export async function runExternalApiTurn(input: ExternalApiTurnInput & { env: Env; apiKey: string }): Promise<ExternalApiTurnResult> {
	const { env, apiKey, ...turn } = input;
	return runExternalApiTurnWith(turn, {
		loadCatalog: () => loadExternalApiCatalog(env, input.teamId),
		plan: (plan) => {
			const mode = plannerMode(env);
			if (mode === 'tools') return planOperationWithTools(apiKey, plan);
			if (mode === 'shadow') return planInShadow(apiKey, plan, { teamId: turn.teamId, conversationId: turn.conversationId });
			return planOperation(apiKey, plan);
		},
		execute: (connection, operation, request) => executeBuiltRequest(env, connection, operation, request),
		actionsEnabled: () => areActionsEnabled(env),
		newKey: () => crypto.randomUUID(),
	});
}

// ─── Dashboard test runs ────────────────────────────────────────────────────

export type TestRunResult = {
	ok: boolean;
	outcome: CallOutcome | 'invalid_input';
	httpStatus: number | null;
	durationMs: number | null;
	/** Method + URL with the values filled in (they are the tester's own sample values). */
	request: string | null;
	/** What the AI would be handed (redacted, trimmed, capped). */
	preview: string | null;
	message: string | null;
	missing: string[];
	invalid: { name: string; reason: string }[];
};

/**
 * Run one operation with sample inputs from the dashboard, through exactly the
 * same build/send/summarise path as a live chat. No planner, no conversation:
 * the business supplies every value, and actions are really sent (the
 * dashboard confirms that with the user before calling this).
 */
export async function runOperationTest(
	env: Env,
	connection: ApiConnection,
	operation: ApiOperation,
	inputs: Record<string, unknown>,
): Promise<TestRunResult> {
	const resolved = resolveArguments({ operation, proposed: inputs, conversationId: 'test-conversation' });
	if (resolved.missing.length > 0 || resolved.invalid.length > 0 || resolved.unavailable.length > 0) {
		return {
			ok: false,
			outcome: 'invalid_input',
			httpStatus: null,
			durationMs: null,
			request: null,
			preview: null,
			message:
				resolved.unavailable.length > 0
					? `A fixed input has no value: ${resolved.unavailable.map(paramLabel).join(', ')}.`
					: 'Fill in the required inputs.',
			missing: [...resolved.missing, ...resolved.unavailable].map((param) => param.name),
			invalid: resolved.invalid.map(({ param, reason }) => ({ name: param.name, reason })),
		};
	}
	const built = buildRequest(connection, operation, resolved.values, {
		idempotencyKey: operation.interactionType === 'action' ? crypto.randomUUID() : null,
	});
	if (!built.ok) {
		return {
			ok: false,
			outcome: 'blocked',
			httpStatus: null,
			durationMs: null,
			request: null,
			preview: null,
			message: built.reason,
			missing: [],
			invalid: [],
		};
	}
	const result = await executeBuiltRequest(env, connection, operation, built.request);
	await recordOperationCall(env, operation.id, result);
	log.info('external_api_test_called', {
		teamId: connection.teamId,
		operationId: operation.id,
		target: built.request.logTarget,
		outcome: result.outcome,
		httpStatus: result.httpStatus,
		durationMs: result.durationMs,
	});
	return {
		ok: result.outcome === 'success' || result.outcome === 'empty',
		outcome: result.outcome,
		httpStatus: result.httpStatus,
		durationMs: result.durationMs,
		request: `${built.request.method} ${built.request.url}`,
		preview: result.data,
		message: result.providerMessage,
		missing: [],
		invalid: [],
	};
}

/**
 * "Test connection": one GET of the base URL with the connection's auth. Any
 * HTTP answer proves the host is reachable from where live calls run; 401/403
 * means the credential was refused.
 */
export async function runConnectionTest(env: Env, connection: ApiConnection): Promise<TestRunResult> {
	const probe = legacyOperation(connection);
	const base = new URL(connection.baseUrl);
	const built = buildRequest(connection, probe, { path: base.pathname || '/' });
	if (!built.ok) {
		return {
			ok: false,
			outcome: 'blocked',
			httpStatus: null,
			durationMs: null,
			request: null,
			preview: null,
			message: built.reason,
			missing: [],
			invalid: [],
		};
	}
	const result = await executeBuiltRequest(env, connection, { ...probe, interactionType: 'action' }, built.request);
	const reachable = result.httpStatus !== null && result.outcome !== 'auth_error';
	try {
		await withWritePgClient(
			env,
			`UPDATE external_api_connections SET last_test_at = now(), last_test_status = $2, last_test_message = $3 WHERE id = $1`,
			[connection.id, result.httpStatus ?? 0, result.outcome],
		);
	} catch (error) {
		log.warn('record_connection_test_failed', { connectionId: connection.id, error });
	}
	return {
		ok: reachable,
		outcome: result.outcome,
		httpStatus: result.httpStatus,
		durationMs: result.durationMs,
		request: `GET ${built.request.url}`,
		preview: null,
		message: result.providerMessage,
		missing: [],
		invalid: [],
	};
}
