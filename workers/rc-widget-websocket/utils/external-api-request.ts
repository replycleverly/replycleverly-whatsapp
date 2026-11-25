/**
 * External API operations — the pure half: everything about turning a
 * configured operation plus the values the AI proposed into ONE safe HTTP
 * request, and turning the provider's reply into something the AI may read.
 *
 * ── Who decides what
 *
 * The model only ever proposes two things: WHICH configured operation, and
 * WHICH value for each customer-supplied input. Everything else is decided
 * here, from configuration the business saved:
 *
 *   • the URL — base URL + the operation's path template, every value
 *     percent-encoded into its own segment, origin and base path re-checked;
 *   • the headers — the business's static ones, then (in the caller) the
 *     Vault-held auth header, which always wins; nothing the model or the
 *     customer says can name or set a header;
 *   • the body — rendered from the business's template by structure, never by
 *     string concatenation, so a value cannot break out of its JSON field;
 *   • `fixed` and `conversation_id` inputs — never taken from the model.
 *
 * Responses are redacted (credential-looking keys), trimmed to the configured
 * fields, and capped before the AI sees them; errors are classified into a
 * small fixed set so the AI can explain them without seeing provider internals.
 *
 * Dependency-free so it runs under
 * `node --experimental-strip-types utils/external-api-request.test.ts`.
 * The dashboard validates the same configuration on save
 * (lib/integrations/external-api-validation.ts) — keep the two in sync.
 */

// ─── Configuration shapes ───────────────────────────────────────────────────

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type InteractionType = 'read' | 'action';
export type BodyType = 'none' | 'json' | 'form';

export const PARAM_LOCATIONS = ['path', 'query', 'body'] as const;
export type ParamLocation = (typeof PARAM_LOCATIONS)[number];

export const PARAM_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'email'] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

/**
 * Where an input's value comes from. Only `customer` (and the contact sources,
 * which the customer may correct) can be supplied through the conversation.
 */
export const PARAM_SOURCES = ['customer', 'contact_name', 'contact_email', 'contact_phone', 'conversation_id', 'fixed'] as const;
export type ParamSource = (typeof PARAM_SOURCES)[number];

export type OperationParam = {
	name: string;
	label: string | null;
	location: ParamLocation;
	type: ParamType;
	required: boolean;
	description: string | null;
	source: ParamSource;
	/** The fixed value (source = fixed) or a default for the other sources. */
	value: string | null;
	/** Allowed values; empty = any. */
	options: string[];
	/** Whole-value regex the input must match; null = any. */
	pattern: string | null;
};

export type StaticHeader = { name: string; value: string };

export type ApiConnection = {
	id: string;
	teamId: string;
	name: string;
	baseUrl: string;
	authType: string;
	authHeader: string | null;
	description: string | null;
	defaultHeaders: StaticHeader[];
};

export type ApiOperation = {
	id: string;
	connectionId: string;
	name: string;
	description: string;
	method: HttpMethod;
	path: string;
	interactionType: InteractionType;
	parameters: OperationParam[];
	headers: StaticHeader[];
	bodyType: BodyType;
	bodyTemplate: string | null;
	responseFields: string[];
	responseInstructions: string | null;
	requiresConfirmation: boolean;
	sendIdempotencyKey: boolean;
	timeoutMs: number;
	/**
	 * A connection with no operations: the pre-operations behaviour, where the
	 * model proposes a GET path (one `path` input) from the connection's
	 * description. Kept so existing connections work unchanged.
	 */
	legacy?: boolean;
};

export type ArgValue = string | number | boolean;
export type ArgValues = Record<string, ArgValue>;

export type KnownContact = { name: string | null; email: string | null; phone: string | null };

// ─── Limits ─────────────────────────────────────────────────────────────────

export const MAX_VALUE_LENGTH = 500;
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
/**
 * Raw bytes read from a provider. A JSON body is only usable whole (it is
 * parsed, THEN trimmed to the configured fields and capped for the AI), so
 * this is generous; a body beyond it is reported as `too_large`, never
 * half-read as if it were the whole answer.
 */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** What the AI is handed from one response, after redaction and trimming. */
export const MAX_AI_DATA_CHARS = 6_000;
const MAX_ARRAY_ITEMS = 25;
const MAX_STRING_CHARS = 1_000;
const MAX_DEPTH = 10;

