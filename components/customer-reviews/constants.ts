import { defaultReviewsConfig } from "@/lib/ai-setup/types";
import type { ChannelCredentialField } from "@/lib/channels/catalog";
import type { REVIEW_CHANNEL_SOURCES } from "@/lib/reviews/reviews-config-schemas";

export type ChannelSource = (typeof REVIEW_CHANNEL_SOURCES)[number];

export const REVIEW_WIZARD_STEPS: { id: number; label: string }[] = [
  { id: 1, label: "Setup & Rules" },
  { id: 2, label: "Reply Templates" },
  { id: 3, label: "Deployment" },
];

export const STAR_ORDER = ["5", "4", "3", "2", "1"] as const;
export type StarKey = (typeof STAR_ORDER)[number];

export const REPLY_DELAY_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "Instant (within 1 minute)" },
  { value: 5, label: "Wait 5 minutes (feels natural)" },
  { value: 60, label: "Wait 1 hour" },
  { value: 1440, label: "Next business day" },
];

export const REPLY_LENGTH_OPTIONS: { value: "short" | "medium" | "long"; label: string }[] =
  [
    { value: "short", label: "Short (1-2 sentences)" },
    { value: "medium", label: "Medium (3-4 sentences)" },
    { value: "long", label: "Long (5+ sentences)" },
  ];

/**
 * How a channel can be wired up:
 *  - "connect"  : full read/respond API — user can connect/disconnect in-app.
 *  - "partner"  : access gated behind a partner program (TripAdvisor).
 *  - "enterprise": access gated behind an enterprise/listing plan (Yelp).
 *  - "manual"   : no public API — templates only, replies posted manually (Airbnb).
 *  - "custom"   : custom webhook / REST endpoint.
 */
export type ChannelAccessTier =
  | "connect"
  | "partner"
  | "enterprise"
  | "manual"
  | "custom";

export type ReviewChannelMeta = {
  source: ChannelSource;
  name: string;
  /** Card description — verbatim from the mockup. */
  description: string;
  /**
   * plan_permissions.permission_code gating the channel (e.g.
   * "review_google_enabled"). Legacy PlanFeatures matrix keys are also
   * accepted — the resolver checks the matrix first, then permission codes.
   * Null/unknown keys mean "never locked".
   */
  planPermissionKey: string | null;
  /** Settings-dialog field copy (used when a channel is connectable). */
  refLabel: string;
  refPlaceholder: string;
  access: ChannelAccessTier;
  /**
   * Catalog availability. `coming_soon` cards are listed but not connectable;
   * `unavailable` rows are never loaded into the catalog.
   */
  availability: "available" | "coming_soon";
  /**
   * Static badge shown for non-connectable tiers (Partner API / Enterprise
   * only / Manual only). Connectable tiers show a live Connected / Not
   * connected badge driven by persisted state instead.
   */
  staticBadge?: { label: string; icon: string };
  /** Primary action button copy for the channel's idle (non-connected) state. */
  actionLabel: string;
  actionIcon: string;
  /** When true the primary action uses the secondary (outline) button style. */
  actionSecondary?: boolean;
  /**
   * API credential inputs shown in the settings dialog. Values are stored in
   * Supabase Vault under `review_<team_id>_<source_id>` — the row only keeps
   * a masked display map. Optional for now: syncing activates once provided.
   */
  credentialFields?: ChannelCredentialField[];
};

/**
 * A review channel with its plan gate resolved server-side (see
 * lib/integrations/catalog.ts getReviewChannelCatalog) — client components
 * just render `locked` / `minPlanLabel` without knowing the plan matrix.
 */
export type GatedReviewChannel = ReviewChannelMeta & {
  locked: boolean;
  /** Title-cased lowest plan that unlocks the channel, "" when unlocked. */
  minPlanLabel: string;
};

/** Default per-star guides surfaced as the example library in Step 2. */
export const EXAMPLE_GUIDES = defaultReviewsConfig().templates;
