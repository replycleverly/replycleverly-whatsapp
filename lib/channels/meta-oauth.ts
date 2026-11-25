import "server-only";

/**
 * Meta (Graph API) token derivation for the Nango Auth-only flow.
 *
 * Nango's Meta OAuth yields a USER access token. The chat worker's Instagram /
 * Messenger senders need a PAGE access token (`pageAccessToken`) and route
 * inbound by the page / IG-business-account id (`external_id`). This module
 * bridges the two: given the user token, it lists the connectable targets and
 * derives the exact `{ externalId, credentials }` shape we mirror into Vault.
 *
 * Page access tokens minted from a long-lived user token are themselves
 * long-lived, so the mirrored Vault value stays valid until Nango refreshes the
 * underlying user token (which re-triggers derivation via the webhook).
 */

const DEFAULT_GRAPH_VERSION = "v21.0";

export function metaGraphVersion(): string {
  return process.env.META_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
}

/** A connectable Meta target (one Facebook Page, optionally IG-linked). */
export type MetaTarget = {
  /** channel_connections.external_id — the routing key for inbound messages. */
  externalId: string;
  /** Human label for the picker (page name / IG username). */
  name: string;
  /** Page access token to mirror into Vault as `pageAccessToken`. */
  pageAccessToken: string;
  /** The Facebook Page behind the target (the IG account's linked Page for instagram). */
  pageId: string;
};

type GraphPage = {
  id?: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id?: string; username?: string } | null;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function fetchAllPages(userAccessToken: string): Promise<GraphPage[]> {
  const version = metaGraphVersion();
  const fields =
    "id,name,access_token,instagram_business_account{id,username}";
  const out: GraphPage[] = [];
  let url:
    | string
    | null = `https://graph.facebook.com/${version}/me/accounts?fields=${encodeURIComponent(
    fields,
  )}&limit=100&access_token=${encodeURIComponent(userAccessToken)}`;

  // Follow cursor pagination, bounded so a misbehaving response can't loop.
  for (let guard = 0; url && guard < 20; guard++) {
    const res: Response = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Meta /me/accounts failed (${res.status}): ${detail.slice(0, 300)}`,
      );
    }
    const json: unknown = await res.json();
    if (!isRecord(json)) break;
    const data = Array.isArray(json.data) ? json.data : [];
    for (const item of data) if (isRecord(item)) out.push(item as GraphPage);
    const paging = isRecord(json.paging) ? json.paging : null;
    url = paging && typeof paging.next === "string" ? paging.next : null;
  }
  return out;
}

/**
 * Map a Graph page to the target for a given channel. For instagram the
 * routing key is the linked IG business account id (that's what inbound IG
 * webhooks address and what the worker looks up); for facebook it's the page
 * id. Pages without the required id are skipped.
 */
function toTarget(channel: string, page: GraphPage): MetaTarget | null {
  const pageAccessToken = page.access_token;
  if (!pageAccessToken) return null;

  if (!page.id) return null;
  if (channel === "instagram") {
    const ig = page.instagram_business_account;
    if (!ig?.id) return null;
    return {
      externalId: ig.id,
      name: ig.username ? `@${ig.username}` : page.name || ig.id,
      pageAccessToken,
      pageId: page.id,
    };
  }
  // facebook (Messenger)
  return {
    externalId: page.id,
    name: page.name || page.id,
    pageAccessToken,
    pageId: page.id,
  };
}

/**
 * List the pages / IG accounts a user token can connect for this channel.
 * Used to drive the page picker after OAuth completes.
 */
export async function listMetaTargets(
  channel: string,
  userAccessToken: string,
): Promise<MetaTarget[]> {
  const pages = await fetchAllPages(userAccessToken);
  const targets: MetaTarget[] = [];
  for (const page of pages) {
    const target = toTarget(channel, page);
    if (target) targets.push(target);
  }
  return targets;
}

/** The Vault credential shape the worker's Meta senders read. */
export type MetaChannelCredentials = {
  pageAccessToken: string;
  graphVersion?: string;
};

/**
 * Resolve the credentials to mirror into Vault for a specific target. Returns
 * null when the user token can no longer see that page/account (e.g. access
 * revoked) so callers can surface a re-connect prompt.
 */
export async function deriveMetaChannelCredentials(
  channel: string,
  userAccessToken: string,
  externalId: string,
): Promise<{ externalId: string; credentials: MetaChannelCredentials } | null> {
  const targets = await listMetaTargets(channel, userAccessToken);
  const match = targets.find((t) => t.externalId === externalId);
  if (!match) return null;
  const credentials: MetaChannelCredentials = {
    pageAccessToken: match.pageAccessToken,
  };
  if (process.env.META_GRAPH_VERSION?.trim()) {
    credentials.graphVersion = metaGraphVersion();
  }
  return { externalId: match.externalId, credentials };
}

/**
 * Page fields our app subscribes to. Always the SAME union for both channels:
 * `subscribed_apps` replaces the Page's field list on every call, so connecting
 * Instagram after Messenger with a narrower list would silently drop Messenger's
 * `feed` (Page comments). Events for a channel the business didn't connect are
 * ACKed and dropped by the chat worker (no owning connection).
 *   messages / messaging_postbacks — Messenger DMs, and Instagram DMs (which
 *     Meta only delivers once the linked Page is subscribed).
 *   feed — Facebook Page comments.
 * Instagram comments / mentions additionally need the Instagram topic's
 * `comments` + `mentions` fields enabled on the app's Webhooks product
 * (app-level, one-time — see lib/channels/README.md).
 */
const META_PAGE_SUBSCRIBED_FIELDS = "messages,messaging_postbacks,feed";

/**
 * Subscribe our Meta app to a connected target's Page, so its DMs and comments
 * are delivered to the chat worker. OAuth alone grants access but starts NO
 * webhook delivery — without this a connection looks healthy and receives
 * nothing. Idempotent. Throws when Meta refuses (typically a permission the
 * business didn't grant: pages_manage_metadata, pages_messaging, …).
 */
export async function subscribeMetaTargetPage(
  channel: string,
  userAccessToken: string,
  externalId: string,
): Promise<void> {
  const targets = await listMetaTargets(channel, userAccessToken);
  const match = targets.find((t) => t.externalId === externalId);
  if (!match) throw new Error("Meta target is no longer accessible.");

  const url = new URL(
    `https://graph.facebook.com/${metaGraphVersion()}/${encodeURIComponent(match.pageId)}/subscribed_apps`,
  );
  url.searchParams.set("subscribed_fields", META_PAGE_SUBSCRIBED_FIELDS);
  url.searchParams.set("access_token", match.pageAccessToken);
  const res = await fetch(url, { method: "POST", cache: "no-store" });
  const detail = await res.text().catch(() => "");
  let success = false;
  try {
    const json: unknown = JSON.parse(detail);
    success = isRecord(json) && json.success === true;
  } catch {
    success = false;
  }
  if (!res.ok || !success) {
    throw new Error(
      `Meta subscribed_apps failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
}