export const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/;
export const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\}/g;
const TEMPLATE_EXACT_RE = /^\{\{\s*([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\s*\}\}$/;
const TEMPLATE_INLINE_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\s*\}\}/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

// ─── Normalising stored configuration ───────────────────────────────────────

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * `external_api_operations.parameters` → typed inputs. Malformed entries are
 * dropped rather than trusted: the dashboard validated them on save, and this
 * is the second line, not the first.
 */
export function normalizeParameters(raw: unknown): OperationParam[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: OperationParam[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') continue;
		const e = entry as Record<string, unknown>;
		const name = str(e.name);
		if (!name || !PARAM_NAME_RE.test(name) || seen.has(name)) continue;
		seen.add(name);
		const location = oneOf(e.location, PARAM_LOCATIONS, 'query');
		out.push({
			name,
			label: str(e.label),
			location,
			type: oneOf(e.type, PARAM_TYPES, 'string'),
			// A path segment cannot be left out of a URL.
			required: location === 'path' ? true : e.required === true,
			description: str(e.description),
			source: oneOf(e.source, PARAM_SOURCES, 'customer'),
			value: typeof e.value === 'string' ? e.value : typeof e.value === 'number' || typeof e.value === 'boolean' ? String(e.value) : null,
			options: Array.isArray(e.options)
				? e.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '').map((o) => o.trim())
				: [],
			pattern: str(e.pattern),
		});
	}
	return out;
}

/** Stored `[{name, value}]` headers → only the ones that are safe to send. */
export function normalizeHeaders(raw: unknown, authHeaderName: string | null = null): StaticHeader[] {
	if (!Array.isArray(raw)) return [];
	const out: StaticHeader[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') continue;
		const name = str((entry as Record<string, unknown>).name);
		const value = (entry as Record<string, unknown>).value;
		if (!name || typeof value !== 'string') continue;
		if (headerProblem(name, value, authHeaderName)) continue;
		out.push({ name, value });
	}
	return out;
}

export function normalizeResponseFields(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((f): f is string => typeof f === 'string' && /^[A-Za-z0-9_$\-.[\]]{1,120}$/.test(f.trim())).map((f) => f.trim());
}

// ─── URL safety ─────────────────────────────────────────────────────────────

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.home.arpa', '.localdomain'];

function ipv4Octets(host: string): number[] | null {
	const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	if (!m) return null;
	const octets = m.slice(1).map(Number);
	return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

/** Private, loopback, link-local, CGNAT, documentation, multicast, reserved. */
function isNonPublicIpv4([a, b, c]: number[]): boolean {
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 0 && (c === 0 || c === 2)) ||
		(a === 192 && b === 168) ||
		(a === 198 && (b === 18 || b === 19)) ||
		(a === 198 && b === 51 && c === 100) ||
		(a === 203 && b === 0 && c === 113) ||
		a >= 224
	);
}

/**
 * Why a URL may not be called, or null when it may. Applied to the saved base
 * URL on save (dashboard) and to every built request URL here. https only, no
 * embedded credentials, no IP literal outside public unicast space, no
 * internal-only names, no privileged port other than 443.
 *
 * Name-based only: a public hostname that RESOLVES to a private address is not
 * caught here. The calls run on Cloudflare's network, which does not route to
 * our private infrastructure, and redirects are never followed — which is what
 * makes a name check sufficient there.
 */
export function urlSafetyProblem(raw: string | URL): string | null {
	let url: URL;
	try {
		url = typeof raw === 'string' ? new URL(raw) : raw;
	} catch {
		return 'not a valid URL';
	}
	if (url.protocol !== 'https:') return 'must use https://';
	if (url.username || url.password) return 'must not contain a username or password';
	const host = url.hostname.toLowerCase().replace(/\.$/, '');
	if (!host) return 'has no host';
	if (url.port && url.port !== '443' && Number(url.port) < 1024) return 'uses a port that is not allowed';
	if (host.startsWith('[')) {
		// IPv6 literal: only global unicast (2000::/3), never IPv4-mapped.
		const first = host.slice(1).split(':')[0];
		const value = first ? parseInt(first, 16) : 0;
		if (!(value >= 0x2000 && value <= 0x3fff)) return 'points at a private or reserved address';
		return null;
	}
	const octets = ipv4Octets(host);
	if (octets) return isNonPublicIpv4(octets) ? 'points at a private or reserved address' : null;
	if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) return 'is not a valid host';
	if (host === 'localhost' || !host.includes('.')) return 'points at an internal host';
	if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return 'points at an internal host';
	return null;
}

