/**
 * External API operations as native Gemini function declarations.
 *
 * The planner in utils/external-api.ts used to describe every operation in a
 * prompt and parse a JSON reply. With function calling the operations are
 * declared as tools and the model answers with a `functionCall`: argument types
 * and enums are enforced by the API instead of asked for in prose.
 *
 * This module is only the translation, both ways:
 *
 *   operations ──buildToolset──▶ functionDeclarations (+ the name maps)
 *   functionCall ─decisionFromFunctionCalls─▶ PlannerDecision
 *
 * It decides nothing. The model still only PROPOSES an operation and values;
 * `resolveArguments`, the confirmation gate and `buildRequest` in
 * utils/external-api-turn.ts are untouched and remain the only thing that
 * validates, confirms and sends. A required input is deliberately NOT marked
 * `required` in the declaration: a model forced to fill it invents a value,
 * whereas today the system asks the customer for whatever is missing.
 *
 * Dependency-free (types only) so it runs under
 * `node --experimental-strip-types utils/external-api-tools.test.ts`.
 */

import { isCustomerFacing, type ApiOperation, type OperationParam, type PlannerDecision } from './external-api-request.ts';

/** The Gemini schema subset used for a tool's parameters. */
export type ToolSchema = {
	type: 'OBJECT' | 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN';
	description?: string;
	enum?: string[];
	properties?: Record<string, ToolSchema>;
};

export type FunctionDeclaration = {
	name: string;
	description: string;
	parameters: ToolSchema;
};

export type Toolset = {
	declarations: FunctionDeclaration[];
	/** Declared function name → operation id. */
	operationByTool: Map<string, string>;
	/** Per operation id: the declared argument key → the input's real name. */
	inputByArg: Map<string, Map<string, string>>;
};

/** A function call as the SDK returns it (`GenerateContentResponse.functionCalls`). */
export type FunctionCallLike = { name?: string; args?: Record<string, unknown> };

const NAME_MAX = 60;

function slug(value: string): string {
	return (
		value
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 40) || 'operation'
	);
}

/**
 * A function name Gemini accepts (letters, digits, `_`, starts with a letter
 * or underscore, ≤ 64) that is readable to the model and stable for one
 * operation: the name's slug plus the first characters of its id.
 */
export function toolNameFor(operation: ApiOperation, taken: ReadonlySet<string> = new Set()): string {
	const idPart = operation.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'op';
	const base = `${slug(operation.name)}_${idPart}`.slice(0, NAME_MAX);
	let name = /^[a-z_]/.test(base) ? base : `op_${base}`.slice(0, NAME_MAX);
	for (let n = 2; taken.has(name); n += 1) name = `${name.slice(0, NAME_MAX - 4)}_${n}`;
	return name;
}

/** An argument key Gemini accepts as a property name. */
function argKeyFor(name: string, taken: ReadonlySet<string>): string {
	const base = name.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'value';
	let key = base;
	for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
	return key;
}

function describeParam(param: OperationParam): string {
	const parts: string[] = [];
	if (param.label && param.label !== param.name) parts.push(param.label);
	if (param.description) parts.push(param.description);
	if (param.type === 'date') parts.push('Format YYYY-MM-DD.');
	if (param.type === 'datetime') parts.push('Format YYYY-MM-DDTHH:MM.');
	if (param.type === 'email') parts.push('An email address.');
	if (param.source.startsWith('contact_')) parts.push("The customer's own contact detail.");
	parts.push(param.required ? 'Required, but leave it out if the customer has not said it.' : 'Optional.');
	return parts.join(' ');
}

function schemaFor(param: OperationParam): ToolSchema {
	const description = describeParam(param);
	if (param.options.length > 0) return { type: 'STRING', description, enum: param.options };
	switch (param.type) {
		case 'number':
			return { type: 'NUMBER', description };
		case 'integer':
			return { type: 'INTEGER', description };
		case 'boolean':
			return { type: 'BOOLEAN', description };
		default:
			return { type: 'STRING', description };
	}
}

