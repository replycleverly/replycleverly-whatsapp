"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { reviews, reviewSources } from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { requireActionPermission } from "@/lib/access/route-guard";
import { logAudit } from "@/lib/audit/log";

import { after } from "next/server";

import {
  deleteVaultSecretByName,
  reviewSecretName,
} from "@/lib/integrations/vault";

import {
  persistReviewSourceCredentials,
  stripSecretsFromConfig,
} from "./credentials";
import { listGoogleLocations, type GoogleLocation } from "./google";
import {
  createNangoConnectSession,
  deleteNangoConnection,
  getNangoConnectionToken,
  googleReviewsProviderConfigKey,
  isNangoConfigured,
} from "./nango";
import { syncGoogleReviewsForTeam } from "./google-sync";
import {
  isLiveReviewSource,
  pushReplyToProvider,
  syncConnectedReviewSources,
} from "./sync";

export type ActionResult = { success: true } | { error: string };

type ReviewSource =
  | "GOOGLE"
  | "YELP"
  | "TRIPADVISOR"
  | "TRUSTPILOT"
  | "BOOKING"
  | "AIRBNB"
  | "FACEBOOK"
  | "CUSTOM"
  | "OTHER";

/**
 * Save a reply to a review. Reviews from live-integrated platforms (Google,
 * Trustpilot, Booking.com) are pushed to the platform first — if the push fails nothing is
 * recorded, so the inbox never claims a reply is live when it isn't. Other
 * sources record the reply locally only.
 */