// ─── Headers ────────────────────────────────────────────────────────────────

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/**
 * Headers a static configuration may never set: auth (built from the Vault
 * secret), transport/framing headers the runtime owns, forwarding headers that
 * would let the call impersonate another client, and the ones this module sets.
 */
export const RESERVED_HEADER_NAMES = new Set([
	'authorization',
	'proxy-authorization',
	'cookie',
	'set-cookie',
	'host',
	'content-length',
	'content-type',
	'transfer-encoding',
	'connection',
	'upgrade',
	'te',
	'trailer',
	'keep-alive',
	'expect',
	'forwarded',
	'x-forwarded-for',
	'x-forwarded-host',
	'x-forwarded-proto',
	'x-real-ip',
	'cf-connecting-ip',
	'x-rc-api-key',
	'idempotency-key',
]);

export function headerProblem(name: string, value: string, authHeaderName: string | null = null): string | null {
	if (!HEADER_NAME_RE.test(name)) return 'has an invalid header name';
	const lower = name.toLowerCase();
	if (RESERVED_HEADER_NAMES.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-'))
		return 'is set automatically and cannot be overridden';
	if (authHeaderName && lower === authHeaderName.toLowerCase()) return 'is the authentication header';
	if (CONTROL_CHARS_RE.test(value)) return 'contains line breaks or control characters';
	if (value.length > 1000) return 'is too long';
	return null;
}

// ─── Values ─────────────────────────────────────────────────────────────────

type Coerced = { ok: true; value: ArgValue } | { ok: false; reason: string };

function isBlank(raw: unknown): boolean {
	return raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
}

/** Turn one proposed value into the input's type, or say why it is not valid. */
export function coerceValue(param: OperationParam, raw: unknown): Coerced {
	if (typeof raw === 'object' || typeof raw === 'function' || typeof raw === 'symbol' || typeof raw === 'bigint') {
		return { ok: false, reason: 'must be a single value' };
	}
	const text = String(raw).trim();
	if (text.length > MAX_VALUE_LENGTH) return { ok: false, reason: 'is too long' };
	if (CONTROL_CHARS_RE.test(text)) return { ok: false, reason: 'contains characters that are not allowed' };

	let value: ArgValue = text;
	switch (param.type) {
		case 'number':
		case 'integer': {
			const n = typeof raw === 'number' ? raw : Number(text.replace(/,/g, ''));
			if (!Number.isFinite(n) || text === '') return { ok: false, reason: 'must be a number' };
			if (param.type === 'integer' && !Number.isInteger(n)) return { ok: false, reason: 'must be a whole number' };
			value = n;
			break;
		}
		case 'boolean': {
			const t = text.toLowerCase();
			if (raw === true || ['true', 'yes', '1'].includes(t)) value = true;
			else if (raw === false || ['false', 'no', '0'].includes(t)) value = false;
			else return { ok: false, reason: 'must be yes or no' };
			break;
		}
		case 'date': {
			const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
			if (!m) return { ok: false, reason: 'must be a date (YYYY-MM-DD)' };
			const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
			if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
				return { ok: false, reason: 'is not a real date' };
			}
			break;
		}
		case 'datetime': {
			if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text) || Number.isNaN(Date.parse(text))) {
				return { ok: false, reason: 'must be a date and time (YYYY-MM-DDTHH:MM)' };
			}
			break;
		}
		case 'email': {
			if (text.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return { ok: false, reason: 'must be an email address' };
			break;
		}
		default:
			break;
	}

	if (param.options.length > 0) {
		const match = param.options.find((o) => o.toLowerCase() === String(value).toLowerCase());
		if (!match) return { ok: false, reason: `must be one of: ${param.options.join(', ')}` };
		value = param.type === 'number' || param.type === 'integer' ? Number(match) : match;
	}
	if (param.pattern) {
		let re: RegExp | null = null;
		try {
			re = new RegExp(`^(?:${param.pattern})$`, 'u');
		} catch {
			re = null; // validated on save; an unparsable one is not enforced
		}
		if (re && !re.test(String(value))) return { ok: false, reason: 'is not in the expected format' };
	}
	if (param.location === 'path' && (String(value) === '.' || String(value) === '..')) {
		return { ok: false, reason: 'is not a valid value' };
	}
	return { ok: true, value };
}

