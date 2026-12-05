export type SettingsNavItem = {
  title: string;
  href: string;
  /** Tabler icon class name, e.g. "ti-user". */
  icon: string;
};

export type SidebarNavSection = {
  id: string;
  title: string;
  /** Tabler icon class name, e.g. "ti-settings". */
  icon: string;
  items: SettingsNavItem[];
};

export type SidebarStandaloneNavItem = SettingsNavItem & {
  id: string;
};

export type SidebarNavEntry =
  | { kind: "link"; item: SidebarStandaloneNavItem }
  | { kind: "section"; section: SidebarNavSection };

const settingsNavItems: SettingsNavItem[] = [
  { title: "Profile", href: "/dashboard/settings/profile", icon: "ti-user" },
  { title: "Security", href: "/dashboard/settings/security", icon: "ti-lock" },
  { title: "Members", href: "/dashboard/settings/members", icon: "ti-users" },
  {
    title: "Live Agents",
    href: "/dashboard/settings/live-agents",
    icon: "ti-headset",
  },
  // Agent Groups is temporarily disabled — the nav entry is hidden and the
  // route redirects to Profile (app/(dashboard)/dashboard/settings/
  // agent-groups/page.tsx). Restore this entry to bring the page back.
  // {
  //   title: "Agent Groups",
  //   href: "/dashboard/settings/agent-groups",
  //   icon: "ti-users-group",
  // },
  {
    title: "Canned Responses",
    href: "/dashboard/settings/canned-responses",
    icon: "ti-message-2",
  },
  { title: "Labels", href: "/dashboard/settings/labels", icon: "ti-tag" },
  {
    title: "Integrations",
    href: "/dashboard/settings/integrations",
    icon: "ti-plug-connected",
  },
  {
    title: "API & Webhooks",
    href: "/dashboard/settings/api",
    icon: "ti-api",
  },
  {
    title: "Single Sign-On",
    href: "/dashboard/settings/sso",
    icon: "ti-key",
  },
  { title: "Audit Log", href: "/dashboard/settings/audit-log", icon: "ti-clipboard-text" },
  { title: "Billing", href: "/dashboard/settings/billing", icon: "ti-credit-card" },
  {
    title: "Invoices",
    href: "/dashboard/settings/billing/invoices",
    icon: "ti-file-invoice",
  },
  { title: "Help Center", href: "/dashboard/help-center", icon: "ti-book" },
];

/**
 * Booking is a SECTION next to Tickets, not a Settings entry: these are the
 * screens a receptionist keeps open all day. Setup (bookable people, schedules,
 * working hours) lives under Settings → Appointments instead — the same split
 * the app already makes between Conversations (daily work) and Live Agents
 * (roster + config).
 *
 * Every view is one route with a `?view=` param, exactly like Conversations.
 */
const bookingNavItems: SettingsNavItem[] = [
  {
    title: "Today",
    href: "/dashboard/booking?view=today",
    icon: "ti-calendar-event",
  },
  {
    title: "Upcoming",
    href: "/dashboard/booking?view=upcoming",
    icon: "ti-calendar-plus",
  },
  {
    title: "Needs Attention",
    href: "/dashboard/booking?view=attention",
    icon: "ti-alert-circle",
  },
  {
    title: "All Bookings",
    href: "/dashboard/booking?view=all",
    icon: "ti-calendar",
  },
  {
    title: "Schedule",
    href: "/dashboard/booking/schedule",
    icon: "ti-layout-columns",
  },
];

const bookingSidebarSection: SidebarNavSection = {
  id: "booking",
  title: "Bookings",
  icon: "ti-calendar-check",
  items: bookingNavItems,
};

const aiSetupNavItems: SettingsNavItem[] = [
  { title: "AI Agent", href: "/dashboard/ai-agent", icon: "ti-building-store" },
  {
    title: "Bookings",
    href: "/dashboard/settings/appointments",
    icon: "ti-calendar-cog",
  },
  {
    title: "Customer Service",
    href: "/dashboard/customer-service",
    icon: "ti-headset",
  },
  {
    title: "Customer Reviews",
    href: "/dashboard/customer-reviews",
    icon: "ti-star",
  },
];

const aiSetupSidebarSection: SidebarNavSection = {
  id: "ai-setup",
  title: "AI Setup",
  icon: "ti-robot",
  items: aiSetupNavItems,
};

const dashboardNavItem: SidebarStandaloneNavItem = {
  id: "dashboard",
  title: "Dashboard",
  href: "/dashboard",
  icon: "ti-layout-dashboard",
};

const alertsNavItem: SidebarStandaloneNavItem = {
  id: "alerts",
  title: "Alerts",
  href: "/dashboard/alerts",
  icon: "ti-bell-ringing",
};

const reviewInboxNavItem: SidebarStandaloneNavItem = {
  id: "review-inbox",
  title: "Review Inbox",
  href: "/dashboard/reviews",
  icon: "ti-message-star",
};

