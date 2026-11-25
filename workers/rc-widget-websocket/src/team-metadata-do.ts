import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';
import { fetchAllowedContentTypesFromDB } from '../utils/knowledge-content-types';
import { getOrgCreditsUsedThisMonth } from '../utils/credits';
import { createSupabaseClient, isBookingIncludedInPlan } from '../utils/supabase';
import { PlanLimitCodes } from '../lib/constants/chat-room.constants';
import type { GroupedTeamWithPlanLimit, PermissionCode, TeamWithPlanLimitDbResponse } from '../lib/types/chat-room.types';
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '../utils/logger';

const log = createLogger('team_metadata_do');

// Base schema that matches TeamWithPlanLimit
const teamWithPlanLimitSchema = z.object({
	team_id: z.string(),
	name: z.string(),
	ai_agent_type: z.string().nullable(),
	description: z.string().nullable(),
	business_industry: z.object({ key: z.string(), displayName: z.string(), customLabel: z.string().optional() }).nullable(),
	extraction_prompt_override: z.string().nullable(),
	question_enrich_prompt: z.string().nullable(),
	fallback_response: z.string().nullable(),
	locale: z.string().nullable(),
	agent_max_capacity: z.number().nullable(),
	org_id: z.string(),
	org_plan_id: z.string(),
	permission_code: z.string(),
	plan_limit: z.string(), // comes back as text from SQL
	data_type: z.string(), // e.g. "number"
	ticket_prefix: z.string().nullable(),
	key: z.string().nullable(),
	display_name: z.string().nullable(),
	domain_description: z.string().nullable(),
	default_system_instruction: z.string().nullable(),
	default_answer_prompt: z.string().nullable(),
	default_intent_filter_prompt: z.string().nullable(),
});

// Now embed that schema inside your metadata body
export const teamMetadataBodySchema = z.object({
	teamConfig: teamWithPlanLimitSchema.nullable(),
});

// Inferred type
export type TeamMetadataBody = z.infer<typeof teamMetadataBodySchema>;
const TEAM_METADATA_KEY = 'team_metadata';
const AI_MSG_COUNT_KEY = 'ai_msg_count';
/** How often the hot counter reconciles against the credit_usage ledger. */
const LEDGER_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const ALLOWED_CONTENT_TYPES_KEY = 'allowed_content_types';
const TEAM_ID_KEY = 'team_id';

export class TeamMetadataDO extends DurableObject {
	// This stays alive in memory across requests, serving as an instant cache, ephemeral storage
	private cachedCount: number | null = null;
	private lastLedgerSyncAt = 0;
	private allowedContentTypes: string[] | null = null;
	private allowedContentTypesPromise: Promise<string[]> | null = null;
	private teamConfig: GroupedTeamWithPlanLimit | null = null;
	private teamConfigPromise: Promise<GroupedTeamWithPlanLimit | null> | null = null;
	/** plan_permissions.default_value for ai_credits_per_month, read at most once per DO lifetime. */
	private cachedAiMsgCountDefault: number | null = null;
	private teamId: string | null = null;
	private readonly supabase: SupabaseClient;

	constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
		super(ctx, env);
		this.supabase = createSupabaseClient({
			SUPABASE_URL: env.SUPABASE_URL,
			SUPABASE_SERVICE_KEY: env.SUPABASE_SERVICE_KEY,
		});
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const start = Date.now();
		log.info('request_started', { pathname: url.pathname, teamId: url.searchParams.get('team_id') });

