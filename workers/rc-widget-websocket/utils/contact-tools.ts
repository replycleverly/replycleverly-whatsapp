/**
 * Contact capture as a native Gemini function call.
 *
 * The answer model used to report what the customer volunteered through two
 * fields of its JSON answer (`collected_contact`, `collected_custom_fields`).
 * With CONTACT_CAPTURE=tools it calls ONE function instead, `save_contact_details`,
 * and the two fields leave the response schema.
 *
 * This module is only the translation, both ways:
 *
 *   custom fields ──buildContactTool──▶ functionDeclaration
 *   functionCall ───contactFromFunctionCalls──▶ { contact, customFields } (raw)
 *
 * It validates nothing. The raw objects go through the same sanitizers as the
 * JSON path (sanitizeExtractedContactDetails, sanitizeCollectedCustomFields in
 * contact-capture.ts), so a hallucinated email, phone or field key is dropped
 * exactly as before. No parameter is marked `required`: a model forced to fill
 * one invents it, and the sanitizers would then have to catch it.
 *
 * Dependency-free (types only) so it runs under
 * `node --experimental-strip-types utils/contact-tools.test.ts`.
 */

import type { FunctionCallLike, FunctionDeclaration, ToolSchema } from './external-api-tools.ts';

export const CONTACT_TOOL_NAME = 'save_contact_details';

export type ContactCaptureMode = 'json' | 'tools';

export type ContactToolField = { key: string; label: string; type: string };

/**
 * `CONTACT_CAPTURE`: unset or anything other than `tools` keeps the JSON
 * fields (the default), so a typo can never switch the path on by accident.
 */
export function contactCaptureMode(env: unknown): ContactCaptureMode {
	const raw = (env as { CONTACT_CAPTURE?: unknown } | null | undefined)?.CONTACT_CAPTURE;
	return typeof raw === 'string' && raw.trim().toLowerCase() === 'tools' ? 'tools' : 'json';
}

const STRING = (description: string): ToolSchema => ({ type: 'STRING', description });

export function buildContactTool(customFields: readonly ContactToolField[]): FunctionDeclaration {
	const properties: Record<string, ToolSchema> = {
		name: STRING("The customer's own name, exactly as they gave it."),
		email: STRING("The customer's email address."),
		phone: STRING("The customer's phone number, as they gave it."),
	};
	for (const field of customFields) {
		// A custom key that collides with a built-in would overwrite its description.
		if (field.key in properties) continue;
		properties[field.key] = STRING(field.type === 'text' ? field.label : `${field.label} (${field.type})`);
	}
	return {
		name: CONTACT_TOOL_NAME,
		description:
			'Save contact details the CUSTOMER gave about themselves in their latest message. Call it whenever the message contains any of them, in addition to replying. Pass only what the customer actually stated; leave out anything they did not say. Never invent, guess or copy a value from the knowledge or the conversation history.',
		parameters: { type: 'OBJECT', properties },
	};
}

export type CapturedByTool = {
	/** `{ name, email, phone }` as the model passed them — NOT yet sanitized. */
	contact: Record<string, unknown> | null;
	/** Custom-field answers as the model passed them — NOT yet sanitized. */
	customFields: Record<string, unknown> | null;
};

const BUILT_IN = new Set(['name', 'email', 'phone']);

const filled = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/**
 * Merge every `save_contact_details` call of one response. The first non-empty
 * value for a key wins, so a second call can add a field but never replace one.
 * Calls to any other function are ignored.
 */
export function contactFromFunctionCalls(calls: readonly FunctionCallLike[] | undefined): CapturedByTool {
	const contact: Record<string, unknown> = {};
	const customFields: Record<string, unknown> = {};
	for (const call of calls ?? []) {
		if (call.name !== CONTACT_TOOL_NAME) continue;
		const args = call.args;
		if (!args || typeof args !== 'object' || Array.isArray(args)) continue;
		for (const [key, value] of Object.entries(args)) {
			const target = BUILT_IN.has(key) ? contact : customFields;
			if (!filled(value) || filled(target[key])) continue;
			target[key] = value;
		}
	}
	return {
		contact: Object.keys(contact).length > 0 ? contact : null,
		customFields: Object.keys(customFields).length > 0 ? customFields : null,
	};
}

/** The calls to this tool among a response's function calls. */
export function contactCalls(calls: readonly FunctionCallLike[] | undefined): FunctionCallLike[] {
	return (calls ?? []).filter((call) => call.name === CONTACT_TOOL_NAME);
}

/** Appended to the system instruction in `tools` mode (the JSON fields describe themselves). */
export const CONTACT_TOOL_INSTRUCTION = `# Saving the customer's details
When the customer's latest message gives their name, email, phone number or any detail listed under Customer Data Collection, call ${CONTACT_TOOL_NAME} with exactly what they stated, in addition to answering. Do not call it when the message has no such detail.`;
