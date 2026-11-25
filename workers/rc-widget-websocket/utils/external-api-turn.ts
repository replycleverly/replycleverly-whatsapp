/**
 * External API — the per-turn state machine, with its I/O injected.
 *
 * utils/external-api.ts wires the real dependencies (database catalog, the
 * Gemini planner, the guarded fetch, the app_config kill switch); the tests
 * (utils/external-api-turn.test.ts) wire fakes, which is what lets the
 * conversation rules be pinned without a network:
 *
 *   • a required input that is missing is ASKED for, never guessed;
 *   • an action that needs confirmation is NOT sent until a bare "yes", and
 *     what is sent is exactly what was shown — not a re-planned version;
 *   • a second "yes" while the action is in flight does not send it again;
 *   • an action whose outcome is unknown (timeout) is reported as unknown —
 *     not retried, not called a failure, not called a success;
 *   • a stateless caller (test chat, drafts) never sends an action at all.
 *
 * Dependency-free (beyond the logger) so it runs under
 * `node --experimental-strip-types utils/external-api-turn.test.ts`.
 */

import { createLogger } from './logger.ts';
import {
	buildRequest,
	describeValues,
	EXECUTING_STALE_MS,
	isFlowStale,
	isOutcomeUnknown,
	paramLabel,
	pruneCallLog,
	rateLimitProblem,
	readConfirmation,
	resolveArguments,
	sameRequest,
	type ApiConnection,
	type ApiOperation,
	type ArgValues,
	type BuiltRequest,
	type CallLog,
	type CallOutcome,
	type ExternalApiFlowState,
	type KnownContact,
	type OperationParam,
	type PlannerDecision,
} from './external-api-request.ts';

const log = createLogger('external_api');

export type ExternalApiCatalog = {
	connections: Map<string, ApiConnection>;
	/** What the AI may call: active operations + one legacy entry per operation-less connection. */
	operations: ApiOperation[];
};

export type ExecutionResult = {
	outcome: CallOutcome;
	httpStatus: number | null;
	durationMs: number;
	data: string | null;
	providerMessage: string | null;
	attempts: number;
};

/** What the planner is shown for one turn. */
export type PlanInput = {
	operations: ApiOperation[];
	state: ExternalApiFlowState | null;
	context: string;
	message: string;
	known: KnownContact | null;
};

export type ExternalApiTurnDeps = {
	loadCatalog: () => Promise<ExternalApiCatalog>;
	/** Undefined = could not decide (keep any in-progress request); null = no operation. */
	plan: (input: PlanInput) => Promise<PlannerDecision | undefined>;
	execute: (connection: ApiConnection, operation: ApiOperation, request: BuiltRequest) => Promise<ExecutionResult>;
	actionsEnabled: () => Promise<boolean>;
	newKey: () => string;
};

// ─── What the reply must do ─────────────────────────────────────────────────

const NEVER_INTERNALS = 'Never mention APIs, endpoints, systems, HTTP status codes or error codes to the customer.';

function list(lines: string[]): string {
	return lines.map((line) => `- ${line}`).join('\n');
}

