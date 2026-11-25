import { createSupabaseClient, getChatbotScriptByToken, isVoiceIncludedInPlan, isWhitelabelIncludedInPlan } from '../utils/supabase';
import { resolveStoredImageUrl } from '../utils/image-url';
import { readWidgetConfigSource, writeWidgetConfigSource, type WidgetConfigSource } from '../utils/widget-config-cache';

type PoweredBy = {
	title: string;
	url: string;
};

/** Normalized chatbot_scripts.white_label (powered-by footer + disclaimer). */
type WhiteLabelConfig = {
	enabled: boolean;
	brandName: string;
	logoUrl: string | null;
	disclaimer: string;
};

/**
 * Widget appearance from the AI-agent wizard, stored in `chatbot_scripts.appearance`.
 * Passed through to the embed script/iframe so every setting in the dashboard
 * preview is reflected in the live widget. `null` when the team has no saved
 * wizard config yet — the widget then falls back to the legacy script fields.
 */
export type WidgetAppearance = {
	agentDisplayName: string;
	headerName: string;
	tagline: string;
	replyTime: string;
	theme: 'light' | 'dark' | 'auto';
	primaryColor: string;
	/** Launcher button background; "" follows primary, "transparent" drops the fill. */
	iconBgColor: string;
	/** Launcher icon (foreground) color; "" renders the default white. */
	/** Widget header foreground. '' = default white. */
	headerTextColor: string;
	launcherIconColor: string;
	fontFamily: string;
	/** Chat pane background behind the messages. '' = widget theme default. */
	chatBackgroundColor: string;
	/** One colour for the AI reply bubbles AND the welcome banner. '' = theme default. */
	cardColor: string;
	/** Text colour inside those cards. '' = theme default. */
	cardTextColor: string;
	launcherShape: 'round' | 'square' | 'wide';
	launcherIcon: string;
	/** Custom launcher icon image; when set the widget renders it instead of the preset. */
	launcherIconUrl: string | null;
	bubblePosition: 'left' | 'right' | 'center';
	chatScreenEnabled: boolean;
	greetingMessage: string;
	starterQuestions: string[];
	welcomeBannerEnabled: boolean;
	welcomeTitle: string;
	welcomeSubtitle: string;
	welcomeDelaySeconds: number;
	notificationSound: boolean;
	logoUrl: string | null;
	avatarUrl: string | null;
	/** Preset icon used as the chat avatar when no avatarUrl is set. '' = initials. */
	avatarIcon: string;
	displayFilePicker: boolean;
	displayEmojiPicker: boolean;
	allowEndConversation: boolean;
	/** Like/dislike buttons under the AI's replies. Off unless the tenant opts in. */
	messageFeedbackEnabled: boolean;
	poweredByEnabled: boolean;
	poweredByName: string;
	poweredByLogoUrl: string | null;
	disclaimer: string;
};

export type WidgetConfig = {
	visitor_id: string;
	team_id: string;
	chatbot_script_id: string;
	allowed_file_types: string[];
	max_file_size: number;
	attachments_enabled: boolean;
	is_widget_enabled: boolean;
	allowed_domains: string[];
	powered_by: PoweredBy;
	widget_token?: string;
	widget_color?: string;
	widget_position?: string;
	bot_name?: string;
	bot_avatar_url?: string | null;
	greeting_message?: string | null;
	welcome_title: string;
	welcome_subtitle: string;
	welcome_cta_label: string;
	welcome_suggested_prompts: string[];
	/** Header call button: the org's plan includes AI Voice AND the AI Agent
	 *  step's Agent Type is Voice Only / Text + Voice. Both must hold. */
	voice_enabled: boolean;
	/** Whether the visitor may TYPE. False only for a Voice Only agent, where
	 *  the transcript stays readable but the composer is replaced by a notice.
	 *  Enforced again in ChatRoom — hiding a composer is not a rule. */
	text_enabled: boolean;
	/**
	 * Seconds to wait after page load before the launcher appears — the wizard's
	 * "Widget Popup Delay", stored in teams.agent_runtime_config.voice.advanced.
	 * It rides on the widget config (not the live-token response) because the
	 * launcher is rendered long before any call starts.
	 */
	popup_delay_seconds: number;
	appearance: WidgetAppearance | null;
};