export type ResolvedArguments = {
	values: ArgValues;
	/** Required inputs the conversation has not supplied yet. */
	missing: OperationParam[];
	/** Supplied but rejected, with the reason (safe to show the customer). */
	invalid: { param: OperationParam; reason: string }[];
	/** Required inputs only the business can supply (fixed / conversation id) — a setup problem. */
	unavailable: OperationParam[];
};

/**
 * Settle every input's value for this call.
 *
 * Precedence for conversation-supplied inputs: what the model proposed this
 * turn, then what was carried from earlier turns of the same request, then the
 * contact record (for contact sources), then the configured default. `fixed`
 * and `conversation_id` inputs ignore the model completely, and a proposed key
 * that is not a configured input is dropped — the model cannot add fields.
 */
export function resolveArguments(input: {
	operation: ApiOperation;
	proposed: Record<string, unknown>;
	carried?: ArgValues;
	known?: KnownContact | null;
	conversationId?: string | null;
}): ResolvedArguments {
	const { operation, proposed, carried = {}, known = null, conversationId = null } = input;
	const values: ArgValues = {};
	const missing: OperationParam[] = [];
	const invalid: { param: OperationParam; reason: string }[] = [];
	const unavailable: OperationParam[] = [];

	for (const param of operation.parameters) {
		const candidates: unknown[] = [];
		if (param.source === 'fixed') {
			candidates.push(param.value);
		} else if (param.source === 'conversation_id') {
			candidates.push(conversationId);
		} else {
			candidates.push(proposed[param.name], carried[param.name]);
			if (param.source === 'contact_name') candidates.push(known?.name);
			if (param.source === 'contact_email') candidates.push(known?.email);
			if (param.source === 'contact_phone') candidates.push(known?.phone);
			candidates.push(param.value);
		}

		let settled = false;
		let firstProblem: string | null = null;
		for (const candidate of candidates) {
			if (isBlank(candidate)) continue;
			const coerced = coerceValue(param, candidate);
			if (coerced.ok) {
				values[param.name] = coerced.value;
				settled = true;
				break;
			}
			firstProblem ??= coerced.reason;
		}
		if (settled) continue;
		if (param.source === 'fixed' || param.source === 'conversation_id') {
			if (param.required) unavailable.push(param);
			continue;
		}
		if (firstProblem) invalid.push({ param, reason: firstProblem });
		else if (param.required) missing.push(param);
	}
	return { values, missing, invalid, unavailable };
}

/** Inputs the customer sees and may be asked about (never fixed/system ones). */
export function isCustomerFacing(param: OperationParam): boolean {
	return param.source !== 'fixed' && param.source !== 'conversation_id';
}

export function paramLabel(param: OperationParam): string {
	return param.label ?? param.name.replace(/[_.]+/g, ' ');
}

// ─── Building the request ───────────────────────────────────────────────────

export type BuiltRequest = {
	url: string;
	method: HttpMethod;
	/** Without auth — the caller adds that last so it always wins. */
	headers: Record<string, string>;
	body: string | null;
	/** Path template + host, safe to log (no input values). */
	logTarget: string;
};

export type BuildResult = { ok: true; request: BuiltRequest } | { ok: false; reason: string };

/** Body-located inputs nested by their dotted names. */
export function buildBodyFromFields(values: ArgValues, params: OperationParam[]): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	for (const param of params) {
		if (param.location !== 'body' || !(param.name in values)) continue;
		const parts = param.name.split('.');
		let node = body;
		for (const part of parts.slice(0, -1)) {
			const next = node[part];
			if (!next || typeof next !== 'object' || Array.isArray(next)) node[part] = {};
			node = node[part] as Record<string, unknown>;
		}
		node[parts[parts.length - 1]] = values[param.name];
	}
	return body;
}

/**
 * Render a JSON body template. The template is parsed FIRST and values are
 * placed into the parsed structure, so a value can only ever become a JSON
 * string/number/boolean in the slot its placeholder occupies:
 *   "{{guests}}"          → the typed value (3, not "3"); key dropped when unset
 *   "Ref {{booking_id}}"  → string interpolation
 */