const directives = {
	ask(operation: ApiOperation, missing: OperationParam[], invalid: { param: OperationParam; reason: string }[]): string {
		const lines = [
			...missing.map(
				(param) =>
					`${paramLabel(param)}${param.description ? ` (${param.description})` : ''}${param.options.length ? ` — one of: ${param.options.join(', ')}` : ''}`,
			),
			...invalid.map(({ param, reason }) => `${paramLabel(param)} — what they gave ${reason}; ask them to check it`),
		];
		return `To ${operation.interactionType === 'action' ? 'complete' : 'look up'} "${operation.name}" you still need these details from the customer:\n${list(lines)}\nAsk for them in ONE short, friendly message. Do not ask for anything else already given in the conversation. Do not say you have looked anything up or done anything yet. ${NEVER_INTERNALS}`;
	},
	confirm(operation: ApiOperation, lines: string[]): string {
		return `The customer wants "${operation.name}". Before it is submitted, they must confirm. Show them EXACTLY these details (translate the labels into their language, keep the values as they are):\n${list(lines)}\nThen ask them to reply "yes" to confirm, or tell you what to change. Do NOT say it has been done, booked, created or submitted — nothing has been sent yet. ${NEVER_INTERNALS}`;
	},
	cancelled(operation: ApiOperation): string {
		return `The customer chose not to go ahead with "${operation.name}". Nothing was submitted. Acknowledge that briefly and ask if there is anything else you can help with. ${NEVER_INTERNALS}`;
	},
	inFlight(operation: ApiOperation): string {
		return `The customer's "${operation.name}" request is being processed right now. Tell them it is in progress and you will confirm shortly. Do NOT submit it again and do not say it has completed. ${NEVER_INTERNALS}`;
	},
	unknownOutcome(operation: ApiOperation): string {
		return `The "${operation.name}" request was sent, but no confirmation came back in time, so it is NOT known whether it went through. Tell the customer honestly that you could not confirm it yet, that it may or may not have been completed, and that they should NOT submit it again — the team will check and follow up. Never say it failed or that it succeeded. ${NEVER_INTERNALS}`;
	},
	done(operation: ApiOperation, hasData: boolean): string {
		return `The "${operation.name}" request was submitted and the business's system CONFIRMED it succeeded. Tell the customer it is done${
			hasData ? ', and give them any reference, confirmation or booking number and key details from the Live System Data' : ''
		}. Do not invent a reference that is not in the data. ${NEVER_INTERNALS}`;
	},
	rejected(operation: ApiOperation, message: string | null, outcome: CallOutcome): string {
		const why =
			outcome === 'conflict'
				? 'it conflicts with something that already exists (for example, it is no longer available or was already done)'
				: 'some of the details were not accepted';
		return `"${operation.name}" was NOT completed: ${why}.${message ? ` The system said: "${message}".` : ''} Explain this simply, help the customer correct the details or choose something else, and do not say it was done. ${NEVER_INTERNALS}`;
	},
	notFound(operation: ApiOperation, lines: string[]): string {
		return `No matching record was found for "${operation.name}" with these details:\n${list(lines)}\nTell the customer you could not find it and ask them to double-check the details. Do not guess or make up any information. ${NEVER_INTERNALS}`;
	},
	unavailable(operation: ApiOperation, action: boolean): string {
		return action
			? `"${operation.name}" could NOT be completed right now because the business's system is temporarily unavailable. It was not submitted. Apologise, do not blame the customer, do not promise it is done, and offer to have the team help or to try again later. ${NEVER_INTERNALS}`
			: `The live information for "${operation.name}" is temporarily unavailable. Apologise briefly, do not guess or make up the information, and offer to help another way or to try again later. ${NEVER_INTERNALS}`;
	},
	rateLimited(): string {
		return `Live lookups and requests are temporarily paused in this conversation because too many were made in a short time. Apologise briefly and offer to help another way or to try again in a few minutes. Do not say anything was looked up or done. ${NEVER_INTERNALS}`;
	},
	actionsPaused(operation: ApiOperation): string {
		return `"${operation.name}" cannot be carried out through chat at the moment. Nothing was submitted. Apologise and offer to have the team help. ${NEVER_INTERNALS}`;
	},
	preview(operation: ApiOperation, lines: string[]): string {
		return `Preview only — nothing is submitted from here; actions run only in a live AI conversation. Say briefly that in a live chat the AI would now ask the customer to confirm and then submit "${operation.name}" with:\n${list(lines)}`;
	},
	setup(operation: ApiOperation): string {
		return `"${operation.name}" cannot be used right now because of a setup problem on the business's side. Do not attempt it, do not guess any information, apologise and offer to help another way. ${NEVER_INTERNALS}`;
	},
};

