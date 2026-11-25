import "server-only";

import { and, asc, eq, ne } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { integrationProviders } from "@/lib/db/integrations-schema";
import {
  DEFAULT_CHANNEL_AUTH,
  isChannelAuthMode,
  type ChannelAuthMode,
  type ChannelAuthSpec,
  type ChannelCredentialField,
  type ChannelSetupGuide,
  type ChatChannelSpec,
} from "@/lib/channels/catalog";
import {
  type ChannelAccessTier,
  type ChannelSource,
  type GatedReviewChannel,
  type ReviewChannelMeta,
} from "@/components/customer-reviews/constants";
import type {
  FeatureKey,
  FeatureMinPlans,
  PlanFeatures,
} from "@/lib/plans/entitlements";
import {
  fetchCurrentPlanFeatures,
  fetchPermissionGates,
  requirePlanPermission,
} from "@/lib/plans/features";
import { REVIEW_CHANNEL_SOURCES } from "@/lib/reviews/reviews-config-schemas";

/**
 * Data-driven integration catalog. The `integration_providers` table is the
 * ONLY source for the cards on Settings → Integrations (name, description,
 * category, plan gate, connect-dialog spec) — there is deliberately no static
 * fallback list, so what an operator sees is always what the table holds.
 *
 * Consequence: an unseeded or unreachable table renders an empty page rather
 * than a plausible-looking hardcoded one. That is the intended trade — a
 * silent divergence between code and catalog is worse than a visibly empty
 * section. Seed with drizzle/integration_providers_catalog.sql (+ the
 * follow-up files) or migrations/production-baseline/02_seed_reference_data.sql.
 */

export type IntegrationProviderView = {
  key: string;
  category: string;
  name: string;
  description: string;
  /**
   * plan_permissions.permission_code (or legacy PlanFeatures key) as stored.
   * Resolved server-side into `locked` / `minPlanLabel` below.
   */
  planPermissionKey: string | null;
  channelKey: string | null;
  connectSpec: ChatChannelSpec | null;
  availability: "available" | "unavailable" | "coming_soon";
  /** The channel has public comments the AI can answer (integration_providers.supports_comments). */
  supportsComments: boolean;
  /** Plan gate for the current org, resolved from planPermissionKey. */
  locked: boolean;
  /** Title-cased lowest plan that unlocks the card, "" when unlocked. */
  minPlanLabel: string;
};

type BaseProviderView = Omit<IntegrationProviderView, "locked" | "minPlanLabel">;

/* ───────────────────────── Plan gates ───────────────────────── */

type PlanGate = { locked: boolean; minPlanLabel: string };

const UNLOCKED: PlanGate = { locked: false, minPlanLabel: "" };

