import type { SupabaseClient } from '@supabase/supabase-js';
import {
	AI_LABELLING_APP_CONFIG_KEY,
	MAX_AI_LABELS_PER_TEAM,
	MAX_LABELLING_TURNS,
	buildLabellingSystemPrompt,
	buildLabellingUserPrompt,
	labelNameKey,
	parseLabellingResult,
	parseNewLabels,
	pickLabelColor,
	type LabellingCandidate,
	type LabellingContextMessage,
} from './ai-labelling';
import { providerSignal, resolveIntentProviders } from './escalation-detector';
import { logCreditUsageToLedger } from './supabase';
import { queryPgRead, withWritePgClient } from './pg';
import { createLogger } from './logger';

const log = createLogger('ai_labelling');

/** Total budget for the labelling call across providers. Off the reply path, so generous. */
const LABELLING_BUDGET_MS = 8000;

type LabellingEnv = Env & { DEEPSEEK_API_KEY?: string };

export type AiLabellingInput = {
	teamId: string;
	orgId?: string | null;
	conversationId: string;
	currentMessage: string;
	summary?: string | null;
	recent: LabellingContextMessage[];
};

/**
 * The platform kill switch. A missing row or a failed read means ON — same
 * fail-open rule as the dashboard's app_config reader, so a database hiccup
 * never switches a working feature off.
 */
async function isPlatformLabellingEnabled(env: LabellingEnv): Promise<boolean> {
	try {
		const result = await queryPgRead<{ value: unknown }>(env, `SELECT value FROM app_config WHERE key = $1 LIMIT 1`, [AI_LABELLING_APP_CONFIG_KEY]);
		const row = result?.rows?.[0];
		return row ? row.value !== false : true;
	} catch (error) {
		log.warn('kill_switch_read_failed_defaulting_on', { fn: 'isPlatformLabellingEnabled', error });
		return true;
	}
}

/** One model call, DeepSeek first then OpenAI, returning the raw JSON text. */
async function askModel(
	env: LabellingEnv,
	systemPrompt: string,
	userPrompt: string,
): Promise<{ text: string; inputTokens: number; outputTokens: number; model: string; provider: string } | null> {
	const providers = resolveIntentProviders(env, env.DEEPSEEK_API_KEY);
	if (providers.length === 0) return null;

	const total = new AbortController();
	const totalTimer = setTimeout(() => total.abort(new Error('AI labelling budget exhausted')), LABELLING_BUDGET_MS);
	try {
		for (const provider of providers) {
			const startedAt = Date.now();
			const { signal, done } = providerSignal(provider.timeoutMs, total.signal);
			try {
				const response = await fetch(provider.url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
					body: JSON.stringify({
						model: provider.model,
						messages: [
							{ role: 'system', content: systemPrompt },
							{ role: 'user', content: userPrompt },
						],
						temperature: 0,
						response_format: { type: 'json_object' },
						stream: false,
						...(provider.extraBody ?? {}),
					}),
					signal,
				});
				const data = (await response.json()) as {
					choices?: Array<{ message?: { content?: string } }>;
					usage?: { prompt_tokens?: number; completion_tokens?: number };
					error?: { message?: string };
				};
				const text = data.choices?.[0]?.message?.content?.trim();
				if (!response.ok || !text) {
					log.error('provider_failed', {
						fn: 'askModel',
						provider: provider.name,
						status: 'error',
						httpStatus: response.status,
						durationMs: Date.now() - startedAt,
						error: data.error?.message ?? 'empty response',
					});
					continue;
				}
				return {
					text,
					inputTokens: data.usage?.prompt_tokens ?? 0,
					outputTokens: data.usage?.completion_tokens ?? 0,
					model: provider.model,
					provider: provider.name,
				};
			} catch (error) {
				log.error('provider_threw', { fn: 'askModel', provider: provider.name, status: 'error', durationMs: Date.now() - startedAt, error });
				if (total.signal.aborted) return null;
			} finally {
				done();
			}
		}
		return null;
	} finally {
		clearTimeout(totalTimer);
	}
}

/**
 * Let the AI apply the team's labels to this conversation. Best-effort and
 * silent: never throws, never touches the customer's chat. See ai-labelling.ts
 * for the rules; this is the I/O around them.
 */