// ─── One AI turn ────────────────────────────────────────────────────────────

export type ExternalApiTurnInput = {
	teamId: string;
	/** The customer's raw message this turn. */
	message: string;
	/** Summary and/or recent history as plain text. */
	context: string;
	known: KnownContact | null;
	conversationId: string | null;
	state: ExternalApiFlowState | null;
	callLog: CallLog;
	/**
	 * False on stateless paths (dashboard test chat, draft replies): lookups
	 * run, but an action is only previewed — never sent.
	 */
	allowActions: boolean;
	/** Persist the state immediately — used to mark an action in flight BEFORE it is sent. */
	persistState?: (state: ExternalApiFlowState | null) => Promise<void>;
};

export type ExternalApiCallRecord = { operationId: string; httpStatus: number | null; outcome: CallOutcome };

export type ExternalApiTurnResult = {
	/** Fetched data for the "Live System Data" section; null when none. */
	liveData: string | null;
	/** What this reply must do (ask, confirm, report). Overrides the sufficiency directive. */
	directive: string | null;
	/** The state to store for the next turn (null = clear). */
	state: ExternalApiFlowState | null;
	callLog: CallLog;
	calls: ExternalApiCallRecord[];
};

const nothing = (input: ExternalApiTurnInput, state: ExternalApiFlowState | null = null): ExternalApiTurnResult => ({
	liveData: null,
	directive: null,
	state,
	callLog: input.callLog,
	calls: [],
});

/**
 * Everything external for one AI turn. Never throws: a failure is logged and
 * the turn proceeds without live data. The in-progress state is kept on an
 * unexpected error so a confirmation the customer is about to give still has
 * something to confirm.
 */
export async function runExternalApiTurnWith(input: ExternalApiTurnInput, deps: ExternalApiTurnDeps): Promise<ExternalApiTurnResult> {
	try {
		return await runTurn(input, deps);
	} catch (error) {
		log.error('external_api_turn_failed', { teamId: input.teamId, conversationId: input.conversationId, error });
		return nothing(input, input.state);
	}
}