const ticketsNavItem: SidebarStandaloneNavItem = {
  id: "tickets",
  title: "Tickets",
  href: "/dashboard/tickets",
  icon: "ti-ticket",
};

const crmNavItems: SettingsNavItem[] = [
  { title: "Contacts", href: "/dashboard/contacts", icon: "ti-users" },
];

const crmSidebarSection: SidebarNavSection = {
  id: "crm",
  title: "CRM",
  icon: "ti-address-book",
  items: crmNavItems,
};

const marketingNavItem: SidebarStandaloneNavItem = {
  id: "marketing",
  title: "Marketing",
  href: "/dashboard/marketing",
  icon: "ti-speakerphone",
};

const whatsappCampaignsNavItem: SidebarStandaloneNavItem = {
  id: "whatsapp-campaigns",
  title: "WhatsApp Campaigns",
  href: "/dashboard/marketing/whatsapp",
  icon: "ti-brand-whatsapp",
};

const questionnairesNavItem: SidebarStandaloneNavItem = {
  id: "questionnaires",
  title: "Questionnaires",
  href: "/dashboard/questionnaires",
  icon: "ti-forms",
};

const reportsNavItems: SettingsNavItem[] = [
  { title: "Overview", href: "/dashboard/reports", icon: "ti-chart-line" },
  {
    title: "Conversations",
    href: "/dashboard/reports/conversations",
    icon: "ti-messages",
  },
  {
    title: "Channels",
    href: "/dashboard/reports/channels",
    icon: "ti-share",
  },
  { title: "Agents", href: "/dashboard/reports/agents", icon: "ti-headset" },
  { title: "Labels", href: "/dashboard/reports/labels", icon: "ti-tags" },
  {
    title: "Bookings",
    href: "/dashboard/reports/bookings",
    icon: "ti-calendar-stats",
  },
  { title: "CSAT", href: "/dashboard/reports/csat", icon: "ti-mood-smile" },
  {
    title: "Message Feedback",
    href: "/dashboard/reports/feedback",
    icon: "ti-thumb-up",
  },
];

const reportsSidebarSection: SidebarNavSection = {
  id: "reports",
  title: "Reports",
  icon: "ti-chart-line",
  items: reportsNavItems,
};

const settingsSidebarSection: SidebarNavSection = {
  id: "settings",
  title: "Settings",
  icon: "ti-settings",
  items: settingsNavItems,
};

const conversationsNavItems: SettingsNavItem[] = [
  {
    title: "My Messages",
    href: "/dashboard/conversations/all?view=mine",
    icon: "ti-user",
  },
  {
    title: "Unassigned",
    href: "/dashboard/conversations/all?view=unassigned",
    icon: "ti-inbox",
  },
  {
    title: "AI Handled",
    href: "/dashboard/conversations/all?view=ai",
    icon: "ti-robot",
  },
  {
    title: "All Messages",
    href: "/dashboard/conversations/all?view=all",
    icon: "ti-messages",
  },
  {
    title: "Comments",
    href: "/dashboard/conversations/all?view=social",
    icon: "ti-message-2-share",
  },
];

const conversationsSidebarSection: SidebarNavSection = {
  id: "conversations",
  title: "Conversations",
  icon: "ti-message-circle",
  items: conversationsNavItems,
};

/** @deprecated Use getDashboardSidebarNav instead. */
export const dashboardSidebarSections: SidebarNavSection[] = [
  settingsSidebarSection,
  conversationsSidebarSection,
];

export function getDashboardSidebarNav(isOrgLevel: boolean): SidebarNavEntry[] {
  const entries: SidebarNavEntry[] = [
    { kind: "link", item: dashboardNavItem },
    { kind: "link", item: alertsNavItem },
    { kind: "link", item: ticketsNavItem },
    { kind: "section", section: conversationsSidebarSection },
    { kind: "link", item: reviewInboxNavItem },
    { kind: "section", section: bookingSidebarSection },
    { kind: "section", section: crmSidebarSection },
    { kind: "link", item: marketingNavItem },
    { kind: "link", item: whatsappCampaignsNavItem },
    { kind: "link", item: questionnairesNavItem },
    { kind: "section", section: reportsSidebarSection },
    { kind: "section", section: aiSetupSidebarSection },
    { kind: "section", section: settingsSidebarSection },
  ];

  if (isOrgLevel) {
    // Org-only sections can be appended here when enabled.
  }

  return entries;
}

/** @deprecated Use getDashboardSidebarNav instead. */
export function getDashboardSidebarSections(
  isOrgLevel: boolean,
): SidebarNavSection[] {
  return getDashboardSidebarNav(isOrgLevel)
    .filter((entry): entry is { kind: "section"; section: SidebarNavSection } =>
      entry.kind === "section",
    )
    .map((entry) => entry.section);
}

export type DashboardBreadcrumbItem = {
  href: string;
  label: string;
};

