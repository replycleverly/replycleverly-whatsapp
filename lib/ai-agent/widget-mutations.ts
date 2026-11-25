import "server-only";

import { revalidatePath } from "next/cache";
import { asc, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { chatbotScripts } from "@/lib/db/schema";
import type { WhiteLabelConfig } from "@/lib/db/schema";
import { isWhitelabelActiveForOrg } from "@/lib/plans/whitelabel";
import {
  relativizeStoredImageRef,
  resolveStoredImageUrl,
  uploadR2Object,
} from "@/lib/storage/r2";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { aiAgentWidgetSaveSchema } from "./schemas";
import type { AiAgentCreateWidgetResult, AiAgentSaveResult } from "./types";
import { purgeWidgetConfigCache } from "./widget-cache";
import { DEFAULT_WHITE_LABEL, readWhiteLabelConfig } from "./white-label";

const AI_AGENT_PATH = "/dashboard/ai-agent";

const ALLOWED_AVATAR_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/svg+xml",
]);
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

type DbClient = ReturnType<typeof getDb>;

/**
 * Resolve the team's widget embed row (chatbot_scripts), creating a default
 * one (with a fresh widget token) when the team has none yet. The script row
 * is the single home of widget rendering config for the dashboard AND the
 * widget worker.
 */
export async function getOrCreateTeamScript(
  db: DbClient,
  teamId: string,
): Promise<{
  id: string;
  /** Needed by every caller to purge the worker's KV config cache after a write. */
  widgetToken: string;
  appearance: unknown;
  whiteLabel: unknown;
  isActive: boolean;
  adminBlocked: boolean;
} | null> {
  // Resolve regardless of is_active — a team has exactly one row and a disabled
  // widget must still resolve (else a second "Default" insert hits the unique
  // (team_id, name) index).
  const [existing] = await db
    .select({
      id: chatbotScripts.id,
      widgetToken: chatbotScripts.widgetToken,
      appearance: chatbotScripts.appearance,
      whiteLabel: chatbotScripts.whiteLabel,
      isActive: chatbotScripts.isActive,
      adminBlocked: chatbotScripts.adminBlocked,
    })
    .from(chatbotScripts)
    .where(eq(chatbotScripts.teamId, teamId))
    .orderBy(asc(chatbotScripts.createdAt))
    .limit(1);
  if (existing) {
    return existing;
  }

  const widgetToken = `widget_${crypto.randomUUID().replace(/-/g, "")}`;
  const [created] = await db
    .insert(chatbotScripts)
    .values({ teamId, name: "Default", widgetToken })
    .returning({
      id: chatbotScripts.id,
      widgetToken: chatbotScripts.widgetToken,
      appearance: chatbotScripts.appearance,
      whiteLabel: chatbotScripts.whiteLabel,
      isActive: chatbotScripts.isActive,
      adminBlocked: chatbotScripts.adminBlocked,
    });
  return created ?? null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * When the web widget is blocked by a platform admin or disabled by the tenant,
 * its widget-specific config (appearance) is read-only. Returns a user-facing
 * error message to abort a mutation, or null when edits are allowed.
 */
function widgetLockError(script: {
  isActive: boolean;
  adminBlocked: boolean;
}): string | null {
  if (script.adminBlocked) {
    return "This widget has been blocked by an administrator. Please contact support.";
  }
  if (!script.isActive) {
    return "This web widget is disabled. Re-enable it in Deployment to edit its appearance.";
  }
  return null;
}

/**
 * Create the team's web widget (chatbot_scripts row + widget token) when it has
 * none, and return its token and id. Idempotent: a team that already has one
 * gets the existing row back. Teams added after onboarding start without it
 * (lib/business/actions.ts), so the Deployment step offers this.
 */
export async function createAiAgentWidget(
  teamId: string,
): Promise<AiAgentCreateWidgetResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const script = await getOrCreateTeamScript(getDb(), teamId);
  if (!script) {
    return { error: "Failed to create the widget for this business." };
  }

  revalidatePath(AI_AGENT_PATH);
  return { widgetToken: script.widgetToken, widgetId: script.id };
}