function titleCasePlan(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

/**
 * Resolve plan gates for a set of plan_permission_key values for the current
 * org. Layered lookup: a key that is a PlanFeatures entitlement resolves through it
 * (legacy values); anything else is treated as a plan_permissions code
 * (boolean codes, plus 'enabled_channels' where 'all' means enabled) and
 * resolved from the database. Unknown keys — and gate-read failures — resolve
 * to unlocked so a transient error never locks paying customers out.
 */
async function resolvePlanGates(
  keys: Array<string | null>,
): Promise<Map<string, PlanGate>> {
  const unique = [...new Set(keys.filter((k): k is string => Boolean(k)))];
  const map = new Map<string, PlanGate>();
  if (unique.length === 0) return map;

  let features: PlanFeatures | null = null;
  let minPlans: FeatureMinPlans = {};
  try {
    const plan = await fetchCurrentPlanFeatures();
    features = plan.features;
    minPlans = plan.minPlans;
  } catch (error) {
    console.error("[integrations] plan features read failed for gates", error);
  }

  const codes = unique.filter((k) => !(features && k in features));
  const gates = await fetchPermissionGates(codes);

  for (const key of unique) {
    if (features && key in features) {
      if (features[key as FeatureKey]) {
        map.set(key, UNLOCKED);
      } else {
        const minPlan = minPlans[key as FeatureKey];
        map.set(key, {
          locked: true,
          minPlanLabel: minPlan ? titleCasePlan(minPlan) : "a higher",
        });
      }
      continue;
    }
    const gate = gates[key];
    if (!gate) {
      map.set(key, UNLOCKED);
      continue;
    }
    map.set(key, {
      locked: !gate.enabled,
      minPlanLabel: gate.enabled ? "" : gate.minPlanLabel || "a higher",
    });
  }
  return map;
}

function gateOf(map: Map<string, PlanGate>, key: string | null): PlanGate {
  return (key && map.get(key)) || UNLOCKED;
}

/* ───────────────────────── Row parsing ───────────────────────── */

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parseFields(value: unknown): ChannelCredentialField[] {
  if (!Array.isArray(value)) return [];
  const out: ChannelCredentialField[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    if (typeof raw.key !== "string" || !raw.key) continue;
    out.push({
      key: raw.key,
      label: typeof raw.label === "string" ? raw.label : raw.key,
      placeholder: typeof raw.placeholder === "string" ? raw.placeholder : "",
      required: raw.required === true,
      secret: raw.secret === true,
    });
  }
  return out;
}

function parseSetupGuide(value: unknown): ChannelSetupGuide | undefined {
  if (!isRecord(value)) return undefined;
  const steps = Array.isArray(value.steps)
    ? value.steps.filter((x): x is string => typeof x === "string" && !!x)
    : [];
  if (steps.length === 0) return undefined;
  return {
    title: typeof value.title === "string" ? value.title : "How to connect",
    steps,
  };
}

/**
 * Client-safe auth spec from a row's `auth_mode` / `auth_config`. Deliberately
 * drops auth_config.providerConfigKey — the Nango integration key is resolved
 * server-side (lib/channels/nango.ts) and must never reach the browser.
 *
 * The mode is whatever the row says: enabling or disabling a mechanism is a
 * data change to `integration_providers.auth_mode`, never an env flag. A value
 * this build has no code for (a mode registered in the admin app before its
 * flow shipped) becomes `contact_support` rather than a form that cannot work;
 * only a row with no auth_mode at all gets the default (manual) form.
 */
function parseAuthSpec(
  authMode: unknown,
  authConfig: unknown,
  fallback: ChannelAuthSpec,
): ChannelAuthSpec {
  const mode: ChannelAuthMode = isChannelAuthMode(authMode)
    ? authMode
    : typeof authMode === "string" && authMode.length > 0
      ? "contact_support"
      : fallback.mode;
  const cfg = isRecord(authConfig) ? authConfig : {};
  return {
    mode,
    buttonLabel:
      typeof cfg.buttonLabel === "string"
        ? cfg.buttonLabel
        : fallback.buttonLabel,
    targetNoun:
      typeof cfg.targetNoun === "string" ? cfg.targetNoun : fallback.targetNoun,
  };
}

/**
 * Build the connect-dialog spec from a row's `connect_spec` jsonb. The row is
 * the whole story: a card whose jsonb is absent or carries no credential
 * fields has no spec, so its dialog stays shut rather than opening a form
 * assembled from stale hardcoded copy.
 *
 * Only the cosmetic external-id strings have literal defaults — an empty
 * label is a rendering bug, not a missing capability.
 */
function parseConnectSpec(
  channelKey: string | null,
  name: string,
  value: unknown,
  authMode: unknown,
  authConfig: unknown,
): ChatChannelSpec | null {
  if (!channelKey) return null;
  if (!isRecord(value)) return null;
  const fields = parseFields(value.fields);
  if (fields.length === 0) return null;
  return {
    key: channelKey,
    name,
    externalIdLabel:
      typeof value.externalIdLabel === "string"
        ? value.externalIdLabel
        : "Account ID",
    externalIdPlaceholder:
      typeof value.externalIdPlaceholder === "string"
        ? value.externalIdPlaceholder
        : "",
    externalIdHint:
      typeof value.externalIdHint === "string" ? value.externalIdHint : "",
    fields,
    setupGuide: parseSetupGuide(value.setupGuide),
    auth: parseAuthSpec(authMode, authConfig, DEFAULT_CHANNEL_AUTH),
  };
}

/* ───────────────────────── Queries ───────────────────────── */

/**
 * All enabled providers ordered for display, straight from
 * integration_providers — an unavailable table or an unseeded one yields an
 * empty catalog, never invented cards. Review platforms (category 'review')
 * are excluded; they render through their own section, loaded via
 * getReviewChannelCatalog.
 */
export async function getIntegrationCatalog(): Promise<
  IntegrationProviderView[]
> {
  let providers: BaseProviderView[] = [];
  if (isDbConfigured()) {
    try {
      const rows = await getDb()
        .select()
        .from(integrationProviders)
        .where(
          and(
            eq(integrationProviders.isEnabled, true),
            ne(integrationProviders.category, "review"),
          ),
        )
        .orderBy(
          asc(integrationProviders.sortOrder),
          asc(integrationProviders.name),
        );
      providers = rows.map((row) => ({
        key: row.key,
        category: row.category,
        name: row.name,
        description: row.description,
        planPermissionKey: row.planPermissionKey,
        channelKey: row.channelKey,
        connectSpec: parseConnectSpec(
          row.channelKey,
          row.name,
          row.connectSpec,
          row.authMode,
          row.authConfig,
        ),
        availability:
          row.availability === "unavailable" || row.availability === "coming_soon"
            ? row.availability
            : "available",
        supportsComments: row.supportsComments,
      }));
    } catch (error) {
      // Table not created yet (or transient DB issue). The page renders empty
      // — loud and diagnosable — rather than falling back to a hardcoded list
      // that could quietly contradict the catalog.
      console.error("[integrations] catalog read failed", error);
    }
  } else {
    console.error("[integrations] catalog unavailable: database not configured");
  }

  const gates = await resolvePlanGates(providers.map((p) => p.planPermissionKey));
  return providers.map((p) => ({ ...p, ...gateOf(gates, p.planPermissionKey) }));
}

/**
 * Server-side plan gate for connecting a chat channel: the provider's
 * `plan_permission_key` (e.g. `enabled_channels`) must be enabled on the org's
 * plan. The cards' Upgrade lock is only the affordance — every connect action
 * calls this itself. Returns `{ error }` when blocked; a channel with no key, an
 * unknown channel, or an unreadable plan is not blocked here (unknown channels
 * are rejected by resolveChannelSpec).
 */
export async function requireChannelPlan(
  orgId: string,
  channel: string,
): Promise<{ error: string } | null> {
  if (!isDbConfigured()) return null;
  try {
    const [row] = await getDb()
      .select({ key: integrationProviders.planPermissionKey })
      .from(integrationProviders)
      .where(eq(integrationProviders.channelKey, channel))
      .limit(1);
    if (!row?.key) return null;
    return await requirePlanPermission(orgId, row.key);
  } catch (error) {
    console.error("[integrations] channel plan gate failed open", channel, error);
    return null;
  }
}

/**
 * Spec for one connectable chat channel, from the catalog row alone. Used by
 * the channel connection actions to validate channel keys and required
 * credential fields, so it fails CLOSED: no row, a disabled/unavailable row,
 * no usable connect_spec, or an unreadable table all return null and the
 * connect attempt is rejected. Better a channel that cannot be connected for
 * a minute than credentials validated against a spec the catalog disowns.
 */
export async function resolveChannelSpec(
  channel: string,
): Promise<ChatChannelSpec | null> {
  if (!isDbConfigured()) return null;
  try {
    const [row] = await getDb()
      .select()
      .from(integrationProviders)
      .where(eq(integrationProviders.channelKey, channel))
      .limit(1);
    if (!row) return null;
    // Only an `available` card is connectable — `unavailable` and
    // `coming_soon` both block the write, mirroring the disabled UI.
    if (!row.isEnabled || row.availability !== "available") return null;
    return parseConnectSpec(
      row.channelKey,
      row.name,
      row.connectSpec,
      row.authMode,
      row.authConfig,
    );
  } catch (error) {
    console.error("[integrations] channel spec read failed", channel, error);
    return null;
  }
}

/* ───────────────────── Review platform catalog ───────────────────── */

const ACCESS_TIERS: ReadonlySet<string> = new Set([
  "connect",
  "partner",
  "enterprise",
  "manual",
  "custom",
]);

/**
 * Map an integration_providers row (category 'review') to the review-channel
 * card meta. Returns null when the row's connect_spec is missing a valid
 * review_sources.source value.
 */
function parseReviewChannel(row: {
  name: string;
  description: string;
  availability: string;
  planPermissionKey: string | null;
  connectSpec: unknown;
}): ReviewChannelMeta | null {
  const spec = isRecord(row.connectSpec) ? row.connectSpec : {};
  const source = typeof spec.source === "string" ? spec.source : "";
  if (!(REVIEW_CHANNEL_SOURCES as readonly string[]).includes(source)) {
    return null;
  }
  const badge = isRecord(spec.staticBadge) ? spec.staticBadge : null;
  return {
    source: source as ChannelSource,
    planPermissionKey: row.planPermissionKey,
    name: row.name,
    description: row.description,
    availability: row.availability === "coming_soon" ? "coming_soon" : "available",
    refLabel: typeof spec.refLabel === "string" ? spec.refLabel : "Account reference",
    refPlaceholder:
      typeof spec.refPlaceholder === "string" ? spec.refPlaceholder : "",
    access: ACCESS_TIERS.has(String(spec.access))
      ? (spec.access as ChannelAccessTier)
      : "connect",
    staticBadge:
      badge && typeof badge.label === "string"
        ? {
            label: badge.label,
            icon: typeof badge.icon === "string" ? badge.icon : "ti-lock",
          }
        : undefined,
    actionLabel:
      typeof spec.actionLabel === "string" ? spec.actionLabel : "Connect",
    actionIcon:
      typeof spec.actionIcon === "string" ? spec.actionIcon : "ti-plug-connected",
    actionSecondary: spec.actionSecondary === true,
    credentialFields: Array.isArray(spec.credentialFields)
      ? parseFields(spec.credentialFields)
      : undefined,
  };
}

/** Resolve each review channel's plan gate — see {@link resolvePlanGates}. */
async function gateReviewChannels(
  channels: ReviewChannelMeta[],
): Promise<GatedReviewChannel[]> {
  const gates = await resolvePlanGates(channels.map((c) => c.planPermissionKey));
  return channels.map((channel) => ({
    ...channel,
    ...gateOf(gates, channel.planPermissionKey),
  }));
}

/**
 * Review platforms in display order with their plan gates resolved for the
 * current org, from integration_providers rows with category 'review'
 * (is_enabled and not `unavailable` — flip either off to hide a platform
 * without deploying; `coming_soon` rows are listed but cannot be connected). One entry per source, and nothing at all when the table
 * is unavailable or holds no valid review rows.
 */
export async function getReviewChannelCatalog(): Promise<GatedReviewChannel[]> {
  if (!isDbConfigured()) {
    console.error("[integrations] review catalog unavailable: database not configured");
    return [];
  }
  const channels: ReviewChannelMeta[] = [];
  try {
    const rows = await getDb()
      .select()
      .from(integrationProviders)
      .where(
        and(
          eq(integrationProviders.isEnabled, true),
          eq(integrationProviders.category, "review"),
          ne(integrationProviders.availability, "unavailable"),
        ),
      )
      .orderBy(
        asc(integrationProviders.sortOrder),
        asc(integrationProviders.name),
      );
    const seen = new Set<string>();
    for (const row of rows) {
      const channel = parseReviewChannel(row);
      if (!channel || seen.has(channel.source)) continue;
      seen.add(channel.source);
      channels.push(channel);
    }
  } catch (error) {
    console.error("[integrations] review catalog read failed", error);
  }
  return gateReviewChannels(channels);
}

/**
 * Catalog entry for one review source, or null when the source is disabled /
 * not in the catalog. Used to gate connection writes server-side.
 */
export async function getReviewChannelEntry(
  source: string,
): Promise<GatedReviewChannel | null> {
  const catalog = await getReviewChannelCatalog();
  return catalog.find((c) => c.source === source) ?? null;
}