export function renderBodyTemplate(template: string, values: ArgValues): unknown {
	const parsed: unknown = JSON.parse(template);
	const walk = (node: unknown, depth: number): unknown => {
		if (depth > MAX_DEPTH) return node;
		if (typeof node === 'string') {
			const exact = node.match(TEMPLATE_EXACT_RE);
			if (exact) return exact[1] in values ? values[exact[1]] : undefined;
			return node.replace(TEMPLATE_INLINE_RE, (_, name: string) => (name in values ? String(values[name]) : ''));
		}
		if (Array.isArray(node)) return node.map((item) => walk(item, depth + 1)).filter((item) => item !== undefined);
		if (node && typeof node === 'object') {
			const out: Record<string, unknown> = {};
			for (const [key, child] of Object.entries(node)) {
				const rendered = walk(child, depth + 1);
				if (rendered !== undefined) out[key] = rendered;
			}
			return out;
		}
		return node;
	};
	return walk(parsed, 0);
}

/** Placeholder names a template refers to (for save-time validation). */
export function templatePlaceholders(template: string): string[] {
	return [...new Set([...template.matchAll(TEMPLATE_INLINE_RE)].map((m) => m[1]))];
}

const DEFAULT_ACCEPT = 'application/json, text/plain;q=0.9, */*;q=0.5';
const USER_AGENT = 'ReplyCleverly-Integrations/1.0';

export function buildRequest(
	connection: ApiConnection,
	operation: ApiOperation,
	values: ArgValues,
	options: { idempotencyKey?: string | null } = {},
): BuildResult {
	let base: URL;
	try {
		base = new URL(connection.baseUrl);
	} catch {
		return { ok: false, reason: 'The connection base URL is not valid.' };
	}
	const baseProblem = urlSafetyProblem(base);
	if (baseProblem) return { ok: false, reason: `The connection base URL ${baseProblem}.` };

	const basePath = base.pathname.replace(/\/+$/, '');
	let url: URL;
	let logTarget: string;

	if (operation.legacy) {
		const path = typeof values.path === 'string' ? values.path.trim() : '';
		if (!path.startsWith('/') || path.startsWith('//')) return { ok: false, reason: 'The path must be relative to the base URL.' };
		try {
			url = new URL(path, base);
		} catch {
			return { ok: false, reason: 'The path is not valid.' };
		}
		logTarget = `GET ${base.host}${url.pathname}`;
	} else {
		let missingPathValue = false;
		const path = operation.path.replace(PLACEHOLDER_RE, (_, name: string) => {
			if (!(name in values)) {
				missingPathValue = true;
				return '';
			}
			return encodeURIComponent(String(values[name]));
		});
		if (missingPathValue) return { ok: false, reason: 'A path value is missing.' };
		const fullPath = `${basePath}${path}`;
		try {
			url = new URL(`${base.origin}${fullPath}`);
		} catch {
			return { ok: false, reason: 'The request URL is not valid.' };
		}
		// Normalisation must not have changed anything: a value that collapsed a
		// segment ("..") or a path that escaped the base path is refused.
		if (url.pathname !== fullPath) return { ok: false, reason: 'A path value is not allowed.' };
		for (const param of operation.parameters) {
			if (param.location === 'query' && param.name in values) url.searchParams.append(param.name, String(values[param.name]));
		}
		logTarget = `${operation.method} ${base.host}${basePath}${operation.path}`;
	}

	if (url.origin !== base.origin) return { ok: false, reason: 'The request would leave the configured host.' };
	if (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) {
		return { ok: false, reason: 'The request would leave the configured base path.' };
	}
	const urlProblem = urlSafetyProblem(url);
	if (urlProblem) return { ok: false, reason: `The request URL ${urlProblem}.` };

	const headers: Record<string, string> = { Accept: DEFAULT_ACCEPT, 'User-Agent': USER_AGENT };
	for (const header of [...connection.defaultHeaders, ...operation.headers]) {
		if (!headerProblem(header.name, header.value, connection.authHeader)) headers[header.name] = header.value;
	}

	let body: string | null = null;
	const method: HttpMethod = operation.legacy ? 'GET' : operation.method;
	if (method !== 'GET' && operation.bodyType !== 'none' && !operation.legacy) {
		let payload: unknown;
		try {
			payload = operation.bodyTemplate
				? renderBodyTemplate(operation.bodyTemplate, values)
				: buildBodyFromFields(values, operation.parameters);
		} catch {
			return { ok: false, reason: 'The request body template is not valid JSON.' };
		}
		if (operation.bodyType === 'json') {
			body = JSON.stringify(payload ?? {});
			headers['Content-Type'] = 'application/json';
		} else {
			const form = new URLSearchParams();
			if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
				for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
					if (value === undefined || value === null) continue;
					form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
				}
			}
			body = form.toString();
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
		}
		if (new TextEncoder().encode(body).length > MAX_REQUEST_BODY_BYTES) return { ok: false, reason: 'The request body is too large.' };
	}

	if (operation.interactionType === 'action' && operation.sendIdempotencyKey && options.idempotencyKey) {
		headers['Idempotency-Key'] = options.idempotencyKey;
	}

	return { ok: true, request: { url: url.toString(), method, headers, body, logTarget } };
}