/** Declare every operation the AI may call as one function. */
export function buildToolset(operations: ApiOperation[]): Toolset {
	const declarations: FunctionDeclaration[] = [];
	const operationByTool = new Map<string, string>();
	const inputByArg = new Map<string, Map<string, string>>();
	const taken = new Set<string>();

	for (const operation of operations) {
		const name = toolNameFor(operation, taken);
		taken.add(name);
		operationByTool.set(name, operation.id);

		const properties: Record<string, ToolSchema> = {};
		const args = new Map<string, string>();
		for (const param of operation.parameters.filter(isCustomerFacing)) {
			const key = argKeyFor(param.name, new Set(args.keys()));
			args.set(key, param.name);
			properties[key] = schemaFor(param);
		}
		inputByArg.set(operation.id, args);

		const kind =
			operation.interactionType === 'action'
				? "Carries something out in the business's system. Call it only when the customer wants it done, not when they merely ask about it."
				: 'Looks up live information.';
		declarations.push({
			name,
			description: `${operation.name}. ${operation.description.trim()} ${kind}`.trim(),
			parameters: { type: 'OBJECT', properties },
		});
	}
	return { declarations, operationByTool, inputByArg };
}

/**
 * The model's function call as a planner decision. Only the first call counts
 * (the state machine handles one operation per turn); an unknown function name
 * or a reply with no call is "no operation". Values outside string / number /
 * boolean and keys the operation never declared are dropped, exactly as
 * `parsePlannerReply` drops them from the JSON reply.
 */
export function decisionFromFunctionCalls(calls: readonly FunctionCallLike[] | undefined, toolset: Toolset): PlannerDecision {
	for (const call of calls ?? []) {
		const operationId = call.name ? toolset.operationByTool.get(call.name) : undefined;
		if (!operationId) continue;
		const inputs = toolset.inputByArg.get(operationId);
		const args: Record<string, unknown> = {};
		if (call.args && typeof call.args === 'object' && !Array.isArray(call.args)) {
			for (const [key, value] of Object.entries(call.args)) {
				const input = inputs?.get(key);
				if (!input) continue;
				if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) args[input] = value;
			}
		}
		return { operationId, arguments: args };
	}
	return null;
}

// ─── Shadow comparison ──────────────────────────────────────────────────────

export type PlannerVerdict =
	| 'same'
	| 'both_none'
	| 'different_operation'
	| 'different_arguments'
	| 'json_only'
	| 'tools_only'
	| 'json_failed'
	| 'tools_failed'
	| 'both_failed';

export type PlannerComparison = {
	verdict: PlannerVerdict;
	/** Argument names only the JSON planner supplied. Names, never values: values are the customer's words. */
	argsOnlyJson: string[];
	/** Argument names only the tools planner supplied. */
	argsOnlyTools: string[];
	/** Argument names both supplied with different values. */
	argsDiffering: string[];
};

const norm = (value: unknown): string => String(value).trim().toLowerCase();

/**
 * How the two planners' decisions for the same turn relate. `undefined` is
 * "could not decide" (the planner failed), `null` is "decided: no operation" —
 * the same contract `deps.plan` uses, so a failure is never counted as a
 * disagreement about the customer's message.
 *
 * Values are compared loosely (trimmed, case-folded, `4` equals `"4"`): the
 * state machine validates and normalises them next, so a difference in how the
 * model spelled a value is not a difference in what it understood.
 */
export function comparePlannerDecisions(json: PlannerDecision | undefined, tools: PlannerDecision | undefined): PlannerComparison {
	const none = { argsOnlyJson: [], argsOnlyTools: [], argsDiffering: [] };
	if (json === undefined && tools === undefined) return { verdict: 'both_failed', ...none };
	if (json === undefined) return { verdict: 'json_failed', ...none };
	if (tools === undefined) return { verdict: 'tools_failed', ...none };
	if (json === null && tools === null) return { verdict: 'both_none', ...none };
	if (json === null) return { verdict: 'tools_only', ...none };
	if (tools === null) return { verdict: 'json_only', ...none };
	if (json.operationId !== tools.operationId) return { verdict: 'different_operation', ...none };

	const argsOnlyJson = Object.keys(json.arguments).filter((key) => !(key in tools.arguments));
	const argsOnlyTools = Object.keys(tools.arguments).filter((key) => !(key in json.arguments));
	const argsDiffering = Object.keys(json.arguments).filter((key) => key in tools.arguments && norm(json.arguments[key]) !== norm(tools.arguments[key]));
	const same = argsOnlyJson.length === 0 && argsOnlyTools.length === 0 && argsDiffering.length === 0;
	return { verdict: same ? 'same' : 'different_arguments', argsOnlyJson, argsOnlyTools, argsDiffering };
}