		try {
			return await this.handleFetch(request, url);
		} finally {
			log.info('request_completed', { pathname: url.pathname, durationMs: Date.now() - start });
		}
	}

	private async handleFetch(request: Request, url: URL): Promise<Response> {
		const teamId = url.searchParams.get('team_id') ?? null;
		if (!teamId) {
			log.error('team_id_is_required');
			return Response.json({ error: 'Team ID is required' }, { status: 400 });
		}
		const existingTeamId = this.teamId ?? (await this.ctx.storage.get<string>(TEAM_ID_KEY)) ?? null;
		if (!existingTeamId) {
			await this.ctx.storage.put(TEAM_ID_KEY, teamId);
			this.teamId = teamId;
		}
		if (url.pathname === '/increment-ai-msg-count' && request.method === 'POST') {
			// The limit is defined on the ORG's plan, so any team of the org
			// resolves it.
			//
			// Prefer what the caller passed. This instance is keyed by ORG, so it
			// only ever receives this route — never the /set-metadata refresh that
			// keeps the team-keyed instance current — and getTeamMetadataFromTeamDO
			// caches in memory with no invalidation. A warm instance therefore
			// serves whatever plan config it read when it first woke, which after a
			// plan change is stale until the DO is evicted or the worker redeploys.
			// ChatRoom re-reads the config from the DB on every message, so its
			// values are the fresh ones; falling back to our own is only for callers
			// that don't supply them.
			const limitFromCaller = this.parseAiMsgCountLimit(url.searchParams.get('limit'));
			let aiMessageCountLimit = limitFromCaller;
			let orgId = url.searchParams.get('org_id');
			if (aiMessageCountLimit === null || !orgId) {
				const teamConfig = await this.getTeamMetadataFromTeamDO(teamId);
				aiMessageCountLimit = aiMessageCountLimit ?? (await this.resolveAiMsgCountLimit(teamConfig));
				orgId = orgId ?? teamConfig?.org_id ?? null;
			}

			// Validate the limit from metadata
			if (!aiMessageCountLimit) {
				log.error('ai_message_count_limit_missing_in_metadata');
				return Response.json({ error: 'AI message count limit not found in metadata' }, { status: 500 });
			}

			// 1. Hot counter lives in DO memory; the credit_usage ledger is only
			// consulted to SEED it (cold start / month rollover) and to RE-SYNC
			// every LEDGER_SYNC_INTERVAL_MS — that's how dashboard-runtime
			// replies (which never hit this DO) join the org-wide count without
			// a Postgres read per message.
			await this.ensureUsageCount(orgId);

			// 2. Instant memory check (zero-latency). -1 means unlimited.
			if (aiMessageCountLimit !== -1 && this.cachedCount! >= aiMessageCountLimit) {
				log.info('ai_msg_count_limit_exceeded', {
					component: 'team_usage_tracker',
					cachedCount: this.cachedCount,
					aiMessageCountLimit,
				});
				return Response.json({ allowed: false, currentUsage: this.cachedCount }, { status: 429 });
			}

			// 3. Increment the memory counter instantly
			this.cachedCount = (this.cachedCount ?? 0) + 1;
			this.persistUsageCount();

			return Response.json({ allowed: true, currentUsage: this.cachedCount });
		}

		/**
		 * Record credits ALREADY SPENT — no gate, no refusal.
		 *
		 * Voice calls are priced only once they end (a variable number of
		 * credits, minimum 15), so they cannot use the check-and-increment path
		 * above: by the time the cost is known the model time is spent, and
		 * refusing to record it would just hide the spend. Without this the
		 * counter would not see a call until the next ledger re-sync, leaving a
		 * window in which more calls sail past the allowance check.
		 *
		 * Deliberately tolerates a missing/invalid plan limit: the spend
		 * happened either way and must land in the counter regardless.
		 */
		if (url.pathname === '/add-ai-msg-count' && request.method === 'POST') {
			const requested = Number(url.searchParams.get('credits') ?? '1');
			if (!Number.isInteger(requested) || requested < 1) {
				log.error('invalid_credits_amount', { component: 'team_usage_tracker', requested });
				return Response.json({ error: 'credits must be a positive integer' }, { status: 400 });
			}

			const teamConfig = await this.getTeamMetadataFromTeamDO(teamId);
			await this.ensureUsageCount(teamConfig?.org_id ?? null);

			this.cachedCount = (this.cachedCount ?? 0) + requested;
			this.persistUsageCount();

			log.info('recorded_spent_credits', { component: 'team_usage_tracker', credits: requested, currentUsage: this.cachedCount });
			return Response.json({ currentUsage: this.cachedCount });
		}

		if (url.pathname === '/get-ai-msg-count' && request.method === 'GET') {
			const teamConfig = await this.getTeamMetadataFromTeamDO(teamId);
			const aiMessageCountLimit = await this.resolveAiMsgCountLimit(teamConfig);
			if (!aiMessageCountLimit) {
				log.error('invalid_ai_msg_count_limit', { component: 'team_usage_tracker', aiMessageCountLimit });
				return Response.json({ error: 'Value not found or invalid' }, { status: 400 });
			}
			await this.ensureUsageCount(teamConfig?.org_id ?? null);
			log.info('ai_message_count_served_from_cache', { cachedCount: this.cachedCount });
			if (aiMessageCountLimit !== -1 && this.cachedCount! >= aiMessageCountLimit) {
				log.info('ai_msg_count_limit_exceeded', {
					component: 'team_usage_tracker',
					cachedCount: this.cachedCount,
					aiMessageCountLimit,
				});
				return Response.json({ error: 'AI message count limit exceeded', currentUsage: this.cachedCount }, { status: 429 });
			}
			return Response.json({ aiMsgCount: this.cachedCount }, { status: 200 });
		}

		if (url.pathname === '/get-metadata' && request.method === 'GET') {
			const currentTeamId = await this.getTeamIdFromStorage();
			if (currentTeamId) {
				await this.getTeamMetadataFromTeamDO(currentTeamId);
			}
			return Response.json({ teamConfig: this.teamConfig });
		}

		if (url.pathname === '/set-metadata' && request.method === 'POST') {
			const currentTeamId = await this.getTeamIdFromStorage();
			if (!currentTeamId) {
				log.error('get_team_id_from_storage_failed');
				return Response.json({ error: 'Failed to get team ID from storage' }, { status: 500 });
			}

			this.teamConfig = null;
			this.teamConfigPromise = null;

			const teamMetadata = await this.getTeamMetadataFromTeamDO(currentTeamId);
			if (!teamMetadata) {
				log.error('get_team_metadata_from_do_failed', { teamId });
				return Response.json({ error: 'Failed to get team metadata from DO' }, { status: 500 });
			}
			return Response.json({ ok: true }, { status: 201 });
		}

		if (url.pathname === '/get-allowed-content-types' && request.method === 'GET') {
			const currentTeamId = await this.getTeamIdFromStorage();
			if (!currentTeamId) {
				log.error('get_team_id_from_storage_failed');
				return Response.json({ error: 'Failed to get team ID from storage' }, { status: 500 });
			}

			const allowedContentTypes = await this.getAllowedContentTypes(currentTeamId);
			return Response.json({ allowedContentTypes });
		}

		if (url.pathname === '/refresh-allowed-content-types' && request.method === 'POST') {
			const currentTeamId = await this.getTeamIdFromStorage();
			if (!currentTeamId) {
				log.error('get_team_id_from_storage_failed');
				return Response.json({ error: 'Failed to get team ID from storage' }, { status: 500 });
			}

			const allowedContentTypes = await this.refreshAllowedContentTypes(currentTeamId);
			return Response.json({ ok: true, allowedContentTypes });
		}

		return new Response('Not Found', { status: 404 });
	}

	async alarm() {
		// Clear both the persistent storage AND the live memory cache at the
		// start of the new billing month
		this.cachedCount = 0;
		// Force an early ledger re-sync in the new month (picks up any
		// dashboard-runtime usage logged around the rollover).
		this.lastLedgerSyncAt = 0;
		// Clear only the AI msg count
		await this.ctx.storage.delete(AI_MSG_COUNT_KEY);
	}

	private getNextMonthStartUTC(): number {
		const now = new Date();
		return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0);
	}

	// ── Get config from DB ────────────────────────────────────────────
	private async getTeamConfigFromDB({
		teamId,
		dynamicPermissionCode,
	}: {
		teamId: string;
		dynamicPermissionCode?: string;
	}): Promise<GroupedTeamWithPlanLimit | null> {
		try {
			const dbStart = Date.now();
			log.info('team_config_query_started', { teamId });

			let data: TeamWithPlanLimitDbResponse[] | null = null;
			let error: PostgrestError | null = null;
			if (dynamicPermissionCode) {
				const { data: dataLocal, error: errorLocal } = (await this.supabase
					.from('team_with_plan_limits')
					.select('*')
					.eq('team_id', teamId)
					.eq('permission_code', dynamicPermissionCode)
					.select()) as { data: TeamWithPlanLimitDbResponse[] | null; error: PostgrestError | null };
				data = dataLocal;
				error = errorLocal;
			} else {
				const { data: dataLocal, error: errorLocal } = (await this.supabase
					.from('team_with_plan_limits')
					.select('*')
					.eq('team_id', teamId)
					.select()) as { data: TeamWithPlanLimitDbResponse[] | null; error: PostgrestError | null };
				data = dataLocal;
				error = errorLocal;
			}
			log.info('team_config_query_completed', { teamId, durationMs: Date.now() - dbStart, rows: data?.length ?? 0 });
			log.info('team_config_loaded_from_db', { rows: data?.length ?? 0 });
			if (error) {
				log.error('get_team_config_db_database_error_failed', { error });
				throw error;
			}
			if (!data || data.length === 0) {
				return null;
			}

			const grouped = data.reduce((acc: Record<string, GroupedTeamWithPlanLimit>, row) => {
				if (!acc[row.team_id]) {
					const {
						key,
						display_name,
						domain_description,
						default_system_instruction,
						default_answer_prompt,
						default_intent_filter_prompt,
						...teamData
					} = row;
					acc[row.team_id] = {
						...teamData,
						custom_instructions: null,
						agent_runtime_config: null,
						agent_behaviour_config: null,
						agent_display_name: null,
						data_collection_config: null,
						// Off until the teams read below says otherwise — a failed read
						// must never turn booking ON.
						is_booking_enabled: false,
						permissions: {},
						industry: key
							? {
									key,
									display_name,
									domain_description,
									default_system_instruction,
									default_answer_prompt,
									default_intent_filter_prompt,
								}
							: null,
					};
				}

				const permissionCode = row.permission_code as PermissionCode;
				acc[row.team_id].permissions[permissionCode] = {
					plan_limit: row.plan_limit,
					data_type: row.data_type as 'number' | 'boolean' | 'string',
				};

				return acc;
			}, {});

			const team = Object.values(grouped)[0] ?? null;
			if (team) {
				const asRecord = (value: unknown): Record<string, unknown> | null =>
					typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

				// The team_with_plan_limits view doesn't expose these columns, so pull
				// them straight from teams. agent_runtime_config carries aiAssist
				// guardrails, channels, voice, cache; agent_behaviour_config carries the
				// wizard's Creativity + Tone of Voice + When-No-Information cards;
				// data_collection_config carries the Customer Data Collection step.
				const { data: extra, error: extraError } = await this.supabase
					.from('teams')
					.select('agent_runtime_config, agent_behaviour_config, custom_instructions, data_collection_config, is_booking_enabled')
					.eq('id', teamId)
					.maybeSingle();
				if (extraError) {
					log.error('fetch_agent_runtime_config_failed', { error: extraError });
				} else if (extra) {
					team.agent_runtime_config = asRecord(extra.agent_runtime_config);
					team.agent_behaviour_config = asRecord(extra.agent_behaviour_config);
					team.data_collection_config = asRecord(extra.data_collection_config);
					team.custom_instructions = typeof extra.custom_instructions === 'string' ? extra.custom_instructions : null;
					// Booking is on only when the business switched it on AND its plan
					// includes it, so every consumer of this flag (offering times,
					// the booking intent, the escalation detector) is plan-gated in one
					// place. The plan read only runs for businesses that have it on, and
					// fails closed.
					team.is_booking_enabled =
						extra.is_booking_enabled === true && (await isBookingIncludedInPlan(this.supabase, team.org_plan_id));
				}

				// The AI persona name ("Agent Display Name") lives in the widget embed
				// config (chatbot_scripts.appearance.agentDisplayName) — the same source
				// the widget renders from. Resolve it here (earliest active script, the
				// dashboard's convention) so the system-prompt identity can use it.
				const { data: scriptRow, error: scriptError } = await this.supabase
					.from('chatbot_scripts')
					.select('appearance')
					.eq('team_id', teamId)
					.eq('is_active', true)
					.order('created_at', { ascending: true })
					.limit(1)
					.maybeSingle();
				if (scriptError) {
					log.error('fetch_chatbot_scripts_appearance_failed', { error: scriptError });
				} else {
					const appearance = asRecord(scriptRow?.appearance);
					const displayName = appearance && typeof appearance.agentDisplayName === 'string' ? appearance.agentDisplayName.trim() : '';
					team.agent_display_name = displayName || null;
				}
			}
			return team;
		} catch (error) {
			log.error('get_team_config_from_db_failed', { error });
			throw error;
		}
	}

	// ── Get config from TeamMetadataDO ────────────────────────────────────────────
	private async getTeamMetadataFromTeamDO(teamId: string): Promise<GroupedTeamWithPlanLimit | null> {
		if (this.teamConfig) {
			return this.teamConfig;
		}

		if (!this.teamConfigPromise) {
			this.teamConfigPromise = this.getTeamConfigFromDB({ teamId })
				.then(async (config) => {
					this.teamConfig = config;
					if (config) {
						await this.ctx.storage.put(TEAM_METADATA_KEY, JSON.stringify(config));
					}
					return config;
				})
				.catch((error) => {
					log.error('get_team_metadata_from_do_failed', { error });
					this.teamConfigPromise = null;
					return null;
				});
		}

		return this.teamConfigPromise;
	}

	// -- Get team ID from storage ────────────────────────────────────────────
	private async getTeamIdFromStorage(): Promise<string | null> {
		if (this.teamId) {
			return this.teamId;
		}
		this.teamId = (await this.ctx.storage.get<string>(TEAM_ID_KEY)) ?? null;
		return this.teamId;
	}

	private async getAllowedContentTypes(teamId: string): Promise<string[]> {
		// A non-null in-memory value (INCLUDING an empty list) means we already
		// resolved this team's content types during this DO's lifetime — serve it
		// without a DB round-trip on every message. Must be an explicit null check:
		// `[]` is truthy, but is also a legitimate "no content types" answer here.
		if (this.allowedContentTypes !== null) {
			log.info('allowed_content_types_from_memory_cache', { allowedContentTypes: this.allowedContentTypes });
			return this.allowedContentTypes;
		}

		// Persisted storage is trusted only when NON-EMPTY. An empty stored array is
		// treated as "not cached" so a team that had no content types when first
		// seen (and has since indexed some) recovers on its next cold start instead
		// of being pinned to `[]` forever — the original bug was `if (stored)`
		// accepting `[]`. New indexing also force-refreshes this immediately via the
		// Cloud Run → /refresh-allowed-content-types call.
		const stored = await this.ctx.storage.get<string[]>(ALLOWED_CONTENT_TYPES_KEY);
		if (stored && stored.length > 0) {
			this.allowedContentTypes = stored;
			log.info('allowed_content_types_from_storage', { stored });
			return stored;
		}

		if (!this.allowedContentTypesPromise) {
			this.allowedContentTypesPromise = this.loadAllowedContentTypesFromDB(teamId)
				.then(async (types) => {
					this.allowedContentTypes = types;
					await this.ctx.storage.put(ALLOWED_CONTENT_TYPES_KEY, types);
					log.info('allowed_content_types_from_db', { types });
					return types;
				})
				.catch((error) => {
					log.error('load_allowed_content_types_failed', { error });
					this.allowedContentTypesPromise = null;
					return [];
				});
		}

		return this.allowedContentTypesPromise;
	}

	private async refreshAllowedContentTypes(teamId: string): Promise<string[]> {
		this.allowedContentTypes = null;
		this.allowedContentTypesPromise = null;

		const types = await this.loadAllowedContentTypesFromDB(teamId);
		this.allowedContentTypes = types;
		await this.ctx.storage.put(ALLOWED_CONTENT_TYPES_KEY, types);
		return types;
	}

	private async loadAllowedContentTypesFromDB(teamId: string): Promise<string[]> {
		const dbStart = Date.now();
		log.info('allowed_content_types_db_start', { team: teamId });
		const types = await fetchAllowedContentTypesFromDB(this.env, teamId);
		log.info('allowed_content_types_db_end_ms', { team: teamId, took: Date.now() - dbStart, count: types.length });
		return types;
	}

	/**
	 * Parse a raw ai_credits_per_month value. A positive integer is an
	 * allowance, -1 is unlimited; anything else (missing, blank, 0, NaN,
	 * fractional) is not a usable limit and yields null.
	 */
	private parseAiMsgCountLimit(rawLimit: string | null): number | null {
		const parsed = rawLimit ? Number(rawLimit) : null;
		const isValidLimit = parsed && Number.isInteger(parsed) && (parsed > 0 || parsed === -1);
		return isValidLimit ? parsed : null;
	}

	// -- Read + validate the ai_credits_per_month plan limit from a team config ──
	// The limit is defined on the ORG's plan, so any team of the org resolves
	// the same value.
	//
	// Resolution order is the dashboard's (lib/plans/limits.ts): the plan's
	// own assignment value first, then the code's platform default. The
	// fallback exists because team_with_plan_limits INNER JOINs
	// plan_permissions_assignment — a plan with no assignment row for the code
	// produces NO ROW, so the limit reads as missing and is indistinguishable
	// from a broken config. Failing closed there silences the AI for every org
	// on that plan (which is exactly what the `free` plan did), so a plan
	// simply missing the row falls back rather than taking chat down.
	private async resolveAiMsgCountLimit(teamConfig: GroupedTeamWithPlanLimit | null): Promise<number | null> {
		const planLimit = teamConfig?.permissions[PlanLimitCodes.AI_CREDITS_PER_MONTH]?.plan_limit ?? null;
		const fromPlan = this.parseAiMsgCountLimit(planLimit);
		log.info('ai_msg_count_limit_from_metadata', { component: 'team_usage_tracker', aiMessageCountLimit: fromPlan });
		if (fromPlan !== null) {
			return fromPlan;
		}

		const fromDefault = await this.readAiMsgCountDefaultLimit();
		if (fromDefault !== null) {
			log.warn('ai_msg_count_limit_from_plan_default', {
				component: 'team_usage_tracker',
				planId: teamConfig?.org_plan_id ?? null,
				aiMessageCountLimit: fromDefault,
			});
			return fromDefault;
		}

		log.error('invalid_ai_msg_count_limit', { component: 'team_usage_tracker', aiMessageCountLimit: fromPlan });
		return null;
	}

	/**
	 * The platform default for ai_credits_per_month
	 * (plan_permissions.default_value), cached in DO memory after the first
	 * read. Only consulted when the org's plan has no usable assignment value,
	 * so on a correctly seeded plan this query never runs.
	 */
	private async readAiMsgCountDefaultLimit(): Promise<number | null> {
		if (this.cachedAiMsgCountDefault !== null) {
			return this.cachedAiMsgCountDefault;
		}
		try {
			const { data, error } = await this.supabase
				.from('plan_permissions')
				.select('default_value')
				.eq('permission_code', PlanLimitCodes.AI_CREDITS_PER_MONTH)
				.eq('is_active', true)
				.maybeSingle();
			if (error) {
				log.error('ai_msg_count_default_limit_query_failed', { component: 'team_usage_tracker', error });
				return null;
			}
			const parsed = this.parseAiMsgCountLimit(typeof data?.default_value === 'string' ? data.default_value : null);
			this.cachedAiMsgCountDefault = parsed;
			return parsed;
		} catch (error) {
			log.error('ai_msg_count_default_limit_query_failed', { component: 'team_usage_tracker', error });
			return null;
		}
	}

	/**
	 * Flush the memory counter to DO storage in the background, arming the
	 * month-rollover alarm if it isn't already. Fire-and-forget on purpose —
	 * the memory counter is what enforcement reads, so a slow disk write must
	 * never sit on the request path. Storage is a crash backstop, and the
	 * ledger re-sync repairs anything a lost write drops.
	 */
	private persistUsageCount(): void {
		this.ctx.waitUntil(
			(async () => {
				try {
					log.info('writing_to_storage', { component: 'team_usage_tracker', cachedCount: this.cachedCount });
					await this.ctx.storage.put(AI_MSG_COUNT_KEY, this.cachedCount);
					const currentAlarm = await this.ctx.storage.getAlarm();
					if (currentAlarm === null) {
						log.info('setting_month_rollover_alarm', { component: 'team_usage_tracker' });
						await this.ctx.storage.setAlarm(this.getNextMonthStartUTC());
					}
				} catch (err) {
					log.error('background_storage_update_failed', { component: 'team_usage_tracker', error: err });
				}
			})(),
		);
	}

	/**
	 * Make sure the in-memory usage counter is populated. The counter is the
	 * HOT store (checked and incremented per message with zero Postgres reads);
	 * the credit_usage ledger is the durable source of truth it reconciles
	 * against:
	 *   - cold start / month rollover: seed from the ledger's SUM since the
	 *     start of the current calendar month UTC (falls back to DO storage,
	 *     then 0, when the ledger is unreachable)
	 *   - every LEDGER_SYNC_INTERVAL_MS: re-sync, taking the max of both — the
	 *     ledger contributes dashboard-runtime replies this DO never saw, the
	 *     memory count contributes replies whose ledger writes are still in
	 *     flight. Max never lowers the count, so re-sync can't over-allow.
	 */
	private async ensureUsageCount(orgId: string | null): Promise<void> {
		const now = Date.now();

		if (this.cachedCount === null) {
			const stored = await this.ctx.storage.get<number>(AI_MSG_COUNT_KEY);
			let seeded = stored ?? 0;
			if (orgId) {
				try {
					seeded = Math.max(seeded, await getOrgCreditsUsedThisMonth(this.env, orgId));
				} catch (error) {
					log.error('ledger_seed_failed_using_stored_count', { component: 'team_usage_tracker', orgId, error });
				}
			}
			this.cachedCount = seeded;
			this.lastLedgerSyncAt = now;
			log.info('usage_counter_seeded', { component: 'team_usage_tracker', orgId, seeded });
			return;
		}

		if (orgId && now - this.lastLedgerSyncAt >= LEDGER_SYNC_INTERVAL_MS) {
			this.lastLedgerSyncAt = now;
			try {
				const ledgerCount = await getOrgCreditsUsedThisMonth(this.env, orgId);
				if (ledgerCount > this.cachedCount) {
					log.info('ledger_re_sync_raised_count', {
						component: 'team_usage_tracker',
						orgId, from: this.cachedCount, to: ledgerCount,
					});
					this.cachedCount = ledgerCount;
				}
			} catch (error) {
				log.error('ledger_re_sync_failed_keeping_memory_count', { component: 'team_usage_tracker', orgId, error });
			}
		}
	}
}