// ─── Responses ──────────────────────────────────────────────────────────────

export type CallOutcome =
	| 'success'
	| 'empty'
	| 'not_found'
	| 'validation_error'
	| 'auth_error'
	| 'conflict'
	| 'rate_limited'
	| 'provider_error'
	| 'unexpected_format'
	| 'redirect_blocked'
	| 'timeout'
	| 'network_error'
	| 'too_large'
	| 'blocked';

export function classifyStatus(status: number): CallOutcome {
	if (status >= 200 && status < 300) return 'success';
	if (status >= 300 && status < 400) return 'redirect_blocked';
	if (status === 401 || status === 403) return 'auth_error';
	if (status === 404 || status === 410) return 'not_found';
	if (status === 409) return 'conflict';
	if (status === 429) return 'rate_limited';
	if (status === 400 || status === 422) return 'validation_error';
	if (status >= 400 && status < 500) return 'validation_error';
	return 'provider_error';
}

/** Outcomes where an ACTION may have been carried out even though we got no clean answer. */
export function isOutcomeUnknown(outcome: CallOutcome): boolean {
	return outcome === 'timeout' || outcome === 'network_error';
}

const SENSITIVE_KEY_RE =
	/pass(?:word|wd|code)?$|secret|token|api[-_]?key|authori[sz]ation|credential|cookie|session[-_]?id|card[-_]?(?:number|no)|cc[-_]?num|cvv|cvc|ssn|iban|private[-_]?key|^pin$/i;

/** Deep copy with credential-looking keys masked and sizes capped. */
export function redactSensitive(value: unknown, depth = 0): unknown {
	if (depth > MAX_DEPTH) return '[…]';
	if (typeof value === 'string') return value.length > MAX_STRING_CHARS ? `${value.slice(0, MAX_STRING_CHARS)}…` : value;
	if (Array.isArray(value)) {
		const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactSensitive(item, depth + 1));
		if (value.length > MAX_ARRAY_ITEMS) items.push(`[${value.length - MAX_ARRAY_ITEMS} more items not shown]`);
		return items;
	}
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value)) {
			out[key] = SENSITIVE_KEY_RE.test(key) ? '[redacted]' : redactSensitive(child, depth + 1);
		}
		return out;
	}
	return value;
}

/**
 * Read a dot path: "status", "order.tracking.url", "items[0].name",
 * "items[].name" (every element). Undefined when absent.
 */
export function readPath(root: unknown, path: string): unknown {
	const tokens = path
		.replace(/\[(\d*)\]/g, '.[$1]')
		.split('.')
		.filter(Boolean);
	const step = (node: unknown, index: number): unknown => {
		if (index >= tokens.length) return node;
		if (node === undefined || node === null) return undefined;
		const token = tokens[index];
		const arrayToken = token.match(/^\[(\d*)\]$/);
		if (arrayToken) {
			if (!Array.isArray(node)) return undefined;
			if (arrayToken[1] === '') {
				const mapped = node.map((item) => step(item, index + 1)).filter((item) => item !== undefined);
				return mapped.length > 0 ? mapped : undefined;
			}
			return step(node[Number(arrayToken[1])], index + 1);
		}
		if (typeof node !== 'object') return undefined;
		return step((node as Record<string, unknown>)[token], index + 1);
	};
	return step(root, 0);
}

