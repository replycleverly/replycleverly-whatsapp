import "server-only";

import {
  deriveMetaChannelCredentials,
  listMetaTargets,
  subscribeMetaTargetPage,
} from "./meta-oauth";
import {
  deriveInstagramChannelCredentials,
  listInstagramTargets,
  subscribeInstagramAccount,
} from "./instagram-oauth";
import type { NangoConnectionToken } from "./nango";
import {
  deriveThreadsChannelCredentials,
  listThreadsTargets,
} from "./threads-oauth";
import {
  deriveTikTokChannelCredentials,
  listTikTokTargets,
} from "./tiktok-oauth";
import {
  deriveTwitterChannelCredentials,
  listTwitterTargets,
} from "./twitter-oauth";
import {
  deriveYouTubeChannelCredentials,
  listYouTubeTargets,
} from "./youtube-oauth";

/**
 * Per-channel bridge from a Nango OAuth token to what the chat worker needs:
 * the connectable targets (for the picker) and the Vault credentials for one of
 * them. A Facebook (Messenger) grant fans out to Pages with their own page
 * tokens; an Instagram grant (Instagram Login), a Threads grant and a TikTok
 * grant are each a single account; a YouTube grant fans out to the channels the
 * Google identity manages.
 */

export type OAuthTarget = { externalId: string; name: string };

export async function listOAuthTargets(
  channel: string,
  token: NangoConnectionToken,
): Promise<OAuthTarget[]> {
  if (channel === "tiktok") return listTikTokTargets(token);
  if (channel === "threads") return listThreadsTargets(token);
  if (channel === "twitter") return listTwitterTargets(token);
  if (channel === "youtube") return listYouTubeTargets(token);
  if (channel === "instagram") return listInstagramTargets(token);
  const targets = await listMetaTargets(channel, token.accessToken);
  // Never let page tokens travel further than this module.
  return targets.map((t) => ({ externalId: t.externalId, name: t.name }));
}

export async function deriveOAuthChannelCredentials(
  channel: string,
  token: NangoConnectionToken,
  externalId: string,
): Promise<{ externalId: string; credentials: Record<string, string> } | null> {
  if (channel === "tiktok") {
    return deriveTikTokChannelCredentials(token, externalId);
  }
  if (channel === "threads") {
    return deriveThreadsChannelCredentials(token, externalId);
  }
  if (channel === "twitter") {
    return deriveTwitterChannelCredentials(token, externalId);
  }
  if (channel === "youtube") {
    return deriveYouTubeChannelCredentials(token, externalId);
  }
  if (channel === "instagram") {
    return deriveInstagramChannelCredentials(token, externalId);
  }
  return deriveMetaChannelCredentials(channel, token.accessToken, externalId);
}

/**
 * Turn on webhook delivery for a target before it's saved, so a connection that
 * exists is one that receives. Meta subscribes our app to the Page; TikTok's
 * webhooks are configured once on the platform app (no per-account step), and
 * Threads and YouTube have no webhook step yet (connect flow only).
 * Throws when the provider refuses.
 */
export async function activateOAuthTarget(
  channel: string,
  token: NangoConnectionToken,
  externalId: string,
): Promise<void> {
  if (channel === "facebook") {
    await subscribeMetaTargetPage(channel, token.accessToken, externalId);
  }
  if (channel === "instagram") {
    await subscribeInstagramAccount(token.accessToken);
  }
}

/** Empty-picker message, phrased for what the channel's login grants. */
export function noOAuthTargetsMessage(channel: string): string {
  if (channel === "tiktok") {
    return "That TikTok login didn't return a business account. Sign in with a TikTok Business Account and try again.";
  }
  if (channel === "threads") {
    return "That Threads login didn't return an account. Sign in with the Threads account you want to connect and try again.";
  }
  if (channel === "twitter") {
    return "That X login didn't return an account. Sign in with the X account you want to connect and try again.";
  }
  if (channel === "youtube") {
    return "That Google login didn't return a YouTube channel. Sign in with the Google account that owns the channel (for a brand account, choose it when Google asks) and try again.";
  }
  if (channel === "instagram") {
    return "That Instagram login didn't return a professional account. In Instagram, open Settings → Account type and tools → Switch to professional account (Business), then connect again.";
  }
  if (channel === "facebook") {
    return "No Facebook Pages were shared with ReplyCleverly. Connect again, choose \"Edit access\", and tick the Page you want to connect.";
  }
  return "No pages or accounts were found for that login. Grant access to a Page and try again.";
}