const dashboardPageTitles: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/dashboard/ai-agent": "AI Agent",
  "/dashboard/customer-service": "Customer Service",
  "/dashboard/customer-reviews": "Customer Reviews",
  "/dashboard/alerts": "Alerts",
  "/dashboard/reviews": "Review Inbox",
  "/dashboard/tickets": "Tickets",
  "/dashboard/booking": "Bookings",
  "/dashboard/booking/schedule": "Schedule",
  "/dashboard/contacts": "Contacts",
  "/dashboard/marketing": "Marketing",
  "/dashboard/marketing/whatsapp": "WhatsApp Campaigns",
  "/dashboard/marketing/whatsapp/templates": "Templates",
  "/dashboard/marketing/whatsapp/library": "Template library",
  "/dashboard/marketing/whatsapp/contacts": "Contacts",
  "/dashboard/marketing/whatsapp/campaigns": "Campaigns",
  "/dashboard/marketing/whatsapp/template-wizard": "Template",
  "/dashboard/marketing/whatsapp/campaign-wizard": "New campaign",
  "/dashboard/marketing/whatsapp/automations": "Journey Builder",
  "/dashboard/marketing/whatsapp/reminder-wizard": "Date reminder",
  "/dashboard/marketing/whatsapp/drip-wizard": "Drip sequence",
  "/dashboard/marketing/whatsapp/journey-wizard": "Journey Builder",
  "/dashboard/marketing/whatsapp/journeys": "Journeys",
  "/dashboard/questionnaires": "Questionnaires",
  "/dashboard/reports": "Reports",
  "/dashboard/reports/conversations": "Conversation Reports",
  "/dashboard/reports/channels": "Channel Reports",
  "/dashboard/reports/agents": "Agent Reports",
  "/dashboard/reports/labels": "Label Reports",
  "/dashboard/reports/bookings": "Booking Reports",
  "/dashboard/reports/csat": "CSAT Reports",
  "/dashboard/reports/feedback": "Message Feedback",
  "/dashboard/help-center": "Help Center",
  "/dashboard/settings": "Settings",
  "/dashboard/settings/profile": "Profile",
  "/dashboard/settings/business": "Business",
  "/dashboard/settings/members": "Members",
  "/dashboard/settings/live-agents": "Live Agents",
  "/dashboard/settings/agent-groups": "Agent Groups",
  "/dashboard/settings/labels": "Labels",
  "/dashboard/settings/appointments": "Bookings",
  "/dashboard/settings/canned-responses": "Canned Responses",
  "/dashboard/settings/integrations": "Integrations",
  "/dashboard/settings/api": "API & Webhooks",
  "/dashboard/settings/security": "Security",
  "/dashboard/settings/billing": "Billing",
  "/dashboard/settings/billing/invoices": "Invoices",
  "/dashboard/settings/sso": "Single Sign-On",
  "/dashboard/settings/audit-log": "Audit Log",
};

const segmentLabelOverrides: Record<string, string> = {
  ai: "AI",
  sso: "SSO",
  api: "API",
};

function segmentToReadableLabel(segment: string): string {
  return segment
    .split("-")
    .map((word) => {
      const lower = word.toLowerCase();
      if (segmentLabelOverrides[lower]) {
        return segmentLabelOverrides[lower];
      }
      if (!word) return "";
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function getDashboardBreadcrumbs(
  pathname: string,
): DashboardBreadcrumbItem[] {
  const segments = pathname.split("/").filter(Boolean);
  const items: DashboardBreadcrumbItem[] = [];
  let href = "";

  for (const [index, segment] of segments.entries()) {
    href += `/${segment}`;
    // A questionnaire's id is not a label anyone can read.
    const isQuestionnaireId =
      segments[index - 1] === "questionnaires" && index === 2;
    // Same for a WhatsApp campaign's id (its report page).
    const isWaCampaignId =
      segments[index - 1] === "campaigns" &&
      segments[index - 2] === "whatsapp" &&
      index === 4;
    // And a journey's id (its report page).
    const isWaJourneyId =
      segments[index - 1] === "journeys" &&
      segments[index - 2] === "whatsapp" &&
      index === 4;
    const label =
      dashboardPageTitles[href] ??
      (segment === "dashboard"
        ? "Dashboard"
        : isQuestionnaireId
          ? "Questionnaire"
          : isWaCampaignId
            ? "Campaign report"
            : isWaJourneyId
              ? "Journey report"
              : segmentToReadableLabel(segment));
    items.push({ href, label });
  }

  return items;
}

export function getDashboardPageTitle(pathname: string): string {
  if (dashboardPageTitles[pathname]) {
    return dashboardPageTitles[pathname];
  }

  if (pathname.startsWith("/dashboard/settings")) {
    return "Settings";
  }

  if (pathname.startsWith("/org")) {
    return "Organization";
  }

  const breadcrumbs = getDashboardBreadcrumbs(pathname);
  return breadcrumbs.at(-1)?.label ?? "Dashboard";
}