/**
 * Enable or disable the team's web widget (chatbot_scripts.is_active) — the
 * tenant-facing switch surfaced in the Deployment step. A disabled widget stops
 * serving (the worker returns is_widget_enabled=false) and its appearance
 * becomes read-only. An admin-blocked widget cannot be toggled by the tenant.
 */
export async function setAiAgentWidgetActive(
  teamId: string,
  active: boolean,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const db = getDb();
  const script = await getOrCreateTeamScript(db, teamId);
  if (!script) {
    return { error: "Failed to resolve the widget config for this business." };
  }
  if (script.adminBlocked) {
    return {
      error:
        "This widget has been blocked by an administrator and can't be changed.",
    };
  }

  await db
    .update(chatbotScripts)
    .set({ isActive: active, updatedAt: new Date() })
    .where(eq(chatbotScripts.id, script.id));

  await purgeWidgetConfigCache(script.widgetToken);
  revalidatePath(AI_AGENT_PATH);
  return { success: active ? "Web widget enabled." : "Web widget disabled." };
}

/**
 * Persists the proprietary chat widget appearance — INCLUDING the persona name
 * ("Agent Display Name", stored as appearance.agentDisplayName) — into
 * chatbot_scripts.appearance (the widget embed registry). The embeddable widget
 * reads the appearance keyed by its widget token at runtime; the company name
 * always comes from teams.name.
 */