async function runTurn(input: ExternalApiTurnInput, deps: ExternalApiTurnDeps): Promise<ExternalApiTurnResult> {
	const now = Date.now();
	let state = input.state;
	if (state && (state.teamId !== input.teamId || isFlowStale(state, now))) state = null;

	// A "yes" to a pending action is claimed BEFORE any network I/O. The caller
	// read the state from Durable Object storage just before this; with only
	// storage operations in between, the DO's input gate keeps a second message
	// from being delivered, so a double "yes" sees `executing` and is told to
	// wait instead of sending the action twice. Whatever this turn ends up
	// doing, its final state is stored afterwards and replaces the claim.
	if (state?.stage === 'confirming' && input.allowActions && input.persistState && readConfirmation(input.message) === 'yes') {
		await input.persistState({ ...state, stage: 'executing', updatedAt: now });
	}

	const catalog = await deps.loadCatalog();
	if (catalog.operations.length === 0) return nothing(input);
	const operationsById = new Map(catalog.operations.map((operation) => [operation.id, operation]));
	if (state && !operationsById.has(state.operationId)) state = null; // disabled or deleted since

	const reply = (partial: Partial<ExternalApiTurnResult>): ExternalApiTurnResult => ({
		liveData: null,
		directive: null,
		state: null,
		callLog: input.callLog,
		calls: [],
		...partial,
	});

	if (state?.stage === 'executing') {
		const operation = operationsById.get(state.operationId)!;
		if (now - state.updatedAt < EXECUTING_STALE_MS) return reply({ directive: directives.inFlight(operation), state });
		// The worker stopped mid-call: whether it went through is unknown.
		log.warn('action_outcome_unknown_after_restart', {
			teamId: input.teamId,
			conversationId: input.conversationId,
			operationId: operation.id,
		});
		return reply({ directive: directives.unknownOutcome(operation) });
	}

	if (state?.stage === 'confirming') {
		const operation = operationsById.get(state.operationId)!;
		const answer = readConfirmation(input.message);
		if (answer === 'yes') {
			log.info('action_confirmed', { teamId: input.teamId, conversationId: input.conversationId, operationId: operation.id });
			return execute(input, deps, catalog, operation, state.values, state.idempotencyKey ?? deps.newKey());
		}
		if (answer === 'no') {
			log.info('action_declined', { teamId: input.teamId, conversationId: input.conversationId, operationId: operation.id });
			return reply({ directive: directives.cancelled(operation) });
		}
	}

	const decision = await deps.plan({
		operations: catalog.operations,
		state,
		context: input.context,
		message: input.message,
		known: input.known,
	});
	if (decision === undefined) return nothing(input, state);
	if (decision === null) {
		if (state)
			log.info('external_request_abandoned', {
				teamId: input.teamId,
				conversationId: input.conversationId,
				operationId: state.operationId,
			});
		return nothing(input);
	}

	const operation = operationsById.get(decision.operationId)!;
	const carried = state && state.operationId === operation.id ? state.values : {};
	const resolved = resolveArguments({
		operation,
		proposed: decision.arguments,
		carried,
		known: input.known,
		conversationId: input.conversationId,
	});
	log.info('external_operation_planned', {
		teamId: input.teamId,
		conversationId: input.conversationId,
		operationId: operation.id,
		kind: operation.interactionType,
		missing: resolved.missing.map((param) => param.name),
		invalid: resolved.invalid.map(({ param }) => param.name),
	});

	if (resolved.unavailable.length > 0) {
		log.warn('operation_input_unavailable', { operationId: operation.id, inputs: resolved.unavailable.map((param) => param.name) });
		return reply({ directive: directives.setup(operation) });
	}
	if (resolved.missing.length > 0 || resolved.invalid.length > 0) {
		return reply({
			directive: directives.ask(operation, resolved.missing, resolved.invalid),
			state: {
				stage: 'collecting',
				teamId: input.teamId,
				operationId: operation.id,
				values: resolved.values,
				idempotencyKey: null,
				updatedAt: now,
			},
		});
	}

	if (operation.interactionType === 'action') {
		if (!input.allowActions) return reply({ directive: directives.preview(operation, describeValues(operation, resolved.values)) });
		if (operation.requiresConfirmation) {
			const unchanged = state?.stage === 'confirming' && sameRequest(state, { operationId: operation.id, values: resolved.values });
			return reply({
				directive: directives.confirm(operation, describeValues(operation, resolved.values)),
				state: {
					stage: 'confirming',
					teamId: input.teamId,
					operationId: operation.id,
					values: resolved.values,
					// Same details confirmed again → same key, so the provider can dedupe.
					idempotencyKey: unchanged ? state!.idempotencyKey : deps.newKey(),
					updatedAt: now,
				},
			});
		}
	}

	return execute(input, deps, catalog, operation, resolved.values, operation.interactionType === 'action' ? deps.newKey() : null);
}

