/**
 * Route → permission-slug map, shared by the server-side route guard
 * (lib/access/route-guard.ts) and the client-side sidebar filtering.
 *
 * Matching is longest-prefix-wins on the pathname (query strings stripped),
 * so `/dashboard/settings/members` beats `/dashboard`. Routes with no match
 * (or an explicit null slug) are open to every authenticated user — e.g.
 * Help Center and the personal Profile / Security pages.
 *
 * This file must stay isomorphic (no "server-only", no DB imports).
 */

export type RoutePermission = {
  /** Pathname prefix, e.g. "/dashboard/contacts". */
  prefix: string;
  /** Required view slug, or null for authenticated-only routes. */
  slug: string | null;
  /** Only match the exact pathname (used for "/dashboard" itself). */
  exact?: boolean;
};

export const ROUTE_PERMISSIONS: readonly RoutePermission[] = [
  { prefix: "/dashboard", slug: "dashboard.view", exact: true },

  { prefix: "/dashboard/alerts", slug: "alerts.view" },
  { prefix: "/dashboard/conversations", slug: "conversations.view" },
  { prefix: "/dashboard/reviews", slug: "reviews.view" },
  { prefix: "/dashboard/tickets", slug: "tickets.view" },
  // Booking: the operational screens (today / upcoming / needs attention /
  // schedule). appointment.manage mutates; setup lives under settings below.
  { prefix: "/dashboard/booking", slug: "appointment.view" },

  // AI Setup wizard surfaces (AI Agent / Customer Service / Customer Reviews).
  { prefix: "/dashboard/ai-agent", slug: "ai_setup.view" },
  { prefix: "/dashboard/customer-service", slug: "ai_setup.view" },
  { prefix: "/dashboard/customer-reviews", slug: "ai_setup.view" },
  // Chat widget test harness: loads the live embed for a team's widget so it
  // can be exercised exactly as on a real tenant site. Same gate as AI setup.
  { prefix: "/dashboard/chat-widget", slug: "ai_setup.view" },

  { prefix: "/dashboard/contacts", slug: "crm.view" },
  { prefix: "/dashboard/marketing", slug: "marketing.view" },
  // Questionnaires: builder, responses and the business on/off switch
  // (questionnaire.manage mutates).
  { prefix: "/dashboard/questionnaires", slug: "questionnaire.view" },
  { prefix: "/dashboard/reports", slug: "reports.view" },

  { prefix: "/dashboard/help-center", slug: null },

  // Personal pages — any authenticated user.
  { prefix: "/dashboard/settings/profile", slug: null },
  { prefix: "/dashboard/settings/security", slug: null },

  // Members page: org-scoped members.view (members.manage implies it);
  // owner and admins bypass.
  { prefix: "/dashboard/settings/members", slug: "members.view" },
  // Live Agents: its own permission, grantable at BOTH levels; team-level
  // holders are limited to their own teams. live_agent.manage mutates.
  { prefix: "/dashboard/settings/live-agents", slug: "live_agent.view" },
  // Agent Groups: routing pools within a business (agent_group.manage mutates).
  { prefix: "/dashboard/settings/agent-groups", slug: "agent_group.view" },
  // Appointments setup (bookable people, schedules, working hours). Same slug
  // family as the Booking screens, so one grant covers the whole feature.
  { prefix: "/dashboard/settings/appointments", slug: "appointment.view" },
  // /dashboard/settings/roles is a redirect to /members and needs no slug.

  // Every other settings surface is gated by the Settings category.
  { prefix: "/dashboard/settings", slug: "settings.view" },
];

/** Longest prefix first so specific rules beat their parents. */
const ORDERED_ROUTE_PERMISSIONS = [...ROUTE_PERMISSIONS].sort(
  (a, b) => b.prefix.length - a.prefix.length,
);

function stripQuery(href: string): string {
  const queryIndex = href.indexOf("?");
  return queryIndex === -1 ? href : href.slice(0, queryIndex);
}

/** The view slug required for a pathname, or null when authenticated-only. */
export function requiredSlugForPath(pathnameOrHref: string): string | null {
  const pathname = stripQuery(pathnameOrHref);

  for (const rule of ORDERED_ROUTE_PERMISSIONS) {
    if (rule.exact) {
      if (pathname === rule.prefix) return rule.slug;
      continue;
    }
    if (pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)) {
      return rule.slug;
    }
  }

  return null;
}

/** Whether a user (org owner and admins bypass everything) may access a route. */
export function canAccessRoute(
  pathnameOrHref: string,
  access: {
    isOrgOwner: boolean;
    isAdmin: boolean;
    permissionSlugs: ReadonlySet<string>;
  },
): boolean {
  if (access.isOrgOwner || access.isAdmin) {
    return true;
  }

  const slug = requiredSlugForPath(pathnameOrHref);
  return slug === null || access.permissionSlugs.has(slug);
}
