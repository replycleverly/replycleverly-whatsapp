import "server-only";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { logAudit } from "@/lib/audit/log";
import { getDb, isDbConfigured } from "@/lib/db";
import { reviewSources, teams } from "@/lib/db/schema";
import { getReviewChannelEntry } from "@/lib/integrations/catalog";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  persistReviewSourceCredentials,
  stripSecretsFromConfig,
} from "./credentials";
import {
  deleteNangoConnection,
  googleReviewsProviderConfigKey,
} from "./nango";
import {
  channelConnectionSchema,
  reviewsConfigSchema,
} from "./reviews-config-schemas";

export type ReviewsConfigSaveResult =
  | { success: string }
  | { error: string; denied?: boolean };

/** Persist the whole ReviewsConfig into teams.reviewsConfig (per business). */
export async function saveReviewsConfig(
  teamId: string,
  input: unknown,
): Promise<ReviewsConfigSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = reviewsConfigSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) {
    return { error: scope.error, denied: true };
  }

  const db = getDb();
  const updated = await db
    .update(teams)
    .set({
      reviewsConfig: parsed.data,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, scope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save Customer Reviews settings." };
  }

  revalidatePath("/dashboard/customer-reviews");
  revalidatePath("/dashboard/reviews");
  return { success: "Customer Reviews settings saved successfully." };
}

/** Upsert a per-team review channel connection (intent + placeholder config). */
export async function saveChannelConnection(
  teamId: string,
  input: unknown,
): Promise<ReviewsConfigSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = channelConnectionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) {
    return { error: scope.error, denied: true };
  }

  // Connecting is gated by the catalog (is_enabled/availability) and by the
  // org's plan (plan_permission_key, resolved by getReviewChannelEntry);
  // disconnecting an existing source is always allowed.
  if (parsed.data.isConnected) {
    const entry = await getReviewChannelEntry(parsed.data.source);
    if (!entry) {
      return { error: "This review platform is not available." };
    }
    if (entry.availability !== "available") {
      return { error: "This review platform is coming soon." };
    }
    if (entry.locked) {
      return {
        error:
          "This review platform is not included in your plan. Upgrade to connect it.",
        denied: true,
      };
    }
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: reviewSources.id, config: reviewSources.config })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, teamId),
        eq(reviewSources.source, parsed.data.source),
      ),
    )
    .limit(1);

  // Tokens go to Vault, never into config — strip secret-looking keys.
  const mergedConfig = stripSecretsFromConfig({
    ...(existing && typeof existing.config === "object" && existing.config
      ? (existing.config as Record<string, unknown>)
      : {}),
    ...(parsed.data.config ?? {}),
  });

  let sourceId: string;
  if (existing) {
    sourceId = existing.id;
    await db
      .update(reviewSources)
      .set({
        isConnected: parsed.data.isConnected,
        externalAccountRef: parsed.data.externalAccountRef ?? null,
        config: mergedConfig,
        updatedAt: new Date(),
      })
      .where(eq(reviewSources.id, existing.id));
  } else {
    const [created] = await db
      .insert(reviewSources)
      .values({
        teamId,
        source: parsed.data.source,
        isConnected: parsed.data.isConnected,
        externalAccountRef: parsed.data.externalAccountRef ?? null,
        config: mergedConfig,
      })
      .returning({ id: reviewSources.id });
    if (!created) {
      return { error: "Failed to save the channel connection." };
    }
    sourceId = created.id;
  }

  // Vault the provided tokens (empty input leaves the saved secret alone) and
  // keep only the masked display map on the row.
  const masked = await persistReviewSourceCredentials(
    teamId,
    sourceId,
    parsed.data.credentials,
  );
  if (masked) {
    await db
      .update(reviewSources)
      .set({ credentials: masked, updatedAt: new Date() })
      .where(eq(reviewSources.id, sourceId));
  }

  // Google's OAuth lives in Nango, not Vault — tear the connection down when
  // disconnecting so a dead connection isn't left dangling in Nango.
  if (!parsed.data.isConnected && parsed.data.source === "GOOGLE") {
    const cfg = existing?.config as {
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

  const auth = await getDashboardAuthSession();
  await logAudit({
    teamId,
    orgId: auth?.orgId ?? null,
    actorId: auth?.agentId ?? null,
    actorName: auth?.displayName ?? null,
    action: parsed.data.isConnected
      ? "integration.channel.connected"
      : "integration.channel.disconnected",
    label: parsed.data.isConnected
      ? "Review channel connected"
      : "Review channel disconnected",
    category: "Integrations",
    detail: parsed.data.source,
  });

  revalidatePath("/dashboard/customer-reviews");
  revalidatePath("/dashboard/reviews");
  return {
    success: parsed.data.isConnected
      ? "Channel connected."
      : "Channel disconnected.",
  };
}