function isEmptyPayload(value: unknown): boolean {
	if (value === null || value === undefined || value === '') return true;
	if (Array.isArray(value)) return value.length === 0;
	if (typeof value === 'object') {
		const entries = Object.values(value as Record<string, unknown>);
		if (entries.length === 0) return true;
		// A list wrapper with nothing in it: {"data": []}, {"results": [], "total": 0}.
		const arrays = entries.filter(Array.isArray);
		return (
			arrays.length > 0 &&
			arrays.every((a) => (a as unknown[]).length === 0) &&
			entries.every((e) => Array.isArray(e) || typeof e !== 'object' || e === null)
		);
	}
	return false;
}

function capText(text: string): string {
	return text.length > MAX_AI_DATA_CHARS ? `${text.slice(0, MAX_AI_DATA_CHARS)}… (truncated)` : text;
}

/** A short, redacted provider error message, when the body carries one. */
export function providerMessage(parsed: unknown): string | null {
	if (!parsed || typeof parsed !== 'object') return null;
	const p = parsed as Record<string, unknown>;
	const candidates: unknown[] = [p.message, p.error_description, p.detail, p.title, p.error];
	if (Array.isArray(p.errors) && p.errors[0]) {
		const first = p.errors[0] as unknown;
		candidates.push(typeof first === 'string' ? first : (first as Record<string, unknown>)?.message);
	}
	if (p.error && typeof p.error === 'object') candidates.push((p.error as Record<string, unknown>).message);
	for (const c of candidates) {
		if (typeof c === 'string' && c.trim()) {
			const clean = c.replace(/\s+/g, ' ').trim();
			// Never hand back anything that looks like it carries a credential.
			if (/bearer\s|api[-_ ]?key|token|secret|password/i.test(clean)) return null;
			return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
		}
	}
	return null;
}

export type SummarizedResponse = {
	outcome: CallOutcome;
	/** Redacted, trimmed, capped data for the AI; null when there is none. */
	data: string | null;
	providerMessage: string | null;
};