export async function saveAiAgentWidgetSettings(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = aiAgentWidgetSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const db = getDb();
  const script = await getOrCreateTeamScript(db, teamId);
  if (!script) {
    return { error: "Failed to resolve the widget config for this business." };
  }

  // A disabled or admin-blocked web widget is read-only: block appearance
  // edits server-side (the wizard also skips this save when locked).
  const lockError = widgetLockError(script);
  if (lockError) {
    return { error: lockError };
  }

  const existingAppearance = asRecord(script.appearance);

  // Additive Appearance fields — only write keys that were provided so we never
  // clobber previously-saved values when a caller omits them.
  const additive: Record<string, unknown> = {};
  const d = parsed.data;
  if (d.messageFeedbackEnabled !== undefined)
    additive.messageFeedbackEnabled = d.messageFeedbackEnabled;
  if (d.avatarIcon !== undefined) additive.avatarIcon = d.avatarIcon;
  if (d.chatScreenEnabled !== undefined)
    additive.chatScreenEnabled = d.chatScreenEnabled;
  if (d.greetingMessage !== undefined)
    additive.greetingMessage = d.greetingMessage;
  if (d.starterQuestions !== undefined)
    additive.starterQuestions = d.starterQuestions;
  if (d.welcomeBannerEnabled !== undefined)
    additive.welcomeBannerEnabled = d.welcomeBannerEnabled;
  if (d.welcomeTitle !== undefined) additive.welcomeTitle = d.welcomeTitle;
  if (d.welcomeSubtitle !== undefined)
    additive.welcomeSubtitle = d.welcomeSubtitle;
  if (d.welcomeDelaySeconds !== undefined)
    additive.welcomeDelaySeconds = d.welcomeDelaySeconds;
  if (d.notificationSound !== undefined)
    additive.notificationSound = d.notificationSound;
  if (d.logoUrl !== undefined) additive.logoUrl = d.logoUrl;
  if (d.primaryColor !== undefined) additive.primaryColor = d.primaryColor;
  if (d.headerTextColor !== undefined)
    additive.headerTextColor = d.headerTextColor;
  if (d.iconBgColor !== undefined) additive.iconBgColor = d.iconBgColor;
  if (d.launcherIconColor !== undefined)
    additive.launcherIconColor = d.launcherIconColor;
  if (d.fontFamily !== undefined) additive.fontFamily = d.fontFamily;
  if (d.chatBackgroundColor !== undefined)
    additive.chatBackgroundColor = d.chatBackgroundColor;
  // Writing the merged card colours retires the four keys they replaced — the
  // legacy keys are dropped below so a stale value can never win over the new
  // one on the next read (see readWidgetConfig's legacy fallback).
  if (d.cardColor !== undefined) additive.cardColor = d.cardColor;
  if (d.cardTextColor !== undefined) additive.cardTextColor = d.cardTextColor;
  if (d.theme !== undefined) additive.theme = d.theme;
  if (d.launcherShape !== undefined) additive.launcherShape = d.launcherShape;
  if (d.launcherIcon !== undefined) additive.launcherIcon = d.launcherIcon;
  // Custom launcher icon: the wizard round-trips the resolved (absolute) URL for
  // its preview; store it back host-independent, keeping the ?v= cache-buster.
  // null clears it (a preset icon was picked instead).
  if (d.launcherIconUrl !== undefined)
    additive.launcherIconUrl = relativizeStoredImageRef(d.launcherIconUrl);

  // White-label footer config lives in its own column (white_label), not in
  // the appearance blob. enabled/brandName/logoUrl require the org-level
  // whitelabel entitlement — without it the badge is forced ON and branding
  // edits are ignored (the UI locks these fields; this guards the action).
  // The disclaimer is not gated.
  const existingWhiteLabel = readWhiteLabelConfig(script.whiteLabel);
  const whitelabelActive = await isWhitelabelActiveForOrg(teamScope.orgId);
  const nextWhiteLabel: WhiteLabelConfig = {
    ...(whitelabelActive
      ? {
          enabled: d.poweredByEnabled ?? existingWhiteLabel.enabled,
          brandName:
            d.poweredByName !== undefined
              ? d.poweredByName.trim() || DEFAULT_WHITE_LABEL.brandName
              : existingWhiteLabel.brandName,
          logoUrl:
            d.poweredByLogoUrl !== undefined
              ? d.poweredByLogoUrl
              : existingWhiteLabel.logoUrl,
        }
      : {
          enabled: true,
          brandName: existingWhiteLabel.brandName,
          logoUrl: existingWhiteLabel.logoUrl,
        }),
    disclaimer: d.disclaimer ?? existingWhiteLabel.disclaimer,
  };

  const nextAppearance: Record<string, unknown> = {
    ...existingAppearance,
    // The AI persona name ("Agent Display Name") lives here — the single home of
    // widget rendering config, read by both the dashboard and the widget worker.
    agentDisplayName: parsed.data.agentDisplayName,
    widgetHeaderName: parsed.data.widgetHeaderName,
    widgetTagline: parsed.data.widgetTagline,
    widgetColor: parsed.data.widgetColor,
    bubblePosition: parsed.data.bubblePosition,
    replyTime: parsed.data.replyTime,
    // The wizard round-trips the resolved (absolute) avatar URL for its preview;
    // store it back host-independent (relative, keeping the ?v= cache-buster).
    // Null when the avatar was removed.
    avatarUrl: relativizeStoredImageRef(parsed.data.avatarUrl),
    displayFilePicker: parsed.data.displayFilePicker,
    displayEmojiPicker: parsed.data.displayEmojiPicker,
    allowEndConversation: parsed.data.allowEndConversation,
    welcomeMessage: parsed.data.welcomeMessage ?? "",
    ...additive,
  };

  // Retired by cardColor / cardTextColor (see above).
  if (additive.cardColor !== undefined) {
    delete nextAppearance.botBubbleColor;
    delete nextAppearance.welcomeBannerColor;
  }
  if (additive.cardTextColor !== undefined) {
    delete nextAppearance.bodyTextColor;
    delete nextAppearance.welcomeBannerTextColor;
  }

  const updated = await db
    .update(chatbotScripts)
    .set({
      appearance: nextAppearance,
      whiteLabel: nextWhiteLabel,
      // Allowed domains live in their own column (the widget worker reads it to
      // decide which sites may open a session). Only written when the caller
      // provided the field; an empty array is a real value — it clears the
      // restriction — so `undefined` is the only "leave as-is".
      ...(d.allowedDomains !== undefined
        ? { allowedDomains: d.allowedDomains }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(chatbotScripts.id, script.id))
    .returning({ id: chatbotScripts.id });

  if (updated.length === 0) {
    return { error: "Failed to save chat widget appearance." };
  }

  await purgeWidgetConfigCache(script.widgetToken);
  revalidatePath(AI_AGENT_PATH);
  return { success: "Chat widget appearance saved." };
}

/**
 * Shared upload for the widget's appearance images. Each target owns a distinct
 * R2 object key and a distinct `appearance` field — the launcher icon must NOT
 * share the avatar's key, or uploading one silently replaces the other's image.
 */
async function uploadWidgetAppearanceImage(
  teamId: string,
  file: unknown,
  target: {
    /** Fixed per-team object key — re-uploads overwrite the same object. */
    objectKey: string;
    /** Key inside chatbot_scripts.appearance that stores the relative path. */
    appearanceField: "avatarUrl" | "launcherIconUrl";
    label: string;
  },
): Promise<
  { error: string; denied?: boolean } | { storedPath: string; url: string | null }
> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  if (!(file instanceof File) || file.size === 0) {
    return { error: `Select ${target.label} to upload.` };
  }
  if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
    return { error: "Image must be a PNG, JPEG, WebP, or SVG image." };
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return { error: "Image must be 2 MB or smaller." };
  }

  const buffer = await file.arrayBuffer();
  const uploadResult = await uploadR2Object(target.objectKey, buffer, file.type);
  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  // The object key is reused across re-uploads, so append a `?v=` cache-buster
  // to the STORED path — browsers/CDN would otherwise keep serving the replaced
  // image. Stored host-independent (relative) so the public host can change via
  // env without rewriting the DB.
  const storedPath = `${target.objectKey}?v=${Date.now()}`;

  const db = getDb();
  const script = await getOrCreateTeamScript(db, teamId);
  if (script) {
    const lockError = widgetLockError(script);
    if (lockError) {
      return { error: lockError };
    }
    await db
      .update(chatbotScripts)
      .set({
        appearance: {
          ...asRecord(script.appearance),
          [target.appearanceField]: storedPath,
        },
        updatedAt: new Date(),
      })
      .where(eq(chatbotScripts.id, script.id));
  }

  // `script` is null when the row could not be resolved — nothing was written,
  // so there is nothing to purge (purgeWidgetConfigCache also no-ops on null).
  await purgeWidgetConfigCache(script?.widgetToken);
  revalidatePath(AI_AGENT_PATH);
  // Return the resolved absolute URL for immediate <img> preview in the wizard.
  return { storedPath, url: resolveStoredImageUrl(storedPath) };
}

export async function uploadAiAgentWidgetAvatar(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { avatarUrl?: string | null }> {
  const result = await uploadWidgetAppearanceImage(
    teamId,
    formData.get("avatar"),
    {
      objectKey: `widget/${teamId}/avatar`,
      appearanceField: "avatarUrl",
      label: "an avatar image",
    },
  );
  if ("error" in result) return { error: result.error, denied: result.denied };
  return { success: "Channel avatar uploaded.", avatarUrl: result.url };
}

/**
 * Custom launcher icon (Appearance step → Widget Launcher Icon → Custom). Its
 * own object key, so it never overwrites the channel avatar.
 */
export async function uploadAiAgentWidgetLauncherIcon(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { launcherIconUrl?: string | null }> {
  const result = await uploadWidgetAppearanceImage(
    teamId,
    formData.get("icon"),
    {
      objectKey: `widget/${teamId}/launcher-icon`,
      appearanceField: "launcherIconUrl",
      label: "a launcher icon image",
    },
  );
  if ("error" in result) return { error: result.error, denied: result.denied };
  return { success: "Launcher icon uploaded.", launcherIconUrl: result.url };
}
