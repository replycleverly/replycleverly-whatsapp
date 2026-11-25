(function () {
    "use strict";

    // ── Config ──────────────────────────────────────────────────────────────
    // These three hosts are injected at build time by scripts/build-widget.mjs
    // (esbuild `define`). The literal fallbacks after `||` are the production
    // defaults and are what a raw, unbuilt copy of this file would use — so the
    // source stays runnable, and dev/prod differ only by build-time env vars
    // (RC_WIDGET_API_BASE / RC_WIDGET_WS_BASE / RC_WIDGET_FRAME_ORIGIN).
    const API_BASE = RC_WIDGET_API_BASE || "https://rc-widget-websocket-production.replycleverly.workers.dev";
    const WEBSOCKET_BASE =
        RC_WIDGET_WS_BASE || "wss://rc-widget-websocket-production.replycleverly.workers.dev";
    const FRAME_ORIGIN =
        RC_WIDGET_FRAME_ORIGIN || "https://cdn.replycleverly.xyz";

    // ── Token / input hardening (XSS & injection guards) ─────────────────────
    const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
    const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

    function validateToken(value) {
        if (typeof value !== "string") return null;
        const trimmed = value.trim();
        return TOKEN_PATTERN.test(trimmed) ? trimmed : null;
    }

    function sanitizeHexColor(value, fallback) {
        if (typeof value !== "string") return fallback;
        const trimmed = value.trim();
        return HEX_COLOR_PATTERN.test(trimmed) ? trimmed : fallback;
    }

    // Launcher colors additionally accept the `transparent` keyword so a custom
    // launcher icon image can show with no fill behind it.
    function sanitizeLauncherColor(value, fallback) {
        if (typeof value !== "string") return fallback;
        const trimmed = value.trim();
        if (trimmed.toLowerCase() === "transparent") return "transparent";
        return HEX_COLOR_PATTERN.test(trimmed) ? trimmed : fallback;
    }

    function getWidgetColor(cfg) {
        return sanitizeHexColor(cfg?.widget_color, "#0050cb");
    }

    // Launcher fill used when `iconBgColor` is blank. Mirrors
    // DEFAULT_LAUNCHER_BG_COLOR in lib/ai-agent/constants.ts (the wizard default
    // and its preview) — keep the two in sync.
    const DEFAULT_LAUNCHER_BG = "#0242d8";

    // ── Appearance (AI-agent wizard config, cfg.appearance) ─────────────────
    const DEFAULT_APPEARANCE = {
        agentDisplayName: "",
        headerName: "",
        tagline: "",
        replyTime: "in_a_few_minutes",
        theme: "auto",
        primaryColor: "",
        iconBgColor: "",
        headerTextColor: "",
        launcherIconColor: "",
        fontFamily: "Inter",
        chatBackgroundColor: "",
        cardColor: "",
        cardTextColor: "",
        launcherShape: "round",
        launcherIcon: "ti-robot",
        launcherIconUrl: null,
        bubblePosition: "right",
        chatScreenEnabled: true,
        greetingMessage: "",
        starterQuestions: [],
        welcomeBannerEnabled: false,
        welcomeTitle: "",
        welcomeSubtitle: "",
        welcomeDelaySeconds: 5,
        notificationSound: true,
        logoUrl: null,
        avatarUrl: null,
        avatarIcon: "",
        displayFilePicker: true,
        displayEmojiPicker: true,
        allowEndConversation: true,
        messageFeedbackEnabled: false,
        poweredByEnabled: true,
        poweredByName: "ReplyCleverly",
        poweredByLogoUrl: null,
        disclaimer: "",
    };

    function oneOf(value, allowed, fallback) {
        return allowed.includes(value) ? value : fallback;
    }

    function getAppearanceConfig(cfg) {
        const a = cfg?.appearance;
        const primary = getWidgetColor(cfg);

        if (!a || typeof a !== "object") {
            // Legacy config without wizard appearance — derive what we can.
            return {
                ...DEFAULT_APPEARANCE,
                primaryColor: primary,
                bubblePosition:
                    cfg?.widget_position === "bottom_left" ? "left" : "right",
                headerName: typeof cfg?.bot_name === "string" ? cfg.bot_name : "",
                greetingMessage:
                    typeof cfg?.greeting_message === "string"
                        ? cfg.greeting_message
                        : "",
                poweredByName: cfg?.powered_by?.title || "ReplyCleverly",
            };
        }

        const str = (v, fallback) => (typeof v === "string" ? v : fallback);
        const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);
        const strOrNull = (v) =>
            typeof v === "string" && v.trim() ? v.trim() : null;

        return {
            agentDisplayName: str(a.agentDisplayName, ""),
            headerName: str(a.headerName, ""),
            tagline: str(a.tagline, ""),
            replyTime: str(a.replyTime, "in_a_few_minutes"),
            theme: oneOf(a.theme, ["light", "dark", "auto"], "auto"),
            primaryColor: sanitizeHexColor(a.primaryColor, primary),
            iconBgColor: sanitizeLauncherColor(a.iconBgColor, ""),
            // Widget header foreground; "" leaves the frame's default white.
            headerTextColor: sanitizeHexColor(a.headerTextColor, ""),
            launcherIconColor: sanitizeLauncherColor(a.launcherIconColor, ""),
            fontFamily: str(a.fontFamily, "Inter"),
            // Chat pane background, and one card colour for both the AI reply
            // bubbles and the welcome banner. Widgets saved before the colours
            // were merged still carry the four keys these replaced, so fall
            // back to them here rather than rendering an unstyled widget.
            chatBackgroundColor: sanitizeHexColor(a.chatBackgroundColor, ""),
            cardColor:
                sanitizeHexColor(a.cardColor, "") ||
                sanitizeHexColor(a.botBubbleColor, "") ||
                sanitizeHexColor(a.welcomeBannerColor, ""),
            cardTextColor:
                sanitizeHexColor(a.cardTextColor, "") ||
                sanitizeHexColor(a.welcomeBannerTextColor, "") ||
                (sanitizeHexColor(a.botBubbleColor, "")
                    ? sanitizeHexColor(a.bodyTextColor, "")
                    : ""),
            launcherShape: oneOf(
                a.launcherShape,
                ["round", "square", "wide"],
                "round",
            ),
            launcherIcon: str(a.launcherIcon, "ti-robot"),
            // Custom launcher icon image (own R2 object key, carries a ?v=
            // cache-buster). sanitizeUrl keeps it to http(s) — it lands in an
            // attribute, so anything else is dropped.
            launcherIconUrl: sanitizeUrl(a.launcherIconUrl) || null,
            bubblePosition: oneOf(
                a.bubblePosition,
                ["left", "right", "center"],
                "right",
            ),
            chatScreenEnabled: bool(a.chatScreenEnabled, true),
            greetingMessage: str(a.greetingMessage, ""),
            starterQuestions: Array.isArray(a.starterQuestions)
                ? a.starterQuestions
                    .filter((q) => typeof q === "string")
                    .map((q) => q.trim())
                    .filter(Boolean)
                    .slice(0, 6)
                : [],
            welcomeBannerEnabled: bool(a.welcomeBannerEnabled, true),
            welcomeTitle: str(a.welcomeTitle, ""),
            welcomeSubtitle: str(a.welcomeSubtitle, ""),
            welcomeDelaySeconds:
                typeof a.welcomeDelaySeconds === "number"
                    ? a.welcomeDelaySeconds
                    : 5,
            notificationSound: bool(a.notificationSound, true),
            logoUrl: strOrNull(a.logoUrl),
            avatarUrl: strOrNull(a.avatarUrl),
            // Preset icon used as the chat avatar when no avatarUrl is set.
            // Same preset keys as launcherIcon; "" falls back to initials.
            avatarIcon: str(a.avatarIcon, ""),
            displayFilePicker: bool(a.displayFilePicker, true),
            displayEmojiPicker: bool(a.displayEmojiPicker, true),
            allowEndConversation: bool(a.allowEndConversation, true),
            messageFeedbackEnabled: bool(a.messageFeedbackEnabled, false),
            poweredByEnabled: bool(a.poweredByEnabled, true),
            poweredByName: str(a.poweredByName, "ReplyCleverly"),
            poweredByLogoUrl: strOrNull(a.poweredByLogoUrl),
            disclaimer: str(a.disclaimer, ""),
        };
    }

    function postAppearanceConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "APPEARANCE_CONFIG",
                payload: getAppearanceConfig(cfg),
            },
            FRAME_ORIGIN,
        );
    }

    function postWidgetColorConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "WIDGET_COLOR_CONFIG",
                payload: { color: getWidgetColor(cfg) },
            },
            FRAME_ORIGIN,
        );
    }

    function postAvailabilityUpdate(iframe) {
        iframe?.contentWindow?.postMessage(
            {
                type: "AVAILABILITY_UPDATE",
                payload: availability,
            },
            FRAME_ORIGIN,
        );
    }

    let widgetToken = validateToken(window.ReplyCleverly?.token);
    let bootStarted = false;

    function startBoot() {
        if (bootStarted || !widgetToken) return;
        bootStarted = true;
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", boot);
        } else {
            boot();
        }
    }

    function runWidget(config) {
        const valid = validateToken(config?.token ?? window.ReplyCleverly?.token);
        if (!valid) {
            console.warn("[ReplyCleverly] Invalid or missing token.");
            return;
        }
        widgetToken = valid;
        startBoot();
    }

    window.ReplyCleverly = window.ReplyCleverly || {};
    window.ReplyCleverly.run = runWidget;
    window.ReplyCleverly.setUser = setUserFromPage;
    // NOTE: the auto-boot for a pre-set token lives AFTER the internal-state
    // declarations below. When the script is loaded async and the token is
    // already on `window.ReplyCleverly` (the production embed snippet does
    // exactly this), startBoot() calls boot() synchronously — and boot() writes
    // to `sessionToken`/`config` etc. Triggering it here, above those `let`
    // bindings, throws a temporal-dead-zone ReferenceError and the widget never
    // mounts. Keep the call below the state block.

    // ── Internal state ───────────────────────────────────────────────────────
    let config = null; // widget config from API
    let conversationId = null; // created on first message / form submit
    let sessionToken = null;
    // Custody decides the header presence, and there are only two cases:
    //   • AI custody (no assigned agent) → always Online. The bot answers in
    //     real time, so there is nothing to look up and no request to make.
    //   • Human custody (assigned agent) → that agent's live presence, seeded
    //     once on assignment and kept current by `agent_presence` websocket
    //     frames.
    // Start in the AI state: every conversation begins there.
    const AI_AVAILABILITY = { online: true, status: "online", label: "Online" };
    let availability = { ...AI_AVAILABILITY };
    try {
        sessionToken = getSessionToken();
    } catch {
        sessionToken = null;
    }
    let socket = null; // WebSocket connection
    let isOpen = false;
    let initialScreen = "welcome";
    let pendingConversationHistory = [];
    let lastMessageCreatedAt = null;
    let loadingOlderMessages = false;
    const PING_INTERVAL_MS = 25000;
    let pingIntervalId = null;
    const inflightMessageFetches = new Map();
    let teamId = null;
    let visitorId = null;
    let assignedAgentId = null;
    let assignedAgentName = null;
    // Verified identity (ReplyCleverly.setUser): pending until session +
    // conversation exist, then POSTed to /widget/set-user.
    let pendingUser = readInitialUser();
    let sentUserKey = null;
    let setUserInFlight = false;

    // Auto-boot when the token was set on window.ReplyCleverly before this
    // script ran. Must stay below the state block above: startBoot() can run
    // boot() synchronously, and boot() touches these bindings.
    if (widgetToken) startBoot();

    function getConversationIdKey() {
        return `rc_${widgetToken}_conversation_id`;
    }

    function persistConversationId(id) {
        conversationId = id || null;
        const key = getConversationIdKey();
        try {
            if (id) {
                localStorage.setItem(key, id);
            } else {
                localStorage.removeItem(key);
            }
        } catch {
            /* storage unavailable */
        }
        if (conversationId) {
            trySendSetUser();
        }
    }

    function normalizeAttachmentRecord(att) {
        if (!att || typeof att !== "object") return null;
        return {
            id: att.id,
            filename: att.file_name || att.filename,
            content_type: att.mime_type || att.content_type,
            size: att.file_size || att.size,
            url: att.url || att.absolute_url || att.file_path,
            file_path: att.file_path,
        };
    }

    function normalizeConfigMessage(item) {
        if (!item || typeof item !== "object") return null;

        const messageId = item.message_id || item.id;
        let attachment = null;

        if (
            Array.isArray(item.message_attachments) &&
            item.message_attachments.length > 0
        ) {
            attachment = normalizeAttachmentRecord(item.message_attachments[0]);
        } else if (item.attachment && typeof item.attachment === "object") {
            attachment = normalizeAttachmentRecord(item.attachment);
        } else if (item.attachment_id || item.file_name || item.file_path) {
            attachment = normalizeAttachmentRecord(item);
        }

        const senderType =
            item.sender_type ||
            (item.sender === "user" || item.sender === "bot" ? item.sender : null);

        return {
            message_id: messageId,
            sender_type: senderType,
            content: item.content || "",
            timestamp: item.created_at,
            attachment,
            sender: item.sender || null,
            booking: normalizeBookingPayload(item),
        };
    }

    // Booking messages (messages.booking_kind) carry the offered slots on
    // metadata.booking.options; the frame renders those as tap-to-pick chips.
    // Everything is re-validated here because the shape comes over the wire:
    // a chip only ever exists for an option with a printable label.
    function normalizeBookingPayload(item) {
        const kind = typeof item.booking_kind === "string" ? item.booking_kind : null;
        if (!kind) return null;
        const raw = item.metadata?.booking?.options;
        const options = Array.isArray(raw)
            ? raw
                .filter((o) => o && typeof o.label === "string" && o.label.trim())
                .slice(0, 12)
                .map((o) => ({
                    index: Number.isInteger(o.index) ? o.index : null,
                    label: o.label.trim().slice(0, 80),
                }))
            : [];
        return { kind, options };
    }

    function sortMessagesChronologically(messages) {
        return messages.sort(
            (a, b) =>
                new Date(a.timestamp || 0).getTime() -
                new Date(b.timestamp || 0).getTime(),
        );
    }

    function normalizeMessagesList(items) {
        return sortMessagesChronologically(
            (Array.isArray(items) ? items : [])
                .map(normalizeConfigMessage)
                .filter(Boolean),
        );
    }

    function applyConfigFromResponse(cfg) {
        lastMessageCreatedAt =
            cfg?.last_message_created_at === null ||
                cfg?.last_message_created_at === undefined
                ? null
                : String(cfg.last_message_created_at);

        applyAgentContextFromConfig(cfg);

        const messages = normalizeMessagesList(cfg?.messages);
        if (messages.length === 0) return;

        const convId = cfg?.messages?.[0]?.conversation_id;
        if (convId) {
            persistConversationId(convId);
        }

        pendingConversationHistory = messages;
    }

    function applyAgentContextFromConfig(cfg) {
        if (!cfg || typeof cfg !== "object") return;

        const nextTeamId = cfg.team_id ?? cfg.teamId;
        if (nextTeamId !== null && nextTeamId !== undefined && nextTeamId !== "") {
            teamId = String(nextTeamId);
        }

        const nextVisitorId = cfg.visitor_id ?? cfg.visitorId;
        if (
            nextVisitorId !== null &&
            nextVisitorId !== undefined &&
            nextVisitorId !== ""
        ) {
            visitorId = String(nextVisitorId);
        }

        const nextAgentId =
            cfg.assigned_agent_id ??
            cfg.assignedAgentId ??
            cfg.conversation?.assigned_agent_id ??
            cfg.conversation?.assignedAgentId ??
            null;

        if (
            nextAgentId !== null &&
            nextAgentId !== undefined &&
            nextAgentId !== ""
        ) {
            assignedAgentId = String(nextAgentId);
        }

        const nextAgentName = cfg.assigned_agent_name ?? cfg.assignedAgentName;
        if (typeof nextAgentName === "string" && nextAgentName.trim()) {
            assignedAgentName = nextAgentName.trim();
        }
    }

    async function refreshAgentContext(iframe) {
        try {
            const data = await fetchConfig();
            config = data;
            await syncAvailability(iframe);
        } catch (err) {
            console.warn("[ReplyCleverly] Failed to refresh agent context:", err);
        }
    }

    function postConversationHistory(iframe) {
        if (!pendingConversationHistory.length) return;

        iframe.contentWindow?.postMessage(
            {
                type: "LOAD_CONVERSATION_HISTORY",
                payload: {
                    conversationId,
                    messages: pendingConversationHistory,
                    hasMore: lastMessageCreatedAt !== null,
                    scrollSmooth: Boolean(conversationId),
                },
            },
            FRAME_ORIGIN,
        );
        pendingConversationHistory = [];
    }

    function scrollChatToBottom(iframe, smooth = true) {
        if (!conversationId) return;
        iframe.contentWindow?.postMessage(
            {
                type: "SCROLL_TO_BOTTOM",
                payload: { smooth },
            },
            FRAME_ORIGIN,
        );
    }

    async function fetchOlderMessages() {
        if (lastMessageCreatedAt === null || loadingOlderMessages) {
            return null;
        }

        loadingOlderMessages = true;
        try {
            const params = new URLSearchParams();
            params.set("widget_token", widgetToken);
            params.set("start_after", lastMessageCreatedAt);

            const res = await fetch(
                `${API_BASE}/widget/messages?${params.toString()}`,
                { headers: getAuthHeaders() },
            );
            if (!res.ok) return null;

            const data = await res.json();
            lastMessageCreatedAt =
                data?.last_message_created_at === null ||
                    data?.last_message_created_at === undefined
                    ? null
                    : String(data.last_message_created_at);

            const rawMessages = Array.isArray(data?.messages) ? data.messages : [];
            if (rawMessages[0]?.conversation_id && !conversationId) {
                persistConversationId(rawMessages[0].conversation_id);
            }

            const messages = normalizeMessagesList(rawMessages);

            return {
                messages,
                hasMore: lastMessageCreatedAt !== null,
            };
        } catch (err) {
            console.warn("[ReplyCleverly] Failed to load older messages:", err);
            return null;
        } finally {
            loadingOlderMessages = false;
        }
    }

    async function handleLoadMoreMessages(iframe) {
        const result = await fetchOlderMessages();
        if (!result) {
            iframe.contentWindow?.postMessage(
                {
                    type: "MESSAGES_LOAD_ERROR",
                    payload: { hasMore: lastMessageCreatedAt !== null },
                },
                FRAME_ORIGIN,
            );
            return;
        }

        iframe.contentWindow?.postMessage(
            {
                type: "PREPEND_MESSAGES",
                payload: {
                    messages: result.messages,
                    hasMore: result.hasMore,
                },
            },
            FRAME_ORIGIN,
        );
    }

    async function fetchConfig() {
        const params = new URLSearchParams();
        params.set("widget_token", widgetToken);
        const res = await fetch(`${API_BASE}/widget/config?${params.toString()}`, {
            headers: getAuthHeaders(),
        });
        if (!res.ok) throw new Error("[ReplyCleverly] Invalid token.");
        const data = await res.json();
        applyConfigFromResponse(data);
        return data;
    }

    function isHumanCustody() {
        return Boolean(assignedAgentId);
    }

    function applyAiAvailability(iframe) {
        availability = { ...AI_AVAILABILITY };
        postAvailabilityUpdate(iframe);
    }

    /**
     * Resolve the header presence for the current custody state.
     *
     * Under AI custody this is a pure local decision — the bot is always there,
     * so no request is made. Only a human-owned conversation reaches the
     * presence endpoint, and only on the events that can change the answer
     * (assignment, escalation, widget open, socket reconnect) — never on a
     * timer. Between those, `agent_presence` websocket frames keep it live.
     */
    async function syncAvailability(iframe) {
        if (!isHumanCustody()) {
            applyAiAvailability(iframe);
            return;
        }
        try {
            await fetchAssignedAgentAvailability(iframe);
        } catch (err) {
            console.warn("[ReplyCleverly] availability check failed", err);
        }
    }

    async function fetchAssignedAgentAvailability(iframe) {
        if (!teamId || !assignedAgentId) {
            console.log(
                `🔍 [ReplyCleverly] No team ID (${teamId}) or assigned agent ID (${assignedAgentId}) found. Skipping availability check.`,
            );
            return false;
        }

        const params = new URLSearchParams();
        params.set("candidate_agent_ids", assignedAgentId);

        const url = `${API_BASE}/presence/${teamId}/availability?${params.toString()}`;
        console.log(
            `🔍 [ReplyCleverly] Fetching availability for team ${teamId} and agent ${assignedAgentId}: ${url}`,
        );
        const res = await fetch(url, {
            headers: getAuthHeaders(null),
            method: "GET",
        });

        if (!res.ok) return false;

        const data = await res.json();
        availability = {
            online: data.online === true,
            status: data.online === true ? "online" : "offline",
            label: data.online === true ? "Online" : "We'll reply soon",
            assignable_agent_count: data.assignable_agent_count,
        };
        postAvailabilityUpdate(iframe);
        return true;
    }

    const DEFAULT_MAX_FILE_SIZE = 1 * 1024 * 1024; // 1 MB
    const DEFAULT_ALLOWED_FILE_TYPES = [
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "text/plain",
        "text/csv",
    ];
    const DEFAULT_WELCOME_TITLE = "Hello! 👋";
    const DEFAULT_WELCOME_SUBTITLE =
        "Our team is here to answer your questions. Start a conversation and we'll get back to you right away.";
    const DEFAULT_WELCOME_CTA_LABEL = "Start Chat";
    const DEFAULT_WELCOME_SUGGESTED_PROMPTS = [];

    function getAttachmentConfig(cfg) {
        const enabled =
            cfg.attachments_enabled ??
            cfg.file_attachments_enabled ??
            cfg.enable_attachments ??
            true;
        const maxFileSize =
            cfg.max_file_size ??
            cfg.max_file_size_bytes ??
            cfg.attachment_max_size ??
            DEFAULT_MAX_FILE_SIZE;
        const allowedFileTypes =
            cfg.allowed_file_types ??
            cfg.attachment_mime_types ??
            cfg.allowed_attachment_types ??
            DEFAULT_ALLOWED_FILE_TYPES;

        return {
            enabled: Boolean(enabled),
            maxFileSize: Number(maxFileSize) || DEFAULT_MAX_FILE_SIZE,
            allowedFileTypes: Array.isArray(allowedFileTypes)
                ? allowedFileTypes
                : DEFAULT_ALLOWED_FILE_TYPES,
        };
    }

    function postAttachmentConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "ATTACHMENT_CONFIG",
                payload: getAttachmentConfig(cfg),
            },
            FRAME_ORIGIN,
        );
    }

    function normalizeSuggestedPrompts(value) {
        if (!Array.isArray(value)) return DEFAULT_WELCOME_SUGGESTED_PROMPTS;

        const prompts = value
            .filter((item) => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 6)
            .map((item) => item.slice(0, 50));

        return prompts.length ? prompts : DEFAULT_WELCOME_SUGGESTED_PROMPTS;
    }

    function getWelcomeConfig(cfg) {
        return {
            title:
                typeof cfg?.welcome_title === "string" && cfg.welcome_title.trim()
                    ? cfg.welcome_title.trim()
                    : DEFAULT_WELCOME_TITLE,
            subtitle:
                typeof cfg?.welcome_subtitle === "string" && cfg.welcome_subtitle.trim()
                    ? cfg.welcome_subtitle.trim()
                    : DEFAULT_WELCOME_SUBTITLE,
            ctaLabel:
                typeof cfg?.welcome_cta_label === "string" &&
                    cfg.welcome_cta_label.trim()
                    ? cfg.welcome_cta_label.trim()
                    : DEFAULT_WELCOME_CTA_LABEL,
            suggestedPrompts: normalizeSuggestedPrompts(
                cfg?.welcome_suggested_prompts,
            ),
        };
    }

    function postWelcomeConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "WELCOME_CONFIG",
                payload: getWelcomeConfig(cfg),
            },
            FRAME_ORIGIN,
        );
    }

    function escapeAttribute(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
    }

    function sanitizeUrl(url) {
        if (typeof url !== "string" || !url.trim()) return "";
        try {
            const parsed = new URL(url.trim());
            if (parsed.protocol === "https:" || parsed.protocol === "http:") {
                return parsed.href;
            }
        } catch {
            /* invalid URL */
        }
        return "";
    }

    function getPoweredByConfig(cfg) {
        const pb = cfg?.powered_by;
        return {
            title:
                typeof pb?.title === "string" && pb.title.trim()
                    ? pb.title.trim()
                    : "SupportBot",
            url: sanitizeUrl(pb?.url),
        };
    }

    function postPoweredByConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "POWERED_BY_CONFIG",
                payload: getPoweredByConfig(cfg),
            },
            FRAME_ORIGIN,
        );
    }

    function getBotAvatarUrl(cfg) {
        return sanitizeUrl(cfg?.bot_avatar_url);
    }

    function postBotAvatarConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "BOT_AVATAR_CONFIG",
                payload: { url: getBotAvatarUrl(cfg) },
            },
            FRAME_ORIGIN,
        );
    }

    // ── Domain guard ─────────────────────────────────────────────────────────
    function isDomainAllowed(allowedDomains) {
        if (!allowedDomains || allowedDomains.length === 0) return true;
        const host = window.location.hostname;
        return allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
    }

    // Portrait phones, plus phones in landscape (wider than 480px but short and
    // touch-driven), where the desktop panel would not fit.
    const MOBILE_BREAKPOINT =
        "(max-width: 480px), (max-height: 500px) and (pointer: coarse)";

    function isMobileView() {
        return window.matchMedia(MOBILE_BREAKPOINT).matches;
    }

    function syncBubbleButton(btn, open) {
        if (!btn) return;
        if (isMobileView() && open) {
            btn.classList.add("mobile-hidden");
            btn.setAttribute("aria-hidden", "true");
            btn.tabIndex = -1;
        } else {
            btn.classList.remove("mobile-hidden");
            btn.removeAttribute("aria-hidden");
            btn.tabIndex = 0;
            btn.setAttribute(
                "aria-label",
                open ? "Close support chat" : "Open support chat",
            );
            btn.innerHTML = open ? iconClose() : iconChat();
        }
    }

    // ── Inject widget styles ─────────────────────────────────────────────────
    function injectStyles(cfg) {
        const app = getAppearanceConfig(cfg);
        const isCenter =
            app.bubblePosition === "center" ||
            cfg.widget_position === "bottom_center";
        const side =
            app.bubblePosition === "left" || cfg.widget_position === "bottom_left"
                ? "left"
                : "right";
        // Horizontal placement for the launcher button and the chat iframe. Center
        // uses margin-based centering so it never fights the hover/hidden
        // transforms below; left/right pin to the corresponding edge.
        const btnWidth = app.launcherShape === "wide" ? 92 : 56;
        const btnPos = isCenter
            ? `left: 50%; margin-left: -${btnWidth / 2}px;`
            : `${side}: 24px;`;
        // The panel width shrinks on narrow viewports, so center it with auto
        // margins rather than a fixed negative offset.
        const framePos = isCenter
            ? "left: 0; right: 0; margin: 0 auto;"
            : `${side}: 24px;`;
        // transform-origin used by the iframe open/close animation.
        const frameOrigin = isCenter ? "center" : side;
        // Launcher fill — blank falls back to the ReplyCleverly blue, never to
        // the header/brand color: the two are configured separately in the
        // wizard, so a header edit must not repaint the launcher.
        const color = app.iconBgColor || DEFAULT_LAUNCHER_BG;
        // Icon glyph color — blank keeps the historical white. A transparent
        // background drops the shadow so a custom icon image floats cleanly.
        const iconColor = app.launcherIconColor || "#ffffff";
        const btnShadow =
            color === "transparent" ? "none" : "0 4px 16px rgba(0,0,0,0.18)";
        const radius =
            app.launcherShape === "square"
                ? "16px"
                : app.launcherShape === "wide"
                    ? "28px"
                    : "50%";
        const width = app.launcherShape === "wide" ? "92px" : "56px";
        const el = document.createElement("style");
        el.id = "reply-cleverly-styles";
        el.textContent = `
      #reply-cleverly-btn {
        position: fixed;
        ${btnPos}
        bottom: 24px;
        width: ${width};
        height: 56px;
        border-radius: ${radius};
        background-color: ${color};
        color: ${iconColor};
        border: none;
        cursor: pointer;
        box-shadow: ${btnShadow};
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease;
      }
      /* Launcher not yet due (see popup_delay_seconds). Hidden rather than
         unmounted so the click handler and the iframe are already wired by the
         time it fades in. */
      #reply-cleverly-btn.rc-pending {
        opacity: 0;
        pointer-events: none;
      }
      #reply-cleverly-btn:hover {
        transform: scale(1.07);
        box-shadow: ${btnShadow === "none" ? "none" : "0 6px 24px rgba(0,0,0,0.22)"};
      }
      #reply-cleverly-btn svg {
        transition: opacity 0.15s ease, transform 0.15s ease;
      }
      #reply-cleverly-btn .rc-launcher-img {
        width: 28px;
        height: 28px;
        object-fit: contain;
        display: block;
        pointer-events: none;
      }
      #reply-cleverly-iframe {
        position: fixed;
        ${framePos}
        bottom: 92px;
        /* Never taller or wider than the visible viewport: 92px below for the
           launcher, 24px gap above so the header and close button stay on
           screen on short laptops (1366x768, 1280x720, browser zoom). The
           plain values are fallbacks for browsers without min()/dvh. */
        width: 400px;
        width: min(400px, calc(100vw - 32px));
        height: 600px;
        height: min(600px, calc(100vh - 116px));
        height: min(600px, calc(100dvh - 116px));
        min-height: 320px;
        border: none;
        border-radius: 16px;
        box-shadow: 0 8px 40px rgba(0,0,0,0.15);
        z-index: 2147483646;
        transition: opacity 0.2s ease, transform 0.2s ease;
        transform-origin: bottom ${frameOrigin};
      }
      #reply-cleverly-iframe.hidden {
        opacity: 0;
        transform: scale(0.92) translateY(12px);
        pointer-events: none;
      }
      /* Short desktop viewports: tuck the launcher and panel closer to the
         bottom edge to win back vertical space. */
      @media (max-height: 740px) and (min-width: 481px) {
        #reply-cleverly-btn {
          bottom: 16px;
        }
        #reply-cleverly-iframe {
          bottom: 84px;
          height: calc(100vh - 100px);
          height: calc(100dvh - 100px);
        }
      }
      /* Phones (portrait, or landscape on a touch screen): full-screen panel. */
      @media ${MOBILE_BREAKPOINT} {
        #reply-cleverly-btn {
          bottom: max(16px, env(safe-area-inset-bottom));
          width: 52px;
          height: 52px;
        }
        #reply-cleverly-btn.mobile-hidden {
          display: none !important;
        }
        #reply-cleverly-iframe {
          top: 0 !important;
          bottom: 0 !important;
          left: 0 !important;
          right: 0 !important;
          margin: 0 !important;
          /* 100% of the fixed containing block, not 100vw/100dvh: avoids
             scrollbar overflow and the missing-dvh gap on older iOS. */
          width: 100% !important;
          height: 100% !important;
          min-height: 0;
          border-radius: 0;
          box-shadow: none;
        }
      }
    `;
        document.head.appendChild(el);
    }

    // ── Build the iframe src with config params ───────────────────────────────
    function buildFrameUrl(cfg, screen) {
        const attach = getAttachmentConfig(cfg);
        const poweredBy = getPoweredByConfig(cfg);
        const welcome = getWelcomeConfig(cfg);
        const appearance = getAppearanceConfig(cfg);
        const p = new URLSearchParams({
            token: getWidgetToken(cfg),
            screen: screen, // "welcome" | "chat"
            color: appearance.primaryColor || getWidgetColor(cfg),
            theme: appearance.theme,
            bot_name: cfg.bot_name || "Support",
            greeting: cfg.greeting_message || "",
            attachments_enabled: attach.enabled ? "1" : "0",
            max_file_size: String(attach.maxFileSize),
            allowed_file_types: attach.allowedFileTypes.join(","),
            powered_by_title: poweredBy.title,
            powered_by_url: poweredBy.url,
            bot_avatar_url: getBotAvatarUrl(cfg),
            welcome_title: welcome.title,
            welcome_subtitle: welcome.subtitle,
            welcome_cta_label: welcome.ctaLabel,
            welcome_suggested_prompts: JSON.stringify(welcome.suggestedPrompts),
            origin: window.location.origin,
        });
        return `${FRAME_ORIGIN}/widget/frame.html?${p.toString()}`;
    }

    // ── Render toggle button ─────────────────────────────────────────────────
    /**
     * The wizard's "Widget Popup Delay" (agent_runtime_config.voice.advanced
     * .popupDelaySeconds, served as config.popup_delay_seconds). The stored
     * default (0.1) means "right away", so anything at or below it renders the
     * launcher immediately and skips the fade entirely — only a delay the owner
     * deliberately raised is worth making a visitor wait for.
     */
    function getPopupDelayMs(cfg) {
        const seconds = cfg?.popup_delay_seconds;
        if (typeof seconds !== "number" || !isFinite(seconds) || seconds <= 0.1) {
            return 0;
        }
        return Math.min(seconds, 600) * 1000;
    }

    function renderButton(cfg) {
        const btn = document.createElement("button");
        btn.id = "reply-cleverly-btn";
        btn.setAttribute("aria-label", "Open support chat");
        btn.innerHTML = iconChat();
        const delayMs = getPopupDelayMs(cfg);
        if (delayMs > 0) {
            btn.classList.add("rc-pending");
            // Not cleared on destroy(): the callback only touches a node that
            // destroy() has already removed from the document.
            setTimeout(() => btn.classList.remove("rc-pending"), delayMs);
        }
        document.body.appendChild(btn);
        return btn;
    }

    // ── Render iframe ────────────────────────────────────────────────────────
    function renderIframe(cfg) {
        const iframe = document.createElement("iframe");
        iframe.id = "reply-cleverly-iframe";
        iframe.allow = "microphone";
        iframe.title = "Support chat";
        iframe.classList.add("hidden");
        iframe.src = buildFrameUrl(cfg, initialScreen);

        document.body.appendChild(iframe);
        return iframe;
    }

    // ── Toggle open/close ────────────────────────────────────────────────────
    function setWidgetOpen(btn, iframe, open) {
        isOpen = open;
        if (isOpen) {
            // Covers a conversation closed while the panel was shut: reset
            // before it comes back into view, never while they are reading it.
            flushPendingFrameReset(iframe);
            iframe.classList.remove("hidden");
            syncBubbleButton(btn, true);
            // The presence label is only visible while the panel is open, so
            // this is the one moment worth a re-check. No-op under AI custody.
            void syncAvailability(iframe);
            if (conversationId) {
                scrollChatToBottom(iframe, true);
            }
        } else {
            iframe.classList.add("hidden");
            syncBubbleButton(btn, false);
            // Closing the widget hangs up: a hidden iframe must never leave the
            // visitor's microphone open.
            if (voiceSession) endVoiceCall(iframe, null);
            // The panel is hidden now, so this is the free moment to reload.
            flushPendingFrameReset(iframe);
        }
    }

    function toggleWidget(btn, iframe) {
        setWidgetOpen(btn, iframe, !isOpen);
    }

    function closeWidget(btn, iframe) {
        if (isOpen) setWidgetOpen(btn, iframe, false);
    }

    // ── PostMessage bridge — parent ↔ iframe ─────────────────────────────────
    function listenToIframe(iframe, cfg) {
        window.addEventListener("message", async (event) => {
            if (event.origin !== FRAME_ORIGIN) return;
            const { type, payload } = event.data || {};

            switch (type) {
                // Iframe ready — send visitor context
                case "WIDGET_READY":
                    postAppearanceConfig(iframe, cfg);
                    postAttachmentConfig(iframe, cfg);
                    postPoweredByConfig(iframe, cfg);
                    postBotAvatarConfig(iframe, cfg);
                    postWidgetColorConfig(iframe, cfg);
                    postWelcomeConfig(iframe, cfg);
                    postVoiceConfig(iframe, cfg);
                    postAvailabilityUpdate(iframe);
                    if (initialScreen === "chat") {
                        await ensureChatSession(iframe, cfg);
                    } else {
                        iframe.contentWindow.postMessage(
                            {
                                type: "INIT",
                                payload: { conversationId },
                            },
                            FRAME_ORIGIN,
                        );
                    }
                    break;

                // User sent a message — send via REST
                case "SEND_MESSAGE":
                    await sendMessage(payload, iframe, cfg);
                    break;

                // User sent a file attachment
                case "SEND_ATTACHMENT":
                    await sendAttachment(payload, iframe, cfg);
                    break;

                // Visitor typing start/stop (debounced in iframe)
                case "TYPING":
                    sendTypingEvent(payload?.is_typing !== false);
                    break;

                // Scroll-up pagination — load older messages
                case "LOAD_MORE_MESSAGES":
                    await handleLoadMoreMessages(iframe);
                    break;

                // Welcome screen CTA clicked
                case "START_CHAT":
                    await ensureChatSession(iframe, cfg);
                    switchScreen(iframe, cfg, "chat");
                    connectSocket(iframe, cfg);
                    break;

                // Header call button — start or hang up the voice call
                case "VOICE_TOGGLE":
                    handleVoiceToggle(iframe, cfg);
                    break;

                // Like / dislike on an AI reply
                case "MESSAGE_FEEDBACK":
                    await sendMessageFeedback(payload, iframe);
                    break;

                // Header close button inside iframe (mobile + desktop)
                case "CLOSE_WIDGET": {
                    const btn = document.getElementById("reply-cleverly-btn");
                    closeWidget(btn, iframe);
                    break;
                }
            }
        });
    }

    function getWidgetToken(cfg) {
        return validateToken(cfg.widget_token) || widgetToken;
    }

    function clearSessionToken() {
        sessionToken = null;
        try {
            localStorage.removeItem(getSessionTokenKey(widgetToken));
        } catch {
            /* storage unavailable */
        }
    }

    function getSessionTokenKey(widgetToken) {
        return `rc_session_token_${widgetToken}`;
    }

    function setSessionToken(token) {
        sessionToken = token;
        try {
            localStorage.setItem(getSessionTokenKey(widgetToken), token);
        } catch {
            /* storage unavailable */
        }
        trySendSetUser();
    }

    function getSessionToken() {
        return localStorage.getItem(getSessionTokenKey(widgetToken)) || null;
    }

    function clearConversationSession() {
        persistConversationId(null);
        pendingConversationHistory = [];
        lastMessageCreatedAt = null;
    }

    function getAuthHeaders(contentType = "application/json") {
        const headers = {};
        if (contentType) {
            headers["Content-Type"] = contentType;
        }
        if (sessionToken) {
            headers.Authorization = `Bearer ${sessionToken}`;
        }
        return headers;
    }

    // ── Voice call (Gemini Live, audio-to-audio) ─────────────────────────────
    // The visitor presses the header call button inside the iframe; the frame
    // posts VOICE_TOGGLE and this script runs the call. The worker owns the
    // parts that must not live in a customer's page — the plan/agent-type gate
    // and the knowledge base — and returns a short-lived ephemeral token plus a
    // KB-grounded system instruction. Audio then streams straight between this
    // page and Gemini: 16 kHz PCM16 up from the mic, 24 kHz PCM16 down for
    // playback. The raw API key never reaches the browser.
    //
    // The mic runs on the HOST page (not the iframe), so the permission prompt
    // is the customer's own domain and no cross-origin delegation is involved.

    /** Every disposable resource for the current call; null when not calling. */
    let voiceSession = null;

    // Both halves of the Agent Type decision travel together: whether the
    // visitor can call, and whether they can type at all (a Voice Only agent
    // leaves the transcript read-only).
    function postVoiceConfig(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "VOICE_CONFIG",
                payload: {
                    enabled: cfg?.voice_enabled === true,
                    textEnabled: cfg?.text_enabled !== false,
                },
            },
            FRAME_ORIGIN,
        );
    }

    function postVoiceState(iframe, state) {
        iframe?.contentWindow?.postMessage(
            {
                type: "VOICE_STATE",
                payload: {
                    active: state?.active === true,
                    connecting: state?.connecting === true,
                    speaking: state?.speaking === true,
                },
            },
            FRAME_ORIGIN,
        );
    }

    function postVoiceError(iframe, message) {
        if (!message) return;
        iframe?.contentWindow?.postMessage(
            { type: "VOICE_ERROR", payload: { message } },
            FRAME_ORIGIN,
        );
    }

    /**
     * Feed the in-call meter. `level` is a real 0..1 loudness reading taken
     * from the live audio graph — the caller's mic while they talk, the
     * assistant's playback while it answers — so a flat meter genuinely means
     * no audio is flowing. Throttled: the frame eases between frames itself.
     */
    const VOICE_LEVEL_INTERVAL_MS = 60;

    /**
     * Meter level (0..1, see frameLevel) at or above which the call counts as
     * active for the "End Call on Silence" watchdog. Ordinary speech sits well
     * above this; room noise sits below it.
     */
    const VOICE_ACTIVITY_LEVEL = 0.12;

    /** How often the call watchdogs re-check the clock. */
    const VOICE_WATCHDOG_INTERVAL_MS = 1000;

    /**
     * Sample rate the assistant's audio is played back at. The Live API streams
     * 24 kHz PCM16, and running the output context at that EXACT rate is what
     * keeps playback clean. At any other rate the browser resamples every chunk
     * on its own, carrying no filter state across chunk boundaries, so each
     * boundary becomes a discontinuity — and a discontinuity once per render
     * quantum is an audible buzz (48000/128 = 375 Hz of it, measured).
     *
     * `enqueueVoiceAudio` reads the real rate off each chunk's mime type and
     * falls back to resampling if it ever differs from this.
     */
    const VOICE_OUTPUT_RATE = 24000;

    /**
     * How far ahead of "now" the playhead restarts when it has fallen behind.
     * Scheduling at exactly `currentTime` means a chunk that arrives a moment
     * late truncates the one still playing; a small jitter buffer absorbs that
     * instead. Low enough to stay conversational.
     */
    const VOICE_JITTER_SEC = 0.05;

    /**
     * Set once if a Live setup carrying realtimeInputConfig is refused (see
     * openLiveSocket). From then on this page sends the plain setup frame; the
     * two time-limit settings are unaffected, they never touched the API.
     */
    let liveSettingsUnsupported = false;

    function postVoiceLevel(iframe, level) {
        const s = voiceSession;
        if (!s || s.ended) return;
        const now = Date.now();
        if (now - s.lastLevelPost < VOICE_LEVEL_INTERVAL_MS) return;
        s.lastLevelPost = now;
        iframe?.contentWindow?.postMessage(
            { type: "VOICE_LEVEL", payload: { level } },
            FRAME_ORIGIN,
        );
    }

    // ── Call record: transcript, recording, usage ────────────────────────────
    // The worker never sees the audio, so the page is the only place the call
    // exists — these helpers hand the record back. Turns are posted AS THEY
    // HAPPEN so a visitor who closes the tab still leaves a transcript; only
    // the recording, which can't be uploaded until it's complete, goes with
    // them.

    function voiceApiUrl(path) {
        const params = new URLSearchParams();
        params.set("widget_token", widgetToken);
        return `${API_BASE}${path}?${params.toString()}`;
    }

    /**
     * Post one transcribed turn. Best effort — a lost turn must not end the call.
     *
     * A user turn also carries `question`: the assistant's previous spoken turn,
     * i.e. what this answer is replying to. The worker needs it to read a bare
     * "Rafi" as a name, and this is the only place the pairing is known — audio
     * goes browser↔Gemini directly, so the server never sees the exchange.
     */
    function postVoiceTurn(role, text, question) {
        const value = String(text || "").trim();
        if (!value) return;
        const body = { role, text: value };
        const asked = String(question || "").trim();
        if (role === "user" && asked) body.question = asked;
        fetch(voiceApiUrl("/widget/voice/turn"), {
            method: "POST",
            headers: getAuthHeaders(),
            body: JSON.stringify(body),
            keepalive: true,
        }).catch(() => {
            /* transcript is best effort; the call continues regardless */
        });
    }

    /**
     * Flush whichever transcript buffers have content. Gemini streams
     * transcription in fragments, so text is accumulated per speaker and
     * written out at turn boundaries — one message per spoken turn, not one
     * per fragment.
     */
    function flushVoiceTranscript(session) {
        if (!session) return;
        if (session.userText.trim()) {
            // lastAssistantText is still the PREVIOUS turn's reply at this point
            // — the question the caller just answered. It is only advanced below,
            // after the current turn's assistant text has been posted.
            postVoiceTurn("user", session.userText, session.lastAssistantText);
            session.userText = "";
        }
        if (session.assistantText.trim()) {
            postVoiceTurn("assistant", session.assistantText);
            session.lastAssistantText = session.assistantText;
            session.assistantText = "";
        }
    }

    /** Accumulate the model's reported token usage for the whole call. */
    function accumulateVoiceUsage(session, usage) {
        if (!session || !usage) return;
        const num = (v) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);
        // Live reports per-response counts; the call's bill is their sum.
        session.usage.input += num(usage.promptTokenCount);
        session.usage.output += num(usage.responseTokenCount);
        session.usage.thinking += num(usage.thoughtsTokenCount);
    }

    /** Pick a container the browser can actually record. */
    function pickRecorderMimeType() {
        if (typeof MediaRecorder === "undefined") return null;
        const candidates = [
            "audio/webm;codecs=opus",
            "audio/webm",
            "audio/mp4",
            "audio/ogg;codecs=opus",
        ];
        for (const type of candidates) {
            try {
                if (MediaRecorder.isTypeSupported(type)) return type;
            } catch {
                /* older browsers throw instead of returning false */
            }
        }
        return null;
    }

    /**
     * Record BOTH sides into one file: the mic and the assistant's playback are
     * mixed into a single destination node, so the stored recording plays back
     * as the conversation actually sounded. Mixing happens on the output
     * context — nodes cannot be connected across AudioContexts, and the mic
     * node here is NOT wired to the speakers, so it never echoes.
     */
    function startVoiceRecording(session) {
        if (!session || session.recorder || !session.outCtx || !session.micStream) return;
        const mimeType = pickRecorderMimeType();
        if (!mimeType) return; // Recording unsupported — the transcript still lands.

        try {
            session.recDest = session.outCtx.createMediaStreamDestination();
            session.recMicNode = session.outCtx.createMediaStreamSource(session.micStream);
            session.recMicNode.connect(session.recDest);
            if (session.outGain) session.outGain.connect(session.recDest);

            const recorder = new MediaRecorder(session.recDest.stream, { mimeType });
            session.recChunks = [];
            session.recMimeType = mimeType;
            recorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) session.recChunks.push(e.data);
            };
            recorder.start(1000);
            session.recorder = recorder;
        } catch (error) {
            console.warn("[ReplyCleverly] Call recording unavailable:", error);
            session.recorder = null;
        }
    }

    /** Stop the recorder and resolve the finished blob (null when there is none). */
    function stopVoiceRecording(session) {
        return new Promise((resolve) => {
            const recorder = session?.recorder;
            if (!recorder || recorder.state === "inactive") {
                resolve(null);
                return;
            }
            recorder.onstop = () => {
                const chunks = session.recChunks || [];
                resolve(
                    chunks.length
                        ? new Blob(chunks, { type: session.recMimeType || "audio/webm" })
                        : null,
                );
            };
            try {
                recorder.stop();
            } catch {
                resolve(null);
            }
        });
    }

    /**
     * Close out the call server-side: store the recording and bill it. Called
     * with a snapshot of the finished session AFTER teardown, so the visitor's
     * microphone is already off while this uploads.
     */
    async function uploadVoiceCall(session, blob, durationMs) {
        const form = new FormData();
        form.append("duration_ms", String(durationMs));
        form.append("input_tokens", String(session.usage.input));
        form.append("output_tokens", String(session.usage.output));
        form.append("thinking_tokens", String(session.usage.thinking));
        if (blob) {
            const ext = (session.recMimeType || "").indexOf("mp4") !== -1 ? "m4a" : "webm";
            form.append("audio", blob, `voice-call.${ext}`);
        }

        // No Content-Type header: the browser sets the multipart boundary.
        const headers = getAuthHeaders(null);
        try {
            await fetch(voiceApiUrl("/widget/voice/end"), {
                method: "POST",
                headers,
                body: form,
            });
        } catch (error) {
            console.warn("[ReplyCleverly] Could not store the call recording:", error);
        }
    }

    /** Current loudness of the assistant's playback, or 0 when it is silent. */
    function readOutputLevel(session) {
        const analyser = session?.outAnalyser;
        if (!analyser || !session.outSamples) return 0;
        try {
            analyser.getFloatTimeDomainData(session.outSamples);
        } catch {
            return 0;
        }
        return frameLevel(session.outSamples);
    }

    /** RMS of a Float32 frame, curved so ordinary speech fills the meter. */
    function frameLevel(samples) {
        if (!samples || samples.length === 0) return 0;
        let sum = 0;
        for (let i = 0; i < samples.length; i += 1) {
            const v = samples[i] || 0;
            sum += v * v;
        }
        const rms = Math.sqrt(sum / samples.length);
        // Speech RMS sits around 0.02–0.2; the curve maps that into 0..1
        // without pinning quiet voices to the floor.
        return Math.max(0, Math.min(1, Math.pow(rms * 4.5, 0.6)));
    }

    function encodeBase64(bytes) {
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    function decodeBase64(str) {
        const bin = atob(str);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        return bytes;
    }

    /** Downsample Float32 mono → little-endian PCM16 at the target rate. */
    function downsampleToPCM16(input, inRate, outRate) {
        if (!input || input.length === 0) return null;
        const ratio = inRate / outRate;
        const outLen = Math.floor(input.length / ratio);
        const out = new Int16Array(outLen);
        let pos = 0;
        for (let idx = 0; idx < outLen; idx += 1) {
            const nextPos = Math.floor((idx + 1) * ratio);
            let sum = 0;
            let count = 0;
            for (let i = pos; i < nextPos && i < input.length; i += 1) {
                sum += input[i] || 0;
                count += 1;
            }
            const sample = count > 0 ? sum / count : input[pos] || 0;
            const s = Math.max(-1, Math.min(1, sample));
            out[idx] = s < 0 ? s * 0x8000 : s * 0x7fff;
            pos = nextPos;
        }
        return out;
    }

    function getAudioContextCtor() {
        return window.AudioContext || window.webkitAudioContext || null;
    }

    /**
     * Release everything the call owns. The microphone is NEVER left running
     * after this returns — every branch is individually guarded so one failure
     * can't strand the rest.
     */
    function teardownVoiceSession(session) {
        const s = session || voiceSession;
        if (!s) return;
        s.ended = true;
        if (s.watchdog) {
            clearInterval(s.watchdog);
            s.watchdog = null;
        }
        if (s.recMicNode) {
            try {
                s.recMicNode.disconnect();
            } catch {
                /* ignore */
            }
        }
        for (const src of s.queued) {
            try {
                src.onended = null;
                src.stop();
            } catch {
                /* already stopped */
            }
        }
        s.queued = [];
        if (s.processor) {
            try {
                s.processor.disconnect();
                s.processor.onaudioprocess = null;
            } catch {
                /* ignore */
            }
        }
        if (s.source) {
            try {
                s.source.disconnect();
            } catch {
                /* ignore */
            }
        }
        if (s.micStream) {
            try {
                s.micStream.getTracks().forEach((t) => t.stop());
            } catch {
                /* ignore */
            }
        }
        if (s.inCtx) {
            try {
                s.inCtx.close();
            } catch {
                /* ignore */
            }
        }
        if (s.outCtx) {
            try {
                s.outCtx.close();
            } catch {
                /* ignore */
            }
        }
        if (s.ws) {
            try {
                s.ws.onopen = s.ws.onmessage = s.ws.onerror = s.ws.onclose = null;
                s.ws.close();
            } catch {
                /* ignore */
            }
        }
        if (voiceSession === s) voiceSession = null;
    }

    /**
     * Hang up and file the record. Order matters: the recorder is stopped
     * while its audio graph is still alive, the graph (and the microphone) is
     * torn down the moment the blob exists, and only then does the upload run.
     * Detaching `voiceSession` first stops the audio callbacks immediately, so
     * a second press cannot start a competing teardown.
     */
    function endVoiceCall(iframe, message) {
        const session = voiceSession;
        voiceSession = null;
        postVoiceState(iframe, { active: false });
        postVoiceError(iframe, message);
        if (!session || session.finalized) return;
        session.finalized = true;
        session.ended = true;

        flushVoiceTranscript(session);
        stopVoiceRecording(session)
            .catch(() => null)
            .then((blob) => {
                const durationMs = session.startedAt ? Date.now() - session.startedAt : 0;
                teardownVoiceSession(session);
                return uploadVoiceCall(session, blob, durationMs);
            })
            .catch(() => {
                teardownVoiceSession(session);
            });
    }

    /** Drop in-flight playback (caller barged in) without ending the call. */
    function flushVoicePlayback(iframe) {
        const s = voiceSession;
        if (!s) return;
        for (const src of s.queued) {
            try {
                src.onended = null;
                src.stop();
            } catch {
                /* ignore */
            }
        }
        s.queued = [];
        resetPlayHead(s, 0);
        postVoiceState(iframe, { active: true, speaking: false });
    }

    /**
     * Build the playback graph. Everything the assistant says runs through a
     * gain node, which also feeds an analyser (for the level meter) and the
     * recorder's mix — so playback has one bus rather than three parallel
     * paths. Created up front rather than on first audio, because the recorder
     * needs it before the assistant has said anything.
     */
    function ensureVoiceOutputGraph(session) {
        if (!session || session.outCtx) return session?.outCtx || null;
        const AC = getAudioContextCtor();
        if (!AC) return null;
        // Ask for the stream's own rate. A browser that refuses the hint still
        // gets a working call — just with the resampler back in the path.
        try {
            session.outCtx = new AC({ sampleRate: VOICE_OUTPUT_RATE });
        } catch {
            session.outCtx = new AC();
        }
        resetPlayHead(session, 0);
        session.outGain = session.outCtx.createGain();
        session.outAnalyser = session.outCtx.createAnalyser();
        session.outAnalyser.fftSize = 512;
        session.outSamples = new Float32Array(session.outAnalyser.fftSize);
        session.outGain.connect(session.outAnalyser);
        session.outGain.connect(session.outCtx.destination);
        return session.outCtx;
    }

    /**
     * The playhead is kept in WHOLE OUTPUT SAMPLES rather than seconds so that
     * every chunk starts exactly ON an output sample. `buffer.duration` is
     * sampleCount/rate, which in general is not a whole number of output
     * samples, so accumulating it lands each successive chunk at a fractional
     * offset — and a source started off-grid is interpolated onto the grid,
     * which is a small discontinuity at every chunk join.
     *
     * (The floating-point error in the accumulator itself is negligible — well
     * under a millionth of a sample over a several-minute call. Sub-sample
     * START alignment is the reason for this, not accumulated drift.)
     */
    function playHeadSeconds(s) {
        return s.playHeadSamples / s.outCtx.sampleRate;
    }

    /** Park the playhead `aheadSec` past now, rounded up to a whole sample. */
    function resetPlayHead(s, aheadSec) {
        if (!s || !s.outCtx) return;
        s.playHeadSamples = Math.ceil(
            (s.outCtx.currentTime + (aheadSec || 0)) * s.outCtx.sampleRate,
        );
    }

    /** Schedule one inbound PCM16 chunk for gapless playback. */
    function enqueueVoiceAudio(iframe, b64, mimeType) {
        const s = voiceSession;
        if (!s || s.ended) return;
        if (!ensureVoiceOutputGraph(s)) return;

        let rate = 24000;
        const match = /rate=(\d+)/.exec(mimeType || "");
        if (match && match[1]) rate = parseInt(match[1], 10) || 24000;

        let bytes;
        try {
            bytes = decodeBase64(b64);
        } catch {
            return;
        }
        const sampleCount = bytes.length >> 1;
        if (sampleCount === 0) return;

        const view = new DataView(bytes.buffer);
        const floats = new Float32Array(sampleCount);
        for (let i = 0; i < sampleCount; i += 1) {
            const int16 = view.getInt16(i * 2, true);
            floats[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
        }

        const buffer = s.outCtx.createBuffer(1, sampleCount, rate);
        buffer.getChannelData(0).set(floats);
        const src = s.outCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(s.outGain || s.outCtx.destination);

        // Behind the clock: the stream stuttered. Restart a jitter buffer ahead
        // rather than at `currentTime`, so the next late chunk has slack to
        // land in instead of cutting this one short.
        if (playHeadSeconds(s) < s.outCtx.currentTime) {
            resetPlayHead(s, VOICE_JITTER_SEC);
        }
        postVoiceState(iframe, { active: true, speaking: true });
        src.start(playHeadSeconds(s));
        // Exact when the context runs at the stream's rate (the normal case);
        // rounded only on the fallback path, where the browser is resampling
        // anyway.
        const outRate = s.outCtx.sampleRate;
        s.playHeadSamples +=
            rate === outRate
                ? sampleCount
                : Math.round((sampleCount * outRate) / rate);
        s.queued.push(src);
        src.onended = () => {
            const idx = s.queued.indexOf(src);
            if (idx !== -1) s.queued.splice(idx, 1);
            if (!s.ended && s.queued.length === 0) {
                postVoiceState(iframe, { active: true, speaking: false });
            }
        };
    }

    /** Open the mic and stream 16 kHz PCM16 frames for the rest of the call. */
    function startMicStreaming(iframe) {
        const s = voiceSession;
        if (!s || s.ended || s.micStream) return;
        const AC = getAudioContextCtor();
        if (!AC) {
            endVoiceCall(iframe, "Voice isn't supported in this browser.");
            return;
        }

        navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then((stream) => {
                const cur = voiceSession;
                if (!cur || cur.ended) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                cur.micStream = stream;
                cur.inCtx = new AC();
                cur.source = cur.inCtx.createMediaStreamSource(stream);
                const inRate = cur.inCtx.sampleRate;
                // ScriptProcessor is deprecated but universally supported, and
                // needs no worklet module to host — which matters for a script
                // that runs on arbitrary customer pages.
                const processor = cur.inCtx.createScriptProcessor(4096, 1, 1);
                cur.processor = processor;
                processor.onaudioprocess = (e) => {
                    const live = voiceSession;
                    if (!live || live.ended) return;
                    const input = e.inputBuffer.getChannelData(0);

                    // Meter first, so it keeps moving even if the socket is
                    // momentarily down — it reports the microphone, not the
                    // connection. While the assistant talks, its playback level
                    // takes over, so one meter narrates both sides of the call.
                    const level = Math.max(frameLevel(input), readOutputLevel(live));
                    postVoiceLevel(iframe, level);
                    // Feed the silence watchdog. Either side speaking counts as
                    // activity — hanging up while the assistant is mid-answer
                    // would be indistinguishable from a crash to the caller.
                    if (level >= VOICE_ACTIVITY_LEVEL) live.lastActivityAt = Date.now();

                    if (!live.ws || live.ws.readyState !== 1) return;
                    const pcm16 = downsampleToPCM16(input, inRate, 16000);
                    if (!pcm16 || pcm16.byteLength === 0) return;
                    try {
                        live.ws.send(
                            JSON.stringify({
                                realtimeInput: {
                                    audio: {
                                        data: encodeBase64(new Uint8Array(pcm16.buffer)),
                                        mimeType: "audio/pcm;rate=16000",
                                    },
                                },
                            }),
                        );
                    } catch {
                        /* transient send error; the next frame retries */
                    }
                };
                cur.source.connect(processor);
                processor.connect(cur.inCtx.destination);

                // Both sides of the call are now available to mix, so start
                // recording. The transcript still lands if this is unsupported.
                ensureVoiceOutputGraph(cur);
                startVoiceRecording(cur);
            })
            .catch(() => {
                endVoiceCall(iframe, "Microphone access was blocked.");
            });
    }

    /** Parse one inbound Live frame (setupComplete / serverContent). */
    function processLiveJson(iframe, text) {
        const s = voiceSession;
        if (!s || s.ended || !text) return;

        let msg;
        try {
            msg = JSON.parse(text);
        } catch {
            return;
        }

        if (msg.setupComplete) {
            // Make the assistant speak first: send an opening turn so it greets
            // the caller, then start streaming the mic.
            const ws = voiceSession?.ws;
            if (ws && ws.readyState === 1) {
                const greet = s.greeting;
                const instruction = greet
                    ? `Greet the caller now by saying: "${greet}"`
                    : "Greet the caller warmly now and ask how you can help.";
                try {
                    ws.send(
                        JSON.stringify({
                            clientContent: {
                                turns: [{ role: "user", parts: [{ text: instruction }] }],
                                turnComplete: true,
                            },
                        }),
                    );
                } catch {
                    /* the greeting is best effort; the call still works */
                }
            }
            startMicStreaming(iframe);
            return;
        }

        // Token usage rides along with the model's responses; the call's bill
        // is their sum, reported once at hang-up.
        if (msg.usageMetadata) accumulateVoiceUsage(s, msg.usageMetadata);

        const sc = msg.serverContent;
        if (!sc) return;
        // Barge-in: the caller interrupted the model → drop queued playback.
        if (sc.interrupted) flushVoicePlayback(iframe);

        // Transcription arrives in fragments for both speakers. Accumulate per
        // speaker and write out at the turn boundary, so the stored transcript
        // is one message per spoken turn rather than a shower of syllables.
        if (typeof sc.inputTranscription?.text === "string") {
            s.userText += sc.inputTranscription.text;
        }
        if (typeof sc.outputTranscription?.text === "string") {
            s.assistantText += sc.outputTranscription.text;
        }
        if (sc.turnComplete) flushVoiceTranscript(s);

        const parts = sc.modelTurn?.parts;
        if (!parts || !parts.length) return;
        for (const part of parts) {
            const inline = part?.inlineData;
            if (
                inline?.data &&
                typeof inline.mimeType === "string" &&
                inline.mimeType.indexOf("audio/pcm") === 0
            ) {
                enqueueVoiceAudio(iframe, inline.data, inline.mimeType);
            }
        }
    }

    function handleLiveMessage(iframe, data) {
        if (typeof data === "string") {
            processLiveJson(iframe, data);
        } else if (data instanceof ArrayBuffer) {
            processLiveJson(iframe, new TextDecoder("utf-8").decode(new Uint8Array(data)));
        } else if (typeof Blob !== "undefined" && data instanceof Blob) {
            data.text()
                .then((text) => processLiveJson(iframe, text))
                .catch(() => {
                    /* unreadable frame */
                });
        }
    }

    /**
     * Translate the worker's resolved voice settings into the Live API's
     * realtimeInputConfig. Returns null when the response carried none, so the
     * setup frame stays byte-identical to the pre-settings one.
     *
     * `silenceDurationMs` = how long the server waits through silence before
     * closing the caller's turn; `startOfSpeechSensitivity` = how eagerly it
     * commits a start-of-speech; `activityHandling` = whether the caller may
     * barge in. Field names per the Live API reference (ai.google.dev/api/live).
     */
    function buildRealtimeInputConfig(settings) {
        if (!settings || typeof settings !== "object") return null;
        const detection = {};
        if (typeof settings.silenceDurationMs === "number") {
            detection.silenceDurationMs = Math.round(settings.silenceDurationMs);
        }
        if (typeof settings.startOfSpeechSensitivity === "string") {
            detection.startOfSpeechSensitivity = settings.startOfSpeechSensitivity;
        }
        const config = {};
        if (Object.keys(detection).length > 0) {
            config.automaticActivityDetection = detection;
        }
        if (typeof settings.activityHandling === "string") {
            config.activityHandling = settings.activityHandling;
        }
        return Object.keys(config).length > 0 ? config : null;
    }

    /**
     * Hang up on the owner's terms: "End Call on Silence" and "Max Call
     * Duration". Both live client-side — the Live API has no equivalent — and
     * both are disabled by a 0. Cleared by teardownVoiceSession.
     */
    function startVoiceWatchdogs(iframe) {
        const s = voiceSession;
        if (!s || s.watchdog) return;
        if (s.endSilenceMs <= 0 && s.maxDurationMs <= 0) return;
        s.watchdog = setInterval(() => {
            const live = voiceSession;
            if (!live || live.ended) return;
            const now = Date.now();
            if (live.maxDurationMs > 0 && now - live.startedAt >= live.maxDurationMs) {
                endVoiceCall(iframe, "Call ended.");
                return;
            }
            if (live.endSilenceMs > 0 && now - live.lastActivityAt >= live.endSilenceMs) {
                endVoiceCall(iframe, "Call ended after a long silence.");
            }
        }, VOICE_WATCHDOG_INTERVAL_MS);
    }

    /** Open the BidiGenerateContent websocket and send the setup message. */
    function openLiveSocket(iframe, session) {
        // The ephemeral token goes in as `access_token` — the raw API key is
        // never used client-side.
        const url =
            "wss://generativelanguage.googleapis.com/ws/" +
            "google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained" +
            "?access_token=" +
            encodeURIComponent(session.token);

        // Whether the server confirmed setup. Lets onclose tell a failed start
        // (needs a retry message) from a call that simply ended.
        let setupConfirmed = false;

        let ws;
        try {
            ws = new WebSocket(url);
        } catch {
            endVoiceCall(iframe, "Couldn't start voice. Please try again.");
            return;
        }

        const s = voiceSession;
        if (!s || s.ended) {
            try {
                ws.close();
            } catch {
                /* ignore */
            }
            return;
        }
        s.ws = ws;
        ws.binaryType = "arraybuffer";

        ws.onopen = () => {
            const cur = voiceSession;
            if (!cur || cur.ended) {
                try {
                    ws.close();
                } catch {
                    /* ignore */
                }
                return;
            }
            postVoiceState(iframe, { active: true, connecting: false });
            // First frame is the BidiGenerateContentSetup. responseModalities
            // lives INSIDE generationConfig; a top-level `config` key is
            // rejected with 1007 "Unknown name config".
            try {
                const setup = {
                    model: "models/" + session.model,
                    generationConfig: {
                        responseModalities: ["AUDIO"],
                        speechConfig: {
                            voiceConfig: {
                                prebuiltVoiceConfig: { voiceName: session.voiceName },
                            },
                        },
                    },
                    systemInstruction: {
                        parts: [{ text: session.systemInstruction }],
                    },
                    outputAudioTranscription: {},
                    inputAudioTranscription: {},
                };
                // Owner's Advanced Voice Settings → server VAD + barge-in
                // policy. Omitted entirely when the token response carries no
                // settings, so an older worker keeps today's behaviour.
                const realtime = buildRealtimeInputConfig(session.voiceSettings);
                if (realtime) setup.realtimeInputConfig = realtime;
                ws.send(JSON.stringify({ setup: setup }));
            } catch {
                endVoiceCall(iframe, "Couldn't start voice. Please try again.");
            }
        };

        ws.onmessage = (evt) => {
            if (
                typeof evt.data === "string" &&
                evt.data.indexOf("setupComplete") !== -1
            ) {
                setupConfirmed = true;
            }
            handleLiveMessage(iframe, evt.data);
        };

        // A drop BEFORE setupComplete, on a call that carried a
        // realtimeInputConfig, is most likely that config being refused (the
        // API answers an unknown setup field by closing with 1007). Start the
        // call over without it: the caller loses their VAD tuning rather than
        // losing the call, and every later call skips it too. Safe to restart
        // here — the mic only opens after setupComplete, so nothing has
        // streamed yet and no call record is owed. The token is single-use, so
        // the restart goes through startVoiceCall for a fresh one.
        const shouldDropVoiceSettings = () =>
            !setupConfirmed && Boolean(session.voiceSettings) && !liveSettingsUnsupported;

        ws.onerror = () => {
            if (!voiceSession || voiceSession.ended) return;
            // Let onclose decide — an error is always followed by a close, and
            // only onclose knows whether the restart is still available.
            if (shouldDropVoiceSettings()) return;
            endVoiceCall(iframe, "Couldn't start voice. Please try again.");
        };

        ws.onclose = () => {
            if (!voiceSession || voiceSession.ended) return;
            if (shouldDropVoiceSettings()) {
                liveSettingsUnsupported = true;
                teardownVoiceSession(voiceSession);
                void startVoiceCall(iframe);
                return;
            }
            endVoiceCall(
                iframe,
                setupConfirmed ? "Call ended." : "Couldn't start voice. Please try again.",
            );
        };
    }

    /**
     * Start a call: ask the worker for a KB-grounded session, then open the
     * Live socket. The worker re-checks the plan + agent-type gate, so a
     * tampered-with page cannot talk its way into a call.
     */
    async function startVoiceCall(iframe) {
        const AC = getAudioContextCtor();
        if (
            !AC ||
            !navigator.mediaDevices ||
            !navigator.mediaDevices.getUserMedia ||
            typeof WebSocket === "undefined"
        ) {
            postVoiceError(iframe, "Voice isn't supported in this browser.");
            return;
        }

        postVoiceState(iframe, { active: true, connecting: true });
        voiceSession = {
            ws: null,
            micStream: null,
            inCtx: null,
            outCtx: null,
            outGain: null,
            outAnalyser: null,
            outSamples: null,
            processor: null,
            source: null,
            playHeadSamples: 0,
            queued: [],
            greeting: "",
            lastLevelPost: 0,
            // Call record: transcript buffers per speaker, the mixed-audio
            // recorder, reported token usage, and when the call began.
            userText: "",
            assistantText: "",
            // The assistant's previous spoken turn, kept so the next user turn
            // can be posted with the question it answers.
            lastAssistantText: "",
            recorder: null,
            recDest: null,
            recMicNode: null,
            recChunks: [],
            recMimeType: "",
            usage: { input: 0, output: 0, thinking: 0 },
            startedAt: Date.now(),
            // Call watchdogs (Advanced Voice Settings). Filled in from the
            // token response below; 0 disables the corresponding limit.
            lastActivityAt: Date.now(),
            endSilenceMs: 0,
            maxDurationMs: 0,
            watchdog: null,
            finalized: false,
            ended: false,
        };

        let data;
        try {
            const params = new URLSearchParams();
            params.set("widget_token", widgetToken);
            const res = await fetch(
                `${API_BASE}/widget/live-token?${params.toString()}`,
                { method: "POST", headers: getAuthHeaders(), body: "{}" },
            );
            data = await res.json();
        } catch {
            endVoiceCall(iframe, "Couldn't start the call. Please try again.");
            return;
        }

        // The visitor may have hung up while the token was in flight.
        if (!voiceSession || voiceSession.ended) return;

        if (!data || data.error || !data.token) {
            endVoiceCall(iframe, data?.error || "Voice is unavailable right now.");
            return;
        }

        voiceSession.greeting = typeof data.greeting === "string" ? data.greeting : "";

        // Advanced Voice Settings, already resolved by the worker. The two
        // time limits are watchdogs here; the VAD/barge-in half rides into the
        // Live setup frame.
        const settings =
            data.voiceSettings && typeof data.voiceSettings === "object"
                ? data.voiceSettings
                : null;
        const endSilence = Number(settings?.endSilenceSeconds);
        const maxDuration = Number(settings?.maxDurationMinutes);
        voiceSession.endSilenceMs = isFinite(endSilence) && endSilence > 0 ? endSilence * 1000 : 0;
        voiceSession.maxDurationMs = isFinite(maxDuration) && maxDuration > 0 ? maxDuration * 60000 : 0;
        voiceSession.lastActivityAt = Date.now();

        openLiveSocket(iframe, {
            token: data.token,
            model: data.model || "",
            voiceName: data.voiceName || "Kore",
            systemInstruction: data.systemInstruction || "",
            // Dropped after a refused setup — the watchdogs above still apply.
            voiceSettings: liveSettingsUnsupported ? null : settings,
        });
        startVoiceWatchdogs(iframe);
    }

    /** One button for both directions: start when idle, hang up when live. */
    function handleVoiceToggle(iframe, cfg) {
        if (cfg?.voice_enabled !== true) return;
        if (voiceSession) {
            endVoiceCall(iframe, "Call ended.");
            return;
        }
        startVoiceCall(iframe);
    }

    // ── Verified identity (Intercom-style identity verification) ────────────
    // Page API: ReplyCleverly.setUser({ userId, email, name, phone, hash })
    // — or set window.ReplyCleverly.user before the script loads. The hash is
    // HMAC-SHA256(userId || email) keyed with the team's identity-verification
    // secret and MUST be computed on the tenant's server; the worker verifies
    // it before linking the visitor to a verified contact.
    function readInitialUser() {
        const user = window.ReplyCleverly?.user;
        return user && typeof user === "object" ? user : null;
    }

    function setUserFromPage(user) {
        if (!user || typeof user !== "object") {
            console.warn("[ReplyCleverly] setUser expects an object.");
            return;
        }
        if (typeof user.hash !== "string" || !user.hash) {
            console.warn(
                "[ReplyCleverly] setUser requires a server-computed hash.",
            );
            return;
        }
        if (!user.userId && !user.email) {
            console.warn("[ReplyCleverly] setUser requires userId or email.");
            return;
        }
        pendingUser = user;
        sentUserKey = null;
        trySendSetUser();
    }

    // Fires whenever identity, session, or conversation state changes; sends
    // once all three exist and dedupes on (identity, conversation).
    async function trySendSetUser() {
        if (!pendingUser || setUserInFlight) return;
        if (!sessionToken || !conversationId || !widgetToken) return;
        const key = JSON.stringify([
            pendingUser.userId,
            pendingUser.email,
            pendingUser.hash,
            conversationId,
        ]);
        if (key === sentUserKey) return;

        setUserInFlight = true;
        try {
            const res = await fetch(
                `${API_BASE}/widget/set-user?widget_token=${encodeURIComponent(widgetToken)}`,
                {
                    method: "POST",
                    headers: getAuthHeaders(),
                    body: JSON.stringify({
                        userId: pendingUser.userId,
                        email: pendingUser.email,
                        name: pendingUser.name,
                        phone: pendingUser.phone,
                        hash: pendingUser.hash,
                    }),
                },
            );
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                console.log("[ReplyCleverly] Verified user linked.");
                sentUserKey = key;
                pendingUser = null;
                return;
            }
            if (res.status === 409 && data?.error === "no_conversation") {
                // Conversation not created yet — retried when it is.
                return;
            }
            console.warn(
                "[ReplyCleverly] setUser failed:",
                data?.message || data?.error || res.status,
            );
            pendingUser = null; // a hash/config failure would fail forever
        } catch (err) {
            console.warn("[ReplyCleverly] setUser request failed:", err);
        } finally {
            setUserInFlight = false;
        }
    }

    function parseRestMessage(data) {
        if (!data || typeof data !== "object") return null;
        const raw = data.message ?? data;
        return normalizeConfigMessage(raw);
    }

    function clearPingInterval() {
        if (pingIntervalId) {
            clearInterval(pingIntervalId);
            pingIntervalId = null;
        }
    }

    function startPingInterval() {
        clearPingInterval();
        pingIntervalId = setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
                console.log(
                    `🚀 [ReplyCleverly] Sending ping to server. ${new Date().toISOString()}`,
                );
                socket.send("ping");
            }
        }, PING_INTERVAL_MS);
    }

    async function fetchMessageById(messageId, convId = conversationId) {
        console.log(
            "🔍 [ReplyCleverly] Fetching message by ID:",
            messageId,
            convId,
        );
        if (!messageId || !convId) {
            console.warn("[ReplyCleverly] Missing message ID or conversation ID.");
            return null;
        }

        const existing = inflightMessageFetches.get(messageId);
        if (existing) return existing;

        const promise = (async () => {
            try {
                const url = `${API_BASE}/chat/${encodeURIComponent(convId)}/messages/${encodeURIComponent(messageId)}`;
                const urlObject = new URL(url);
                urlObject.searchParams.set("team_id", teamId);
                urlObject.searchParams.set("visitor_id", visitorId);
                const res = await fetch(urlObject.toString(), {
                    headers: getAuthHeaders(null),
                    method: "GET",
                });
                if (!res.ok) return null;
                const data = await res.json();
                return parseRestMessage(data);
            } catch (err) {
                console.warn("[ReplyCleverly] Failed to fetch message:", err);
                return null;
            } finally {
                inflightMessageFetches.delete(messageId);
            }
        })();

        inflightMessageFetches.set(messageId, promise);
        return promise;
    }

    function postNewMessage(iframe, msg) {
        if (!msg) return;
        iframe.contentWindow?.postMessage(
            { type: "NEW_MESSAGE", payload: msg },
            FRAME_ORIGIN,
        );
    }

    function postMessageConfirmed(iframe, clientMessageId, message) {
        if (!clientMessageId || !message) return;
        iframe.contentWindow?.postMessage(
            {
                type: "MESSAGE_CONFIRMED",
                payload: { client_message_id: clientMessageId, message },
            },
            FRAME_ORIGIN,
        );
    }

    function postMessageError(iframe, clientMessageId, message) {
        iframe.contentWindow?.postMessage(
            {
                type: "MESSAGE_ERROR",
                payload: {
                    client_message_id: clientMessageId || null,
                    message: message || "Failed to send message.",
                },
            },
            FRAME_ORIGIN,
        );
    }

    async function handleMessageNotification(payload, iframe) {
        const messageId = payload?.message_id || payload?.messageId;
        const convId =
            payload?.conversationId || payload?.conversation_id || conversationId;
        if (!messageId) return;

        const msg = await fetchMessageById(messageId, convId);
        if (!msg) return;

        // Fall back to the assigned agent's name when the record has none.
        if (
            msg.sender_type === "agent" &&
            !msg.sender?.name &&
            assignedAgentName
        ) {
            msg.sender = { name: assignedAgentName };
        }

        if (msg.sender_type === "user") {
            iframe.contentWindow?.postMessage(
                { type: "USER_MESSAGE_NOTIFY", payload: msg },
                FRAME_ORIGIN,
            );
            return;
        }

        postNewMessage(iframe, msg);
    }

    async function determineInitialScreen() {
        // The pre-chat contact form was removed; visitors open directly in the
        // chat screen (matching prior behaviour when contact collection was off).
        return "chat";
    }

    // ── Ensure conversation exists and socket is connecting ─────────────────
    async function ensureChatSession(iframe, cfg) {
        iframe.contentWindow?.postMessage(
            {
                type: "INIT",
                payload: {
                    conversationId,
                },
            },
            FRAME_ORIGIN,
        );

        postConversationHistory(iframe);
        connectSocket(iframe, cfg);
        postAppearanceConfig(iframe, cfg);
        postAttachmentConfig(iframe, cfg);
        postPoweredByConfig(iframe, cfg);
        postBotAvatarConfig(iframe, cfg);
        postWidgetColorConfig(iframe, cfg);
        postWelcomeConfig(iframe, cfg);
        return true;
    }

    // ── Switch iframe screen without full reload ──────────────────────────────
    function switchScreen(iframe, cfg, screen) {
        iframe.contentWindow.postMessage(
            {
                type: "SWITCH_SCREEN",
                payload: { screen, conversationId },
            },
            FRAME_ORIGIN,
        );
    }

    // ── WebSocket — notifications only (typing, read, message IDs) ─────────
    function connectSocket(iframe, cfg) {
        if (!conversationId) return;
        if (
            socket &&
            (socket.readyState === WebSocket.OPEN ||
                socket.readyState === WebSocket.CONNECTING)
        ) {
            return;
        }

        if (!sessionToken) {
            console.warn("[ReplyCleverly] Missing session token.");
            return;
        }

        clearPingInterval();

        const url = new URL(`${WEBSOCKET_BASE}/chat/${conversationId}`);
        url.searchParams.set("session_token", sessionToken);
        url.searchParams.set("team_id", teamId);
        url.searchParams.set("visitor_id", visitorId);
        socket = new WebSocket(url.toString());

        socket.addEventListener("open", () => {
            console.log("🔌 [ReplyCleverly] Socket connected.");
            startPingInterval();
            // Any agent_presence frame pushed while we were disconnected is
            // gone, so re-seed once on (re)connect. No-op under AI custody.
            void syncAvailability(iframe);
        });

        socket.addEventListener("message", async (event) => {
            console.log("📡 [ReplyCleverly] Socket message:", event.data);
            if (event.data === "pong") {
                console.log(
                    `🟢 [ReplyCleverly] Pong received from server. ${new Date().toISOString()}`,
                );
                return;
            }

            let msg;
            try {
                msg = JSON.parse(event.data);
            } catch {
                return;
            }

            if (
                msg?.status === 401 ||
                msg?.code === 401 ||
                /401|unauthoriz|invalid token/i.test(msg?.error || "")
            ) {
                handleInvalidSession(iframe, cfg);
                return;
            }

            if (msg.type === "conversation_resolved") {
                handleConversationResolved(iframe, msg);
                return;
            }

            if (msg.type === "typing") {
                iframe.contentWindow?.postMessage(
                    { type: "TYPING", payload: msg },
                    FRAME_ORIGIN,
                );
                return;
            }

            if (msg.type === "read") {
                iframe.contentWindow?.postMessage(
                    { type: "READ_RECEIPT", payload: msg },
                    FRAME_ORIGIN,
                );
                return;
            }

            if (msg.type === "escalation") {
                iframe.contentWindow?.postMessage(
                    { type: "ESCALATION", payload: msg },
                    FRAME_ORIGIN,
                );
                void refreshAgentContext(iframe);
                return;
            }

            if (msg.type === "agent_assigned") {
                if (msg.agent_id) {
                    assignedAgentId = String(msg.agent_id);
                }
                if (typeof msg.agent_name === "string" && msg.agent_name.trim()) {
                    assignedAgentName = msg.agent_name.trim();
                }
                // The agent just joined — flip to online immediately, then let
                // the presence check confirm.
                availability = { online: true, status: "online", label: "Online" };
                postAvailabilityUpdate(iframe);
                iframe.contentWindow?.postMessage(
                    {
                        type: "AGENT_ASSIGNED",
                        payload: {
                            agent_id: assignedAgentId,
                            agent_name: assignedAgentName,
                        },
                    },
                    FRAME_ORIGIN,
                );
                void syncAvailability(iframe);
                return;
            }

            if (msg.type === "agent_released") {
                // Custody went back to the AI (the agent released, resolved, or
                // handed the chat back). Drop the agent so presence stops
                // tracking them, and return to the AI state — no request needed.
                // assignedAgentName is deliberately kept: the iframe still uses
                // it to label the messages that agent already sent.
                assignedAgentId = null;
                applyAiAvailability(iframe);
                return;
            }

            if (msg.type === "agent_presence") {
                // Pushed by the server when the assigned agent connects or
                // disconnects. This is the only live presence signal — there is
                // no poll behind it. A silently dropped agent socket produces no
                // push, so syncAvailability() re-checks on widget open and on
                // socket reconnect to close that gap.
                if (
                    assignedAgentId &&
                    msg.agent_id &&
                    String(msg.agent_id) !== assignedAgentId
                ) {
                    return;
                }
                availability = {
                    online: msg.online === true,
                    status: msg.online === true ? "online" : "offline",
                    label: msg.online === true ? "Online" : "We'll reply soon",
                };
                postAvailabilityUpdate(iframe);
                return;
            }

            if (msg.type === "message") {
                await handleMessageNotification(msg, iframe);
                return;
            }
        });

        socket.addEventListener("close", (event) => {
            clearPingInterval();
            if (isUnauthorizedClose(event)) {
                handleInvalidSession(iframe, cfg);
                return;
            }
            console.log("[ReplyCleverly] Socket closed — reconnecting in 3s...");
            setTimeout(() => connectSocket(iframe, cfg), 3000);
        });

        socket.addEventListener("error", (err) => {
            console.error("[ReplyCleverly] Socket error:", err);
        });
    }

    function isUnauthorizedClose(event) {
        if (!event) return false;
        if (event.code === 1008) return true;
        return /401|unauthoriz|invalid token/i.test(event.reason || "");
    }

    let sessionResetInFlight = false;
    async function handleInvalidSession(iframe, cfg) {
        if (sessionResetInFlight) return;
        sessionResetInFlight = true;

        console.warn("[ReplyCleverly] Session token invalid. Resetting session.");
        clearSessionToken();
        clearPingInterval();

        try {
            if (socket && socket.readyState !== WebSocket.CLOSED) {
                socket.close();
            }
        } catch {
            /* ignore close errors */
        }
        socket = null;
        clearConversationSession();
    }

    // Set when the server closes the conversation, cleared by the reload it
    // owes. Survives the panel being opened and shut because it lives here and
    // not in the frame — the frame is the thing being reset.
    let pendingFrameReset = false;

    // ── The server closed the conversation under us ──────────────────────────
    // Two things have to happen, and they are deliberately split in time.
    //
    // NOW: the conversation is terminal, so the composer closes. Leaving it
    // typable would take a message the server can only answer by opening a
    // successor — which works (adoptRotatedConversation below), but silently
    // moves the visitor to a new chat mid-sentence. Better to say the chat has
    // ended than to let them write into one that has.
    //
    // NOT YET: the frame reload. It wipes the transcript, and the last thing in
    // that transcript is usually the support-ticket number we just asked them
    // to keep. So the reset is deferred to the next time the panel is hidden or
    // opened (flushPendingFrameReset) — by then they have read it.
    function handleConversationResolved(iframe, msg) {
        // A frame for a conversation we have already moved on from is stale;
        // acting on it would close a composer belonging to a live chat.
        const closedId = msg?.conversationId || msg?.conversation_id;
        if (closedId && conversationId && closedId !== conversationId) return;

        console.log("[ReplyCleverly] Conversation closed by server:", msg?.reason);
        clearPingInterval();
        try {
            if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
        } catch {
            /* ignore close errors */
        }
        socket = null;
        // Drop the session so the next open bootstraps a fresh conversation
        // rather than reconnecting to a room the worker will not append to.
        clearSessionToken();
        clearConversationSession();

        pendingFrameReset = true;
        iframe.contentWindow?.postMessage(
            { type: "CONVERSATION_ENDED", payload: { reason: msg?.reason || null } },
            FRAME_ORIGIN,
        );
    }

    // Reload the iframe if a close is still owed one. Called on both edges of
    // the panel: on hide, so the reload happens off-screen and the next open is
    // instant; on show, for a conversation that was closed while the panel was
    // already shut. Reloading the frame reloads only the frame — an iframe
    // cannot navigate the host page.
    function flushPendingFrameReset(iframe) {
        if (!pendingFrameReset) return;
        pendingFrameReset = false;
        iframe.contentWindow?.postMessage({ type: "RESET_FRAME" }, FRAME_ORIGIN);
    }

    // ── Adopt a conversation the server rotated us into ──────────────────────
    // A resolved conversation is final: the worker will not reopen it or append
    // to it, so when we post into one it opens a successor, puts the message
    // there and answers with `conversation_rotated` plus the new id and session
    // token. Move across — the chat socket only accepts a token minted for the
    // room it joins, so without this the reply would arrive in a conversation
    // nobody is listening to. Purely a follow-the-server step: the rule is
    // enforced server-side whether or not this runs.
    function adoptRotatedConversation(data, iframe, cfg) {
        if (!data || data.conversation_rotated !== true) return false;
        const nextConversationId = data.conversation_id;
        if (!nextConversationId || nextConversationId === conversationId) {
            return false;
        }

        console.log(
            "🔄 [ReplyCleverly] Conversation was closed; continuing in a new one:",
            nextConversationId,
        );
        if (data.session_token) {
            setSessionToken(data.session_token);
        }
        persistConversationId(nextConversationId);
        // The closed conversation's transcript stays on screen; only what we
        // send and listen to from here on belongs to the new conversation.
        lastMessageCreatedAt = null;

        clearPingInterval();
        try {
            if (socket && socket.readyState !== WebSocket.CLOSED) {
                socket.close();
            }
        } catch {
            /* ignore close errors */
        }
        socket = null;
        connectSocket(iframe, cfg);
        return true;
    }

    // ── Send typing indicator via WebSocket ───────────────────────────────────
    function sendTypingEvent(isTyping) {
        if (!socket || socket.readyState !== WebSocket.OPEN || !conversationId)
            return;

        socket.send(
            JSON.stringify({
                type: "typing",
                is_typing: isTyping,
            }),
        );
    }

    // ── Send a message via REST ───────────────────────────────────────────────
    async function sendMessage(payload, iframe, cfg) {
        const content =
            typeof payload === "string" ? payload : payload?.content || "";
        const clientMessageId = payload?.client_message_id || null;

        const ready = await ensureChatSession(iframe, cfg);
        if (!ready || !sessionToken || !conversationId) {
            console.warn("[ReplyCleverly] Chat session not ready.");
            postMessageError(
                iframe,
                clientMessageId,
                "Could not start chat session.",
            );
            return;
        }

        try {
            const url = `${API_BASE}/chat/${encodeURIComponent(conversationId)}/messages`;
            const urlObject = new URL(url);
            urlObject.searchParams.set("team_id", teamId);
            urlObject.searchParams.set("visitor_id", visitorId);
            console.log(
                "🔍 [ReplyCleverly] Sending message to:",
                urlObject.toString(),
            );
            const res = await fetch(urlObject.toString(), {
                method: "POST",
                headers: getAuthHeaders(),
                body: JSON.stringify({ content }),
            });

            if (!res.ok) {
                console.error(
                    "🔴 [ReplyCleverly] Message send failed:",
                    res.statusText,
                );
                const errBody = await res.json().catch(() => null);
                if (res.status === 401) {
                    handleInvalidSession(iframe, cfg);
                }
                postMessageError(
                    iframe,
                    clientMessageId,
                    errBody?.message || errBody?.error || "Failed to send message.",
                );
                return;
            }
            console.log(
                "🟢 [ReplyCleverly] Message sent successfully:",
                res.statusText,
            );
            const data = await res.json().catch(() => null);
            adoptRotatedConversation(data, iframe, cfg);
            const msg = parseRestMessage(data);
            console.log("📩 [ReplyCleverly] Message received:", msg);
            console.log("🆔 [ReplyCleverly] Client message ID:", clientMessageId);
            if (msg && clientMessageId) {
                postMessageConfirmed(iframe, clientMessageId, msg);
            }
        } catch (err) {
            console.error("[ReplyCleverly] Send message failed:", err);
            postMessageError(
                iframe,
                clientMessageId,
                "Failed to send message. Please try again.",
            );
        }
    }

    // ── Per-message like / dislike ───────────────────────────────────────────
    // The visitor rated one AI reply. `rating` is 1 (like), -1 (dislike) or 0
    // (they tapped the same thumb again, clearing it). Fire-and-report: the
    // iframe has already painted the new state, so a failure just rolls it back.
    async function sendMessageFeedback(payload, iframe) {
        const messageId = payload?.message_id;
        const rating = payload?.rating;
        if (!messageId || ![1, -1, 0].includes(rating)) return;
        if (!sessionToken || !conversationId) return;

        try {
            const res = await fetch(
                `${API_BASE}/widget/message-feedback?widget_token=${encodeURIComponent(widgetToken)}`,
                {
                    method: "POST",
                    headers: getAuthHeaders(),
                    body: JSON.stringify({ message_id: messageId, rating }),
                },
            );
            if (res.ok) return;
            console.warn(
                "[ReplyCleverly] Message feedback failed:",
                res.status,
                res.statusText,
            );
        } catch (err) {
            console.error("[ReplyCleverly] Message feedback failed:", err);
        }

        iframe.contentWindow?.postMessage(
            { type: "MESSAGE_FEEDBACK_FAILED", payload: { message_id: messageId } },
            FRAME_ORIGIN,
        );
    }

    function notifyAttachmentError(iframe, message, clientMessageId = null) {
        iframe.contentWindow?.postMessage(
            {
                type: "ATTACHMENT_ERROR",
                payload: {
                    client_message_id: clientMessageId,
                    message,
                },
            },
            FRAME_ORIGIN,
        );
    }

    // ── Send attachment via REST (multipart) ─────────────────────────────────
    async function sendAttachment(payload, iframe, cfg) {
        const { client_message_id: clientMessageId, file, content } = payload || {};
        if (!file) {
            notifyAttachmentError(iframe, "No file selected.", clientMessageId);
            return;
        }

        const attachCfg = getAttachmentConfig(cfg);
        if (!attachCfg.enabled) {
            notifyAttachmentError(
                iframe,
                "File attachments are disabled.",
                clientMessageId,
            );
            return;
        }

        if (file.size > attachCfg.maxFileSize) {
            const limitMb = (attachCfg.maxFileSize / 1048576).toFixed(1);
            notifyAttachmentError(
                iframe,
                `File exceeds the ${limitMb} MB limit.`,
                clientMessageId,
            );
            return;
        }

        if (
            attachCfg.allowedFileTypes.length > 0 &&
            !attachCfg.allowedFileTypes.includes(file.type)
        ) {
            notifyAttachmentError(
                iframe,
                "This file type is not allowed.",
                clientMessageId,
            );
            return;
        }

        const ready = await ensureChatSession(iframe, cfg);
        if (!ready) {
            notifyAttachmentError(
                iframe,
                "Could not start chat session.",
                clientMessageId,
            );
            return;
        }
        if (!sessionToken || !conversationId) {
            notifyAttachmentError(
                iframe,
                "Session expired. Please try again.",
                clientMessageId,
            );
            return;
        }

        const formData = new FormData();
        formData.append("file", file);
        if (content) formData.append("content", content);

        try {
            const url = `${API_BASE}/chat/${encodeURIComponent(conversationId)}/messages`;
            const urlObject = new URL(url);
            urlObject.searchParams.set("team_id", teamId);
            urlObject.searchParams.set("visitor_id", visitorId);
            const res = await fetch(urlObject.toString(), {
                method: "POST",
                headers: getAuthHeaders(null),
                body: formData,
            });

            if (!res.ok) {
                const errBody = await res.json().catch(() => null);
                if (res.status === 401) {
                    handleInvalidSession(iframe, cfg);
                }
                notifyAttachmentError(
                    iframe,
                    errBody?.message || errBody?.error || "Upload failed.",
                    clientMessageId,
                );
                return;
            }

            const data = await res.json().catch(() => null);
            adoptRotatedConversation(data, iframe, cfg);
            const msg = parseRestMessage(data);
            if (msg && clientMessageId) {
                postMessageConfirmed(iframe, clientMessageId, msg);
            }
        } catch (err) {
            console.error("[ReplyCleverly] Attachment upload failed:", err);
            notifyAttachmentError(
                iframe,
                "Upload failed. Please try again.",
                clientMessageId,
            );
        }
    }

    // ── SVG icons ────────────────────────────────────────────────────────────
    // Launcher icon keys mirror the wizard's Tabler icon options.
    const LAUNCHER_ICON_SVGS = {
        "ti-robot": `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
      <path d="M6 8a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2z"/>
      <path d="M12 2v4"/><path d="M9 12v.01"/><path d="M15 12v.01"/><path d="M5 10h-2"/><path d="M21 10h-2"/><path d="M9 16h6"/>
    </svg>`,
        "ti-headset": `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
      <path d="M4 14v-3a8 8 0 1 1 16 0v3"/>
      <path d="M18 19a2 2 0 0 1 -2 2h-2"/>
      <path d="M4 14a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-1a2 2 0 0 1 -2 -2z"/>
      <path d="M15 14a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-1a2 2 0 0 1 -2 -2z"/>
    </svg>`,
        "ti-sparkles": `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 3l1.9 5.7a1 1 0 0 0 .63 .63l5.7 1.9l-5.7 1.9a1 1 0 0 0 -.63 .63l-1.9 5.7l-1.9 -5.7a1 1 0 0 0 -.63 -.63l-5.7 -1.9l5.7 -1.9a1 1 0 0 0 .63 -.63z"/>
    </svg>`,
        "ti-message-circle-2": `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
      <path d="M3 20l1.3 -3.9a9 8 0 1 1 3.4 2.9z"/>
    </svg>`,
    };

    function iconChat() {
        const app = config ? getAppearanceConfig(config) : null;
        // An uploaded icon wins over the preset. The URL is already sanitized to
        // http(s) by getAppearanceConfig; escape quotes/angle brackets too since
        // it is interpolated into markup.
        if (app?.launcherIconUrl) {
            return `<img src="${escapeAttribute(app.launcherIconUrl)}" alt="" class="rc-launcher-img" />`;
        }
        const key = app ? app.launcherIcon : "";
        return (
            LAUNCHER_ICON_SVGS[key] ||
            `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2Z" fill="currentColor"/>
    </svg>`
        );
    }

    function iconClose() {
        return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" fill="currentColor"/>
    </svg>`;
    }

    // ── Public SDK — replaces the bare { token } object ──────────────────────
    function mountSDK() {
        window.ReplyCleverly = {
            token: widgetToken,
            run: runWidget,

            // Called by tenant after their user logs in
            setUser(user) {
                if (!conversationId) {
                    console.warn(
                        "[ReplyCleverly] setUser called before conversation started.",
                    );
                    return;
                }
                fetch(`${API_BASE}/widget/identify`, {
                    method: "POST",
                    headers: getAuthHeaders(),
                    body: JSON.stringify({ conversation_id: conversationId, ...user }),
                });
            },

            // Programmatic open/close
            open() {
                if (!isOpen) {
                    const btn = document.getElementById("reply-cleverly-btn");
                    const iframe = document.getElementById("reply-cleverly-iframe");
                    toggleWidget(btn, iframe);
                }
            },
            close() {
                const btn = document.getElementById("reply-cleverly-btn");
                const iframe = document.getElementById("reply-cleverly-iframe");
                closeWidget(btn, iframe);
            },

            // Pre-fill a message in the input
            sendMessage(text) {
                const iframe = document.getElementById("reply-cleverly-iframe");
                iframe?.contentWindow?.postMessage(
                    {
                        type: "PREFILL_MESSAGE",
                        payload: { text },
                    },
                    FRAME_ORIGIN,
                );
            },

            // Clean removal
            destroy() {
                clearPingInterval();
                document.getElementById("reply-cleverly-btn")?.remove();
                document.getElementById("reply-cleverly-iframe")?.remove();
                document.getElementById("reply-cleverly-styles")?.remove();
                socket?.close();
                window.ReplyCleverly = { token: widgetToken, run: runWidget };
            },
        };
    }

    // ── Boot ──────────────────────────────────────────────────────────────────
    async function boot() {
        if (!widgetToken) return;
        sessionToken = getSessionToken();
        try {
            config = await fetchConfig();
            if (!config.is_widget_enabled) {
                console.warn("[ReplyCleverly] Widget is not enabled.");
                return;
            }

            if (config.session_token) {
                setSessionToken(config.session_token);
            }

            if (config.conversation_id) {
                persistConversationId(config.conversation_id);
            }

            if (!isDomainAllowed(config.allowed_domains)) {
                console.warn(
                    "[ReplyCleverly] Domain not allowed:",
                    window.location.hostname,
                );
                return;
            }

            initialScreen = await determineInitialScreen(config);

            injectStyles(config);
            const btn = renderButton(config);
            const iframe = renderIframe(config);

            listenToIframe(iframe, config);
            mountSDK(config);
            void syncAvailability(iframe);

            btn.addEventListener("click", () => toggleWidget(btn, iframe));

            window
                .matchMedia(MOBILE_BREAKPOINT)
                .addEventListener("change", () => syncBubbleButton(btn, isOpen));
        } catch (err) {
            console.error("[ReplyCleverly] Boot failed:", err.message);
        }
    }
})();