/**
 * Launcher delay when the team never set one. Mirrors
 * defaultAdvancedVoiceSettings().popupDelaySeconds in lib/ai-setup/types.ts —
 * effectively "show it right away".
 */
const DEFAULT_POPUP_DELAY_SECONDS = 0.1;

/** Read the launcher delay out of teams.agent_runtime_config.voice.advanced. */
function readPopupDelaySeconds(agentRuntimeConfig: unknown): number {
	const asRecord = (value: unknown): Record<string, unknown> | null =>
		value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
	const advanced = asRecord(asRecord(asRecord(agentRuntimeConfig)?.voice)?.advanced);
	const value = advanced?.popupDelaySeconds;
	if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_POPUP_DELAY_SECONDS;
	// Schema range (lib/ai-agent/schemas.ts); a negative value just means "now".
	return Math.min(Math.max(value, 0), 600);
}

/** teams.ai_agent_type values that include spoken conversation. */
const VOICE_AGENT_TYPES = new Set(['VOICE', 'TEXTANDVOICE']);

/** The one agent type that speaks but does not type. */
const VOICE_ONLY_AGENT_TYPE = 'VOICE';

/** Normalized teams.ai_agent_type, or '' when the team never chose one. */
export function readAgentType(script: { teams?: { ai_agent_type?: string | null } | null } | null): string {
	const agentType = script?.teams?.ai_agent_type;
	return typeof agentType === 'string' ? agentType.trim().toUpperCase() : '';
}

/**
 * Is typed chat available on this widget? Everything except a Voice Only
 * agent, which answers by call and leaves the transcript read-only. Note this
 * does NOT consider the plan: losing the voice entitlement must not also take
 * typing away, so a downgraded Voice Only team falls back to text.
 */
export function isTextEnabledForScript(
	script: { teams?: { ai_agent_type?: string | null } | null } | null,
	voiceActive: boolean,
): boolean {
	if (!script) return true;
	return !(voiceActive && readAgentType(script) === VOICE_ONLY_AGENT_TYPE);
}

/**
 * Is the header call button available for this widget? Requires BOTH halves of
 * the gate: the plan entitlement (`ai_voice_enabled`, resolved by the caller)
 * and the owner's Agent Type choice on the AI Agent step. Either one off means
 * no button and no token mint.
 */
export function isVoiceEnabledForScript(
	script: { teams?: { ai_agent_type?: string | null } | null } | null,
	voiceActive: boolean,
): boolean {
	if (!script || !voiceActive) return false;
	return VOICE_AGENT_TYPES.has(readAgentType(script));
}

const DEFAULT_ALLOWED_FILE_TYPES = [
	'image/jpeg',
	'image/png',
	'image/gif',
	'image/webp',
	'application/pdf',
	'application/msword',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'application/vnd.ms-excel',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'text/plain',
	'text/csv',
] as const;

const DEFAULT_MAX_FILE_SIZE = 1048576;
const DEFAULT_POWERED_BY: PoweredBy = {
	title: 'ReplyCleverly',
	url: 'https://replycleverly.com',
};
const DEFAULT_WELCOME_TITLE = 'Hello! 👋';
const DEFAULT_WELCOME_SUBTITLE = "Our team is here to answer your questions. Start a conversation and we'll get back to you right away.";
const DEFAULT_WELCOME_CTA_LABEL = 'Start Chat';
const DEFAULT_WELCOME_SUGGESTED_PROMPTS = [] as const;