export async function replyToReviewAction(
  reviewId: string,
  replyText: string,
): Promise<ActionResult> {
  const denied = await requireActionPermission("reviews.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const text = replyText?.trim();
  if (!text) return { error: "Reply cannot be empty." };

  const db = getDb();
  const [review] = await db
    .select({
      id: reviews.id,
      teamId: reviews.teamId,
      source: reviews.source,
      externalId: reviews.externalId,
      metadata: reviews.metadata,
    })
    .from(reviews)
    .where(and(eq(reviews.id, reviewId), eq(reviews.teamId, ctx.teamId)))
    .limit(1);
  if (!review) return { error: "Review not found." };

  if (isLiveReviewSource(review.source) && review.externalId) {
    try {
      const push = await pushReplyToProvider(review, text);
      if (!push.pushed && !push.fallbackLocal) return { error: push.reason };
    } catch (err) {
      console.error("[reviews] reply push failed:", err);
      return {
        error:
          "Could not post the reply to the review platform — check the connection and try again.",
      };
    }
  }

  await db
    .update(reviews)
    .set({
      replyText: text,
      replyStatus: "POSTED",
      replySource: "human",
      isReplied: true,
      repliedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(reviews.id, reviewId), eq(reviews.teamId, ctx.teamId)));

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

/** Manual "Sync now" — pull the latest reviews from every connected platform. */
export async function syncReviewsAction(): Promise<
  { success: true; synced: number } | { error: string }
> {
  const denied = await requireActionPermission("reviews.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const result = await syncConnectedReviewSources(ctx.teamId, { force: true });
  revalidatePath("/dashboard/reviews");

  if (result.connected === 0) {
    return { error: "No review platform is connected." };
  }
  if (result.errors.length > 0) {
    return { error: result.errors.join(" ") };
  }
  return { success: true, synced: result.synced };
}

/**
 * Pick which Google business location to pull reviews from (shown when the
 * OAuth connection has access to more than one). Kicks off the first import.
 */
export async function selectGoogleLocationAction(
  locationName: string,
): Promise<ActionResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const db = getDb();
  const [source] = await db
    .select({ id: reviewSources.id, config: reviewSources.config })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, ctx.teamId),
        eq(reviewSources.source, "GOOGLE"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  if (!source) return { error: "Google is not connected." };

  const available = (
    source.config as { availableLocations?: Array<{ name?: string }> }
  )?.availableLocations;
  if (!available?.some((l) => l.name === locationName)) {
    return { error: "That location is not available on this connection." };
  }

  await db
    .update(reviewSources)
    .set({ externalAccountRef: locationName, updatedAt: new Date() })
    .where(eq(reviewSources.id, source.id));

  after(() => syncGoogleReviewsForTeam(ctx.teamId, { force: true }));

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

/* ── Google reviews connect (Nango-brokered OAuth) ────────────────────── */

export type StartGoogleConnectResult =
  | { ok: true; token: string }
  | { ok: false; error: string };

/**
 * Step 1: mint a Nango Connect session token for the browser to open the
 * Google Business Profile OAuth flow. The team id is carried on the Nango
 * connection so later steps can attribute it back to this tenant.
 */
export async function startGoogleReviewsConnectAction(): Promise<StartGoogleConnectResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return { ok: false, error: denied.error };

  const ctx = await resolveActiveContext();
  if (!ctx) return { ok: false, error: "Not authorized." };
  if (!isNangoConfigured()) {
    return { ok: false, error: "Google reviews integration is not configured." };
  }

  try {
    const { token } = await createNangoConnectSession({
      teamId: ctx.teamId,
      providerConfigKey: googleReviewsProviderConfigKey(),
    });
    return { ok: true, token };
  } catch (err) {
    console.error("[reviews] Google Nango connect session failed:", err);
    return { ok: false, error: "Could not start the Google connection." };
  }
}

export type GoogleLocationsResult =
  | { ok: true; locations: GoogleLocation[] }
  | { ok: false; error: string };

/**
 * Step 2: after OAuth completes, list the Business Profile locations the
 * connection can access, using a fresh Nango-minted access token. The Nango
 * connection must belong to the active team.
 */
export async function listGoogleReviewLocationsAction(
  nangoConnectionId: string,
): Promise<GoogleLocationsResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return { ok: false, error: denied.error };

  const ctx = await resolveActiveContext();
  if (!ctx) return { ok: false, error: "Not authorized." };

  const providerConfigKey = googleReviewsProviderConfigKey();
  const token = await getNangoConnectionToken(
    providerConfigKey,
    nangoConnectionId,
  );
  if (!token) {
    return { ok: false, error: "Google connection was not found. Try again." };
  }
  if (token.teamId && token.teamId !== ctx.teamId) {
    return {
      ok: false,
      error: "This Google connection belongs to another team.",
    };
  }

  try {
    const locations = await listGoogleLocations(token.accessToken);
    if (locations.length === 0) {
      return {
        ok: false,
        error: "No Business Profile locations found on that Google account.",
      };
    }
    return { ok: true, locations };
  } catch (err) {
    console.error("[reviews] Google location listing failed:", err);
    return { ok: false, error: "Could not list your Google locations." };
  }
}

/**
 * Step 3: persist the Google review source for the chosen location and start
 * the first import. The Nango connection id + provider key live in `config`
 * (they are not secrets); no Google token is ever stored by the dashboard.
 */
export async function finalizeGoogleReviewsConnectAction(input: {
  nangoConnectionId: string;
  locationName: string;
}): Promise<ActionResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const providerConfigKey = googleReviewsProviderConfigKey();
  const token = await getNangoConnectionToken(
    providerConfigKey,
    input.nangoConnectionId,
  );
  if (!token) return { error: "Google connection was not found. Try again." };
  if (token.teamId && token.teamId !== ctx.teamId) {
    return { error: "This Google connection belongs to another team." };
  }

  // Re-list server-side so the chosen location is validated authoritatively and
  // the picker (for changing location later) has the full set to show.
  let locations: GoogleLocation[];
  try {
    locations = await listGoogleLocations(token.accessToken);
  } catch (err) {
    console.error("[reviews] Google location listing failed:", err);
    return { error: "Could not verify your Google location." };
  }
  if (!locations.some((l) => l.name === input.locationName)) {
    return { error: "That location is not available on this connection." };
  }

  const db = getDb();
  const config = {
    nangoConnectionId: input.nangoConnectionId,
    nangoProviderConfigKey: providerConfigKey,
    availableLocations: locations,
  };

  const [existing] = await db
    .select({ id: reviewSources.id })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, ctx.teamId),
        eq(reviewSources.source, "GOOGLE"),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .update(reviewSources)
      .set({
        isConnected: true,
        externalAccountRef: input.locationName,
        config,
        credentials: {},
        updatedAt: new Date(),
      })
      .where(eq(reviewSources.id, existing.id));
  } else {
    await db.insert(reviewSources).values({
      teamId: ctx.teamId,
      source: "GOOGLE",
      isConnected: true,
      externalAccountRef: input.locationName,
      config,
    });
  }

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.agentId,
    action: "integration.review_source.connected",
    label: "Review source connected",
    category: "Integrations",
    detail: "GOOGLE",
  });

  after(() => syncGoogleReviewsForTeam(ctx.teamId, { force: true }));

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

