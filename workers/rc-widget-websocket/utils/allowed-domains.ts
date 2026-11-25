/**
 * Allowed-domains enforcement for the web widget.
 *
 * `chatbot_scripts.allowed_domains` is the tenant-managed list of sites that may
 * load their widget, edited in the dashboard's AI Agent → Deployment step. The
 * dashboard normalizes every entry before storing it (bare lowercase hostname,
 * optionally prefixed with `*.` for "and every subdomain") — see
 * `lib/ai-agent/allowed-domains.ts` in the dashboard repo root; the parsing rules
 * there and the matcher here MUST stay in sync.
 *
 * An empty (or NULL) list means no restriction, which is what every widget
 * created before this feature has — enforcement is opt-in per widget.
 */

/** Hostname of a request origin/referer, lowercased; null when unparseable. */
function hostnameOf(value: string | null | undefined): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed === 'null') return null;
	try {
		return new URL(trimmed).hostname.toLowerCase().replace(/\.+$/, '');
	} catch {
		return null;
	}
}

/**
 * The hostname a widget request came from: the `Origin` header (sent by browsers
 * on every cross-origin fetch and WebSocket handshake), falling back to
 * `Referer` for the rare navigational GET that omits Origin.
 */
export function requestHostname(headers: { origin: string | null; referer: string | null }): string | null {
	return hostnameOf(headers.origin) ?? hostnameOf(headers.referer);
}

/** Does `hostname` satisfy a single stored entry? Ports are never compared. */
function matchesEntry(hostname: string, entry: string): boolean {
	const normalized = entry.trim().toLowerCase().replace(/\.+$/, '');
	if (!normalized) return false;

	if (normalized.startsWith('*.')) {
		// `*.example.com` covers every subdomain AND the apex, which is what
		// owners mean by it (and what the dashboard's help text promises).
		const base = normalized.slice(2);
		return base.length > 0 && (hostname === base || hostname.endsWith(`.${base}`));
	}

	return hostname === normalized;
}

/**
 * Is this request allowed to use the widget?
 *
 * - No configured domains → allowed (unrestricted widget).
 * - Configured domains but no usable Origin/Referer → blocked: a browser always
 *   sends one, so a restricted widget should not answer anonymous callers.
 */
export function isRequestOriginAllowed(hostname: string | null, allowedDomains: readonly string[] | null | undefined): boolean {
	const entries = (allowedDomains ?? []).filter((entry) => typeof entry === 'string' && entry.trim() !== '');
	if (entries.length === 0) return true;
	if (!hostname) return false;
	return entries.some((entry) => matchesEntry(hostname, entry));
}

/**
 * ReplyCleverly's own app hosts (production and staging). They are ALWAYS
 * allowed, whatever the tenant lists and whichever environment this worker is
 * deployed to, so the dashboard's "Test Widget" page keeps working on both.
 */
export const PLATFORM_HOSTNAMES: readonly string[] = ['app.replycleverly.xyz', 'app.replycleverly.com'];

/**
 * Is this request coming from the dashboard? Its "Test Widget" page
 * (/dashboard/chat-widget/…) loads the REAL embed, and a tenant listing only
 * their production site must not lock themselves out of testing. That covers
 * the platform hosts above plus this environment's APP_BASE_URL (which is
 * localhost in dev).
 */
export function isDashboardHostname(hostname: string | null, appBaseUrl: string | null | undefined): boolean {
	if (!hostname) return false;
	if (PLATFORM_HOSTNAMES.includes(hostname)) return true;
	const dashboardHost = hostnameOf(appBaseUrl);
	return dashboardHost !== null && hostname === dashboardHost;
}