function nonEmptyString(value: unknown, fallback: string): string {
	return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/**
 * Normalize chatbot_scripts.white_label. When the org has no whitelabel
 * entitlement (free plan, never subscribed, or downgraded since saving) the
 * stored customization is ignored: the default ReplyCleverly badge is forced
 * ON. The disclaimer is not part of whitelabel and is always honoured.
 */
function normalizeWhiteLabel(value: unknown, whitelabelActive: boolean): WhiteLabelConfig {
	const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	const disclaimer = typeof v.disclaimer === 'string' ? v.disclaimer : '';

	if (!whitelabelActive) {
		return { enabled: true, brandName: DEFAULT_POWERED_BY.title, logoUrl: null, disclaimer };
	}

	return {
		enabled: typeof v.enabled === 'boolean' ? v.enabled : true,
		brandName: typeof v.brandName === 'string' && v.brandName.trim() ? v.brandName.trim() : DEFAULT_POWERED_BY.title,
		logoUrl: typeof v.logoUrl === 'string' && v.logoUrl.trim() ? v.logoUrl.trim() : null,
		disclaimer,
	};
}

function normalizeAppearance(appearance: unknown, whiteLabel: WhiteLabelConfig): WidgetAppearance | null {
	// AI persona name lives in appearance.agentDisplayName (the widget embed config).
	const widget = appearance;
	if (!widget || typeof widget !== 'object' || Array.isArray(widget)) return null;

	const w = widget as Record<string, unknown>;
	const str = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
	const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
	const strOrNull = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
	const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
		allowed.includes(value as T) ? (value as T) : fallback;

	return {
		agentDisplayName: str(w.agentDisplayName, ''),
		headerName: str(w.widgetHeaderName, ''),
		tagline: str(w.widgetTagline, ''),
		replyTime: str(w.replyTime, 'in_a_few_minutes'),
		theme: oneOf(w.theme, ['light', 'dark', 'auto'] as const, 'auto'),
		primaryColor: str(w.primaryColor, '') || str(w.widgetColor, ''),
		iconBgColor: str(w.iconBgColor, ''),
		headerTextColor: str(w.headerTextColor, ''),
		launcherIconColor: str(w.launcherIconColor, ''),
		fontFamily: str(w.fontFamily, 'Inter'),
		chatBackgroundColor: str(w.chatBackgroundColor, ''),
		// Widgets saved before the bubble and banner colours were merged carry
		// the four keys `cardColor` / `cardTextColor` replaced — read them as a
		// fallback so an old appearance blob still renders as it was saved.
		// Mirrors readWidgetConfig in the dashboard (lib/ai-agent/queries.ts).
		cardColor: str(w.cardColor, '') || str(w.botBubbleColor, '') || str(w.welcomeBannerColor, ''),
		cardTextColor:
			str(w.cardTextColor, '') ||
			str(w.welcomeBannerTextColor, '') ||
			(str(w.botBubbleColor, '') ? str(w.bodyTextColor, '') : ''),
		launcherShape: oneOf(w.launcherShape, ['round', 'square', 'wide'] as const, 'round'),
		launcherIcon: str(w.launcherIcon, 'ti-robot'),
		launcherIconUrl: strOrNull(w.launcherIconUrl),
		bubblePosition: oneOf(w.bubblePosition, ['left', 'right', 'center'] as const, 'right'),
		chatScreenEnabled: bool(w.chatScreenEnabled, true),
		greetingMessage: str(w.greetingMessage, ''),
		starterQuestions: Array.isArray(w.starterQuestions)
			? w.starterQuestions
					.filter((q): q is string => typeof q === 'string')
					.map((q) => q.trim())
					.filter(Boolean)
					.slice(0, 6)
					.map((q) => q.slice(0, 80))
			: [],
		welcomeBannerEnabled: bool(w.welcomeBannerEnabled, true),
		welcomeTitle: str(w.welcomeTitle, ''),
		welcomeSubtitle: str(w.welcomeSubtitle, ''),
		welcomeDelaySeconds: typeof w.welcomeDelaySeconds === 'number' ? w.welcomeDelaySeconds : 5,
		notificationSound: bool(w.notificationSound, true),
		logoUrl: strOrNull(w.logoUrl),
		avatarUrl: strOrNull(w.avatarUrl),
		avatarIcon: str(w.avatarIcon, ''),
		displayFilePicker: bool(w.displayFilePicker, true),
		displayEmojiPicker: bool(w.displayEmojiPicker, true),
		allowEndConversation: bool(w.allowEndConversation, true),
		messageFeedbackEnabled: bool(w.messageFeedbackEnabled, false),
		poweredByEnabled: whiteLabel.enabled,
		poweredByName: whiteLabel.brandName,
		poweredByLogoUrl: whiteLabel.logoUrl,
		disclaimer: whiteLabel.disclaimer,
	};
}

function normalizeSuggestedPrompts(value: unknown): string[] {
	const fallback = [...DEFAULT_WELCOME_SUGGESTED_PROMPTS];

	if (!Array.isArray(value)) return fallback;

	const prompts = value
		.filter((item): item is string => typeof item === 'string')
		.map((item) => item.trim())
		.filter(Boolean)
		.slice(0, 6)
		.map((item) => item.slice(0, 50));

	return prompts.length > 0 ? prompts : fallback;
}

function baseConfig(overrides: Partial<WidgetConfig> = {}): WidgetConfig {
	return {
		visitor_id: '',
		team_id: '',
		chatbot_script_id: '',
		allowed_file_types: [...DEFAULT_ALLOWED_FILE_TYPES],
		max_file_size: DEFAULT_MAX_FILE_SIZE,
		attachments_enabled: true,
		is_widget_enabled: false,
		allowed_domains: [],
		powered_by: DEFAULT_POWERED_BY,
		welcome_title: DEFAULT_WELCOME_TITLE,
		welcome_subtitle: DEFAULT_WELCOME_SUBTITLE,
		welcome_cta_label: DEFAULT_WELCOME_CTA_LABEL,
		welcome_suggested_prompts: [...DEFAULT_WELCOME_SUGGESTED_PROMPTS],
		voice_enabled: false,
		text_enabled: true,
		popup_delay_seconds: DEFAULT_POPUP_DELAY_SECONDS,
		appearance: null,
		...overrides,
	};
}

function configFromScript(
	script: NonNullable<Awaited<ReturnType<typeof getChatbotScriptByToken>>>,
	visitorId: string,
	whiteLabel: WhiteLabelConfig,
	r2PublicUrl: string | null,
	voiceActive: boolean,
): WidgetConfig {
	// The wizard's appearance config (chatbot_scripts.appearance) is the source
	// of truth when present; the legacy chatbot_scripts columns act as fallback
	// so older embeds keep working unchanged. The AI persona name comes from
	// appearance.agentDisplayName; the powered-by footer from
	// chatbot_scripts.white_label (entitlement-checked by the caller).
	const appearance = normalizeAppearance(script.appearance, whiteLabel);
	// The avatar is stored host-independent (relative object path with a ?v=
	// cache-buster); resolve it to a browser-usable URL. Legacy absolute values
	// pass through unchanged.
	const avatarUrl = resolveStoredImageUrl(appearance?.avatarUrl, r2PublicUrl);
	// Same treatment for the custom launcher icon (its own object key).
	const launcherIconUrl = resolveStoredImageUrl(appearance?.launcherIconUrl, r2PublicUrl);

	return {
		visitor_id: visitorId,
		team_id: script.team_id,
		chatbot_script_id: script.id,
		allowed_file_types: [...DEFAULT_ALLOWED_FILE_TYPES],
		max_file_size: DEFAULT_MAX_FILE_SIZE,
		attachments_enabled: appearance ? appearance.displayFilePicker : true,
		// A platform-admin block always wins over the tenant's is_active switch.
		is_widget_enabled: script.is_active && !script.admin_blocked,
		allowed_domains: script.allowed_domains ?? [],
		powered_by: { title: whiteLabel.brandName, url: DEFAULT_POWERED_BY.url },
		widget_token: script.widget_token,
		widget_color: appearance?.primaryColor || '#0242d8',
		widget_position:
			appearance?.bubblePosition === 'left' ? 'bottom_left' : appearance?.bubblePosition === 'center' ? 'bottom_center' : 'bottom_right',
		bot_name: appearance?.agentDisplayName || appearance?.headerName || 'Assistant',
		bot_avatar_url: avatarUrl,
		greeting_message: appearance?.greetingMessage || null,
		welcome_title: nonEmptyString(appearance?.welcomeTitle, DEFAULT_WELCOME_TITLE),
		welcome_subtitle: nonEmptyString(appearance?.welcomeSubtitle, DEFAULT_WELCOME_SUBTITLE),
		welcome_cta_label: DEFAULT_WELCOME_CTA_LABEL,
		welcome_suggested_prompts: appearance?.starterQuestions.length
			? normalizeSuggestedPrompts(appearance.starterQuestions)
			: [...DEFAULT_WELCOME_SUGGESTED_PROMPTS],
		voice_enabled: isVoiceEnabledForScript(script, voiceActive),
		text_enabled: isTextEnabledForScript(script, voiceActive),
		popup_delay_seconds: readPopupDelaySeconds(script.teams?.agent_runtime_config),
		// Resolve the avatar in the passed-through appearance too, so a widget
		// reading config.appearance.avatarUrl gets a browser-usable URL.
		appearance: appearance ? { ...appearance, avatarUrl, launcherIconUrl } : appearance,
	};
}

/**
 * Read the chatbot script + whitelabel entitlement for a token, straight from
 * the database. This is the expensive part of serving a widget config — two to
 * three PostgREST round trips — and the only part worth caching, since it is
 * identical for every visitor on the token.
 */
async function loadWidgetConfigSource(env: Env, token: string): Promise<WidgetConfigSource> {
	const supabase = createSupabaseClient(env);
	const script = await getChatbotScriptByToken(supabase, token);

	if (!script) {
		return { script: null, whitelabelActive: false, voiceActive: false };
	}

	// Org-level entitlements, checked at serve time so a downgraded org loses
	// the feature at the next config read. Whitelabel: active add-on
	// subscription OR the whitelabel_enabled plan permission (Scale/Enterprise).
	// Voice: the ai_voice_enabled plan permission.
	const org = script.teams?.organizations ?? null;
	const [whitelabelActive, voiceActive] = await Promise.all([
		Boolean(org?.stripe_whitelabel_subscription_id)
			? Promise.resolve(true)
			: isWhitelabelIncludedInPlan(supabase, org?.org_plan_id),
		isVoiceIncludedInPlan(supabase, org?.org_plan_id),
	]);

	return { script, whitelabelActive, voiceActive };
}

export async function getDefaultWidgetConfig(env: Env, token: string | null | undefined, visitorId: string): Promise<WidgetConfig> {
	if (typeof token !== 'string' || token.trim() === '') {
		return baseConfig();
	}

	const widgetToken = token.trim();

	// KV first — this runs on every /widget/* request, so the cache is what
	// keeps a busy widget from issuing a database read per poll. Misses (and
	// any KV failure) fall through to the database and repopulate.
	let source = await readWidgetConfigSource(env, widgetToken);
	if (!source) {
		source = await loadWidgetConfigSource(env, widgetToken);
		await writeWidgetConfigSource(env, widgetToken, source);
	}

	const { script, whitelabelActive, voiceActive } = source;
	if (!script) {
		return baseConfig();
	}

	const whiteLabel = normalizeWhiteLabel(script.white_label, whitelabelActive);

	return configFromScript(script, visitorId, whiteLabel, env.R2_PUBLIC_URL ?? null, voiceActive === true);
}