export async function applyAiLabels(env: LabellingEnv, supabase: SupabaseClient, input: AiLabellingInput): Promise<void> {
	const startedAt = Date.now();
	try {
		// Every label the team has, in any state: the ones with an ai_hint (and
		// active, not deleted) are what the AI may APPLY — the hint is the opt-in —
		// and all of them are names the AI must not duplicate when it creates one.
		const labelRows = await queryPgRead<{ id: string; name: string; ai_hint: string; is_active: boolean; is_deleted: boolean; created_by_ai: boolean }>(
			env,
			`SELECT id, name, btrim(coalesce(ai_hint, '')) AS ai_hint, is_active, is_deleted, created_by_ai
			 FROM conversation_labels
			 WHERE team_id = $1
			 ORDER BY created_at ASC, id ASC`,
			[input.teamId],
		);
		const teamLabels = labelRows?.rows ?? [];
		const allCandidates = teamLabels.filter((row) => row.is_active && !row.is_deleted && row.ai_hint !== '');

		// The business's own switch for CREATING labels (off by default). Read fresh
		// so turning it off takes effect on the next message.
		const teamRow = await queryPgRead<{ is_ai_label_creation_enabled: boolean }>(env, `SELECT is_ai_label_creation_enabled FROM teams WHERE id = $1 LIMIT 1`, [
			input.teamId,
		]);
		const allowNew = teamRow?.rows?.[0]?.is_ai_label_creation_enabled === true;
		if (allCandidates.length === 0 && !allowNew) return;

		const conversationRow = await queryPgRead<{ metadata: unknown }>(
			env,
			`SELECT metadata FROM conversations WHERE id = $1 AND team_id = $2 LIMIT 1`,
			[input.conversationId, input.teamId],
		);
		const conversation = conversationRow?.rows?.[0];
		if (!conversation) return;

		const metadata = conversation.metadata && typeof conversation.metadata === 'object' ? (conversation.metadata as Record<string, unknown>) : {};
		const turnsSoFar = typeof metadata.ai_label_turns === 'number' ? metadata.ai_label_turns : 0;
		if (turnsSoFar >= MAX_LABELLING_TURNS) return;

		// A label already on the conversation (by a person or an earlier pass) is
		// settled — don't offer it again. Removed rows count too, on purpose: they
		// are tombstones left by a person taking the label off, and the AI must not
		// put it back.
		const appliedRows = await queryPgRead<{ label_id: string }>(
			env,
			`SELECT label_id FROM conversation_label_assignments WHERE conversation_id = $1`,
			[input.conversationId],
		);
		const applied = new Set((appliedRows?.rows ?? []).map((row) => row.label_id));
		const candidates: LabellingCandidate[] = allCandidates.filter((row) => !applied.has(row.id)).map((row) => ({ id: row.id, name: row.name, hint: row.ai_hint }));
		if (candidates.length === 0 && !allowNew) return;

		if (!(await isPlatformLabellingEnabled(env))) {
			log.info('skipped_platform_switch_off', { fn: 'applyAiLabels', convId: input.conversationId, status: 'skipped' });
			return;
		}

		const answer = await askModel(
			env,
			buildLabellingSystemPrompt(candidates, {
				allowNew,
				existingNames: teamLabels.filter((row) => !row.is_deleted).map((row) => row.name),
				deletedNames: teamLabels.filter((row) => row.is_deleted).map((row) => row.name),
			}),
			buildLabellingUserPrompt({ summary: input.summary, recent: input.recent, currentMessage: input.currentMessage }),
		);
		if (!answer) return; // nothing consumed — the next turn tries again

		const labelIds = parseLabellingResult(answer.text, candidates);

		// New labels, only for a team that allows it. Each proposal is checked
		// against the team's REAL labels — the model's own duplicate check is not
		// trusted:
		//  - same name as an unsettled label the AI may apply → that label is used
		//    instead of creating a second one;
		//  - same name as any other label, in any state (inactive, hint-less, or
		//    deleted by the business) → skipped, never resurrected or duplicated;
		//  - the team is at its AI-label cap → skipped.
		const createdLabelIds: string[] = [];
		if (allowNew) {
			let aiLabelCount = teamLabels.filter((row) => row.created_by_ai && !row.is_deleted).length;
			for (const proposal of parseNewLabels(answer.text)) {
				const key = labelNameKey(proposal.name);
				const candidate = candidates.find((row) => labelNameKey(row.name) === key);
				if (candidate) {
					if (!labelIds.includes(candidate.id)) labelIds.push(candidate.id);
					continue;
				}
				if (teamLabels.some((row) => labelNameKey(row.name) === key)) {
					log.info('new_label_skipped_name_exists', { fn: 'applyAiLabels', convId: input.conversationId, teamId: input.teamId, status: 'skipped' });
					continue;
				}
				if (aiLabelCount >= MAX_AI_LABELS_PER_TEAM) {
					log.warn('new_label_skipped_team_cap_reached', { fn: 'applyAiLabels', teamId: input.teamId, cap: MAX_AI_LABELS_PER_TEAM, status: 'skipped' });
					continue;
				}
				try {
					// The team switch and the name check are re-run inside the statement, so
					// a toggle turned off — or the same name created — since the reads above
					// wins. The label is active and applicable at once: review gates nothing.
					const created = await withWritePgClient<{ id: string }>(
						env,
						`INSERT INTO conversation_labels (team_id, name, color, ai_hint, is_active, created_by_ai, metadata)
						 SELECT $1, $2, $3, $4, true, true, $5::jsonb
						 WHERE EXISTS (SELECT 1 FROM teams WHERE id = $1 AND is_ai_label_creation_enabled = true)
						   AND NOT EXISTS (SELECT 1 FROM conversation_labels WHERE team_id = $1 AND lower(btrim(name)) = $6)
						 RETURNING id`,
						[
							input.teamId,
							proposal.name,
							pickLabelColor(proposal.name),
							proposal.hint,
							JSON.stringify({ created: { source: 'ai', conversationId: input.conversationId, model: answer.model, provider: answer.provider } }),
							key,
						],
					);
					const id = created.rows[0]?.id;
					if (id) {
						createdLabelIds.push(id);
						labelIds.push(id);
						aiLabelCount += 1;
					}
				} catch (error) {
					// e.g. the unique (team, name) index when two chats propose the same name at once.
					log.warn('new_label_create_failed', { fn: 'applyAiLabels', convId: input.conversationId, teamId: input.teamId, status: 'error', error });
				}
			}
		}

		// The junction table is the source of truth (a trigger mirrors it into
		// metadata.labels). Re-checking team, active and not-deleted inside the
		// statement means the model's pick is applied only if it is still valid
		// now; ON CONFLICT leaves a label a person added meanwhile untouched.
		if (labelIds.length > 0) {
			await withWritePgClient(
				env,
				`INSERT INTO conversation_label_assignments (conversation_id, label_id, team_id, applied_by_ai)
				 SELECT $1, l.id, $2, true
				 FROM conversation_labels l
				 WHERE l.id = ANY($3::uuid[]) AND l.team_id = $2 AND l.is_active = true AND l.is_deleted = false
				 ON CONFLICT (conversation_id, label_id) DO NOTHING`,
				[input.conversationId, input.teamId, labelIds],
			);
		}

		// The turn counter moves even when nothing matched: that is a real look at
		// the conversation. A separate statement from the insert on purpose — the
		// insert's mirror trigger rewrites this same row's metadata.
		await withWritePgClient(
			env,
			`UPDATE conversations
			 SET metadata = jsonb_set(
			   coalesce(metadata, '{}'::jsonb),
			   '{ai_label_turns}',
			   to_jsonb(coalesce((CASE WHEN jsonb_typeof(metadata->'ai_label_turns') = 'number' THEN (metadata->>'ai_label_turns')::int END), 0) + 1),
			   true
			 )
			 WHERE id = $1 AND team_id = $2`,
			[input.conversationId, input.teamId],
		);

		if (input.orgId) {
			// Audit-only (credits = 0): tagging is work the business did not ask for
			// per call, so it never eats the monthly answer allowance.
			await logCreditUsageToLedger(supabase, {
				orgId: input.orgId,
				teamId: input.teamId,
				conversationId: input.conversationId,
				action: 'intent_preprocess',
				credits: 0,
				inputTokens: answer.inputTokens,
				outputTokens: answer.outputTokens,
				aiModel: answer.model,
				aiFamily: answer.provider,
				metadata: { purpose: 'ai_labelling', created_labels: createdLabelIds.length },
			});
		}

		log.info('labels_applied', {
			fn: 'applyAiLabels',
			convId: input.conversationId,
			teamId: input.teamId,
			labelIds,
			createdLabelIds,
			provider: answer.provider,
			status: 'success',
			durationMs: Date.now() - startedAt,
		});
	} catch (error) {
		log.error('apply_failed', { fn: 'applyAiLabels', convId: input.conversationId, status: 'error', durationMs: Date.now() - startedAt, error });
	}
}