async function execute(
	input: ExternalApiTurnInput,
	deps: ExternalApiTurnDeps,
	catalog: ExternalApiCatalog,
	operation: ApiOperation,
	values: ArgValues,
	idempotencyKey: string | null,
): Promise<ExternalApiTurnResult> {
	const isAction = operation.interactionType === 'action';
	const base = { liveData: null, directive: null, state: null, callLog: input.callLog, calls: [] } satisfies ExternalApiTurnResult;
	const connection = catalog.connections.get(operation.connectionId);
	if (!connection) return { ...base, directive: directives.setup(operation) };

	if (isAction && !input.allowActions) return { ...base, directive: directives.preview(operation, describeValues(operation, values)) };

	const limited = rateLimitProblem(input.callLog, operation.interactionType);
	if (limited) {
		log.warn('external_call_rate_limited', {
			teamId: input.teamId,
			conversationId: input.conversationId,
			operationId: operation.id,
			reason: limited,
		});
		return { ...base, directive: directives.rateLimited() };
	}
	if (isAction && !(await deps.actionsEnabled())) {
		log.warn('external_action_blocked_by_kill_switch', { teamId: input.teamId, operationId: operation.id });
		return { ...base, directive: directives.actionsPaused(operation) };
	}

	const built = buildRequest(connection, operation, values, { idempotencyKey });
	if (!built.ok) {
		log.warn('external_request_refused', { teamId: input.teamId, operationId: operation.id, reason: built.reason });
		return { ...base, directive: directives.setup(operation) };
	}

	if (isAction && input.persistState) {
		// Written BEFORE sending: a second "yes" arriving while this is in flight
		// finds `executing` and is told to wait instead of sending it again.
		await input.persistState({
			stage: 'executing',
			teamId: input.teamId,
			operationId: operation.id,
			values,
			idempotencyKey,
			updatedAt: Date.now(),
		});
	}

	const result = await deps.execute(connection, operation, built.request);
	const callLog = [...pruneCallLog(input.callLog), { at: Date.now(), kind: operation.interactionType }];
	const calls = [{ operationId: operation.id, httpStatus: result.httpStatus, outcome: result.outcome }];
	log.info('external_api_called', {
		teamId: input.teamId,
		conversationId: input.conversationId,
		operationId: operation.id,
		target: built.request.logTarget,
		kind: operation.interactionType,
		outcome: result.outcome,
		httpStatus: result.httpStatus,
		attempts: result.attempts,
		durationMs: result.durationMs,
		status: result.outcome === 'success' || result.outcome === 'empty' ? 'success' : 'error',
	});

	const shown = describeValues(operation, values);
	const collecting: ExternalApiFlowState = {
		stage: 'collecting',
		teamId: input.teamId,
		operationId: operation.id,
		values,
		idempotencyKey: null,
		updatedAt: Date.now(),
	};
	const dataBlock = (data: string | null) =>
		data
			? [
					`Source: ${connection.name} — ${operation.name}`,
					shown.length > 0 ? `Requested with: ${shown.join('; ')}` : null,
					`Result:\n${data}`,
					operation.responseInstructions?.trim() ? `How to read this result: ${operation.responseInstructions.trim()}` : null,
				]
					.filter(Boolean)
					.join('\n')
			: null;
	const out = { ...base, callLog, calls };

	if (isAction) {
		// 2xx is the provider confirming it; a reply too large to read is still a 2xx.
		if (result.outcome === 'success' || result.outcome === 'empty' || result.outcome === 'too_large') {
			return { ...out, liveData: dataBlock(result.data), directive: directives.done(operation, Boolean(result.data)) };
		}
		if (isOutcomeUnknown(result.outcome) || result.outcome === 'unexpected_format') {
			log.warn('action_outcome_unknown', {
				teamId: input.teamId,
				conversationId: input.conversationId,
				operationId: operation.id,
				outcome: result.outcome,
			});
			return { ...out, directive: directives.unknownOutcome(operation) };
		}
		if (result.outcome === 'validation_error' || result.outcome === 'conflict' || result.outcome === 'not_found') {
			return { ...out, directive: directives.rejected(operation, result.providerMessage, result.outcome), state: collecting };
		}
		return { ...out, directive: directives.unavailable(operation, true) };
	}

	switch (result.outcome) {
		case 'success':
			return { ...out, liveData: dataBlock(result.data) };
		case 'empty':
		case 'not_found':
			return { ...out, directive: directives.notFound(operation, shown), state: operation.legacy ? null : collecting };
		case 'validation_error':
			return { ...out, directive: directives.rejected(operation, result.providerMessage, result.outcome), state: collecting };
		default:
			return { ...out, directive: directives.unavailable(operation, false) };
	}
}