export function summarizeResponse(
	response: { status: number; contentType: string | null; body: string; truncated: boolean },
	operation: Pick<ApiOperation, 'responseFields'>,
): SummarizedResponse {
	let outcome = classifyStatus(response.status);
	const contentType = (response.contentType ?? '').toLowerCase();
	const trimmed = response.body.trim();

	let parsed: unknown = undefined;
	if (trimmed && (contentType.includes('json') || /^[[{]/.test(trimmed))) {
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			parsed = undefined;
		}
	}

	if (outcome !== 'success') {
		return { outcome, data: null, providerMessage: providerMessage(parsed) };
	}

	if (response.status === 204 || trimmed === '') return { outcome: 'empty', data: null, providerMessage: null };
	if (response.truncated) return { outcome: 'too_large', data: null, providerMessage: null };

	if (parsed === undefined) {
		// Unparsable JSON, or HTML (a login or error page) — never data the AI
		// should repeat.
		if (contentType.includes('html') || /^<!doctype|^<html/i.test(trimmed) || contentType.includes('json')) {
			return { outcome: 'unexpected_format', data: null, providerMessage: null };
		}
		return { outcome, data: capText(trimmed), providerMessage: null };
	}

	let selected: unknown = parsed;
	if (operation.responseFields.length > 0) {
		const picked: Record<string, unknown> = {};
		for (const field of operation.responseFields) {
			const value = readPath(parsed, field);
			if (value !== undefined) picked[field] = value;
		}
		selected = picked;
	}
	if (isEmptyPayload(selected)) {
		outcome = 'empty';
		return { outcome, data: null, providerMessage: null };
	}
	return { outcome, data: capText(JSON.stringify(redactSensitive(selected))), providerMessage: null };
}

// ─── Conversation state ─────────────────────────────────────────────────────

/**
 * One in-progress external request per conversation, in Durable Object
 * storage (DO_STORAGE_KEYS.externalApiFlow):
 *
 *   collecting  inputs are still being gathered
 *   confirming  everything is known; the customer was shown the exact details
 *               and asked to confirm — `values` is frozen, and a "yes" executes
 *               exactly these, never a re-planned version
 *   executing   the call is in flight; a second "yes" must not send it again
 */
export type ExternalApiFlowState = {
	stage: 'collecting' | 'confirming' | 'executing';
	teamId: string;
	operationId: string;
	values: ArgValues;
	/** One per confirmed attempt; reused if the same details are confirmed again. */
	idempotencyKey: string | null;
	updatedAt: number;
};

export const FLOW_TTL_MS = 30 * 60_000;
/** An `executing` record older than this means the worker died mid-call. */
export const EXECUTING_STALE_MS = 2 * 60_000;

export function isFlowStale(state: ExternalApiFlowState, now = Date.now()): boolean {
	return now - state.updatedAt > FLOW_TTL_MS;
}

/** True when the same operation would be sent with the same values. */
export function sameRequest(a: { operationId: string; values: ArgValues }, b: { operationId: string; values: ArgValues }): boolean {
	if (a.operationId !== b.operationId) return false;
	const keys = new Set([...Object.keys(a.values), ...Object.keys(b.values)]);
	for (const key of keys) if (a.values[key] !== b.values[key]) return false;
	return true;
}

function normaliseReply(message: string): string {
	return message
		.toLowerCase()
		.normalize('NFKC')
		.replace(/[\p{P}\p{S}]+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

const YES_WORDS =
	'(?:yes|yeah|yep|yup|ya|sure|ok|okay|k|confirm|confirmed|correct|right|proceed|go ahead|do it|please do|that s right|that s correct|thats right|sounds good|all good|looks good|perfect|نعم|اي|أي|ايوه|أيوه|ايوا|تمام|اكد|أكد|موافق|اكيد|أكيد|oui|si|sí|ja|evet|да)';
const YES_RE = new RegExp(`^(?:${YES_WORDS} ?)+(?:please|pls|thanks|thank you|من فضلك|لو سمحت|شكرا)?$`, 'u');
const NO_RE =
	/^(?:no|nope|nah|cancel|stop|don t|dont|do not|never mind|nevermind|not now|wait|hold on|لا|الغاء|إلغاء|كنسل|non|nein|hayır|нет)(?: |$)/u;

/**
 * Read a reply to "shall I go ahead?". Deliberately strict: only a message
 * that is NOTHING BUT an affirmation counts as yes — "yes but make it 3
 * guests" is a change, not a confirmation, and goes back to the planner.
 */
export function readConfirmation(message: string): 'yes' | 'no' | 'other' {
	const text = normaliseReply(message);
	if (!text || text.length > 80) return 'other';
	if (YES_RE.test(text)) return 'yes';
	if (NO_RE.test(text) && text.split(' ').length <= 4) return 'no';
	return 'other';
}

/** "Label: value" lines for what the customer is confirming (no fixed/system inputs). */
export function describeValues(operation: ApiOperation, values: ArgValues): string[] {
	return operation.parameters
		.filter((param) => isCustomerFacing(param) && param.name in values)
		.map((param) => `${paramLabel(param)}: ${String(values[param.name])}`);
}

// ─── Planner reply ──────────────────────────────────────────────────────────

export type PlannerDecision = { operationId: string; arguments: Record<string, unknown> } | null;

/** Parse the planner's JSON; anything unexpected is "no call". */
export function parsePlannerReply(text: string | null | undefined, operationIds: ReadonlySet<string>): PlannerDecision {
	if (!text) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== 'object') return null;
	const p = parsed as Record<string, unknown>;
	const operationId = typeof p.operation_id === 'string' ? p.operation_id : null;
	if (!operationId || !operationIds.has(operationId)) return null;
	const args: Record<string, unknown> = {};
	if (p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments)) {
		for (const [key, value] of Object.entries(p.arguments as Record<string, unknown>)) {
			if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) args[key] = value;
		}
	}
	return { operationId, arguments: args };
}

// ─── Rate limiting ──────────────────────────────────────────────────────────

export const CALLS_PER_WINDOW = 12;
export const ACTIONS_PER_WINDOW = 4;
export const RATE_WINDOW_MS = 10 * 60_000;

export type CallLog = { at: number; kind: InteractionType }[];

export function pruneCallLog(log: CallLog, now = Date.now()): CallLog {
	return log.filter((entry) => now - entry.at < RATE_WINDOW_MS);
}

/** Null when another call of this kind is allowed in this conversation now. */
export function rateLimitProblem(log: CallLog, kind: InteractionType, now = Date.now()): string | null {
	const recent = pruneCallLog(log, now);
	if (recent.length >= CALLS_PER_WINDOW) return 'too many lookups in this conversation';
	if (kind === 'action' && recent.filter((entry) => entry.kind === 'action').length >= ACTIONS_PER_WINDOW) {
		return 'too many requests submitted in this conversation';
	}
	return null;
}