/**
 * Connect / update a review source for the team. The actual ingestion
 * (pulling reviews via the provider API) is added later; this stores the
 * connection + external account reference.
 */
export async function connectReviewSourceAction(input: {
  source: ReviewSource;
  externalAccountRef?: string | null;
  config?: Record<string, unknown>;
  /** Provider tokens — stored in Supabase Vault, never on the row. */
  credentials?: Record<string, string>;
}): Promise<ActionResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const db = getDb();
  const [existing] = await db
    .select({ id: reviewSources.id })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, ctx.teamId),
        eq(reviewSources.source, input.source),
      ),
    )
    .limit(1);

  // Tokens go to Vault, never into config — strip secret-looking keys.
  const config = stripSecretsFromConfig(input.config);

  let sourceId: string;
  if (existing) {
    sourceId = existing.id;
    await db
      .update(reviewSources)
      .set({
        isConnected: true,
        externalAccountRef: input.externalAccountRef ?? null,
        config,
        updatedAt: new Date(),
      })
      .where(eq(reviewSources.id, existing.id));
  } else {
    const [created] = await db
      .insert(reviewSources)
      .values({
        teamId: ctx.teamId,
        source: input.source,
        isConnected: true,
        externalAccountRef: input.externalAccountRef ?? null,
        config,
      })
      .returning({ id: reviewSources.id });
    if (!created) return { error: "Failed to connect the review source." };
    sourceId = created.id;
  }

  const masked = await persistReviewSourceCredentials(
    ctx.teamId,
    sourceId,
    input.credentials,
  );
  if (masked) {
    await db
      .update(reviewSources)
      .set({ credentials: masked, updatedAt: new Date() })
      .where(eq(reviewSources.id, sourceId));
  }

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.agentId,
    action: "integration.review_source.connected",
    label: "Review source connected",
    category: "Integrations",
    detail: input.source,
  });

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

export async function disconnectReviewSourceAction(
  source: ReviewSource,
): Promise<ActionResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  const disconnected = await db
    .update(reviewSources)
    .set({
      isConnected: false,
      externalAccountRef: null,
      credentials: {},
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reviewSources.teamId, ctx.teamId),
        eq(reviewSources.source, source),
      ),
    )
    .returning({
      id: reviewSources.id,
      source: reviewSources.source,
      config: reviewSources.config,
    });

  // Tokens must not outlive the connection.
  for (const row of disconnected) {
    await deleteVaultSecretByName(reviewSecretName(ctx.teamId, row.id));

    // Google's OAuth lives in Nango, not Vault — tear the connection down too.
    if (row.source === "GOOGLE") {
      const cfg = row.config as {
        nangoConnectionId?: string;
        nangoProviderConfigKey?: string;
      } | null;
      if (cfg?.nangoConnectionId) {
        await deleteNangoConnection(
          cfg.nangoProviderConfigKey ?? googleReviewsProviderConfigKey(),
          cfg.nangoConnectionId,
        );
      }
    }
  }

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.agentId,
    action: "integration.review_source.disconnected",
    label: "Review source disconnected",
    category: "Integrations",
    detail: source,
  });

  revalidatePath("/dashboard/reviews");
  return { success: true };
}
