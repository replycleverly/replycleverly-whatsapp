"use client";

import { useDashboardSidebar } from "@/components/dashboard/dashboard-sidebar-context";
import { useNotificationCount } from "@/components/dashboard/notification-center";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  getDashboardSidebarNav,
  type SidebarNavSection,
  type SettingsNavItem,
} from "@/lib/dashboard/navigation";
import { canAccessRoute } from "@/lib/access/route-permissions";
import { usePermissions } from "@/contexts/permissions-context";
import { cn } from "@/lib/utils";
import type { AccountUsage } from "@/lib/plans/usage";
import type { ConversationLabel } from "@/lib/labels/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  ArrowUp,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Plus,
  X,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo } from "react";
import Image from "next/image";
import Link from "next/link";

type AppSidebarProps = {
  userEmail?: string | null;
  isOrgLevel?: boolean;
  usage?: AccountUsage;
  workspaceName?: string | null;
  alertCount?: number;
  labels?: ConversationLabel[];
};

const navButtonClassName =
  "h-10 w-full justify-start gap-[9px] rounded-[10px] px-2.5 py-2 text-sm font-bold text-content-medium hover:bg-sidebar-accent hover:text-sidebar-foreground";

// Params a route renders when the URL omits them, so a nav item carrying the
// default still highlights on the bare path (…/conversations/all with no
// ?view= renders the "all" view — see DEFAULT_VIEW in the page content).
const navQueryParamDefaults: Record<string, string> = { view: "all" };

/** Nav hrefs that must match the pathname exactly — see isNavItemActive. */
const EXACT_MATCH_NAV_HREFS = new Set([
  "/dashboard",
  // "Marketing" is the parent path of "WhatsApp Campaigns"; keep it from lighting up too.
  "/dashboard/marketing",
  "/dashboard/reports",
  "/dashboard/settings/billing",
]);

function isNavItemActive(
  pathname: string,
  search: string,
  href: string,
): boolean {
  const [hrefPath, hrefQuery] = href.split("?");

  // Query-scoped items (the Conversations views) all share one route and differ
  // only by query params, so pathname alone can never tell them apart: match the
  // path exactly and require every param the href carries to match the URL.
  if (hrefQuery) {
    if (pathname !== hrefPath) {
      return false;
    }
    const current = new URLSearchParams(search);
    for (const [key, value] of new URLSearchParams(hrefQuery)) {
      const actual = current.get(key) ?? navQueryParamDefaults[key] ?? null;
      if (actual !== value) {
        return false;
      }
    }
    return true;
  }

  // Items whose own path is the PARENT of another nav item's: match them
  // exactly, so the parent doesn't light up alongside its child.
  // "/dashboard" is the home overview, "/dashboard/reports" the Reports
  // section's Overview, and "/dashboard/settings/billing" sits above the
  // Invoices item at /dashboard/settings/billing/invoices.
  if (EXACT_MATCH_NAV_HREFS.has(hrefPath)) {
    return pathname === hrefPath;
  }
  return pathname === hrefPath || pathname.startsWith(`${hrefPath}/`);
}

function SidebarNavItemLink({
  href,
  title,
  icon,
  isActive,
  onNavigate,
  iconSize = 17,
  badgeCount = 0,
}: {
  href: string;
  title: string;
  icon: SettingsNavItem["icon"];
  isActive: boolean;
  onNavigate: () => void;
  iconSize?: number;
  badgeCount?: number;
}) {
  return (
    <Button
      asChild
      variant="ghost"
      className={cn(
        navButtonClassName,
        isActive &&
          "bg-[var(--accent-soft)] text-foreground hover:bg-[var(--accent-soft)] hover:text-foreground",
      )}
    >
      <Link href={href} onClick={onNavigate}>
        <i
          className={cn("ti shrink-0", icon)}
          style={{ fontSize: iconSize }}
          aria-hidden
        />
        <span>{title}</span>
        {badgeCount > 0 ? (
          <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--danger)] px-1.5 text-[0.66rem] font-bold leading-none text-white">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        ) : null}
      </Link>
    </Button>
  );
}

function SidebarSectionHeader({
  title,
  icon,
  isActive,
}: {
  title: string;
  icon: SidebarNavSection["icon"];
  isActive: boolean;
}) {
  return (
    <CollapsibleTrigger
      className={cn(
        "flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-sm font-bold text-content-medium transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
        isActive && "text-foreground",
      )}
    >
      <span className="inline-flex items-center gap-[9px]">
        <i className={cn("ti", icon)} style={{ fontSize: 17 }} aria-hidden />
        {title}
      </span>
      <ChevronRight
        className="size-4 text-muted-foreground transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90"
        aria-hidden
      />
    </CollapsibleTrigger>
  );
}

function SidebarLabelRow({
  label,
  href,
  isActive,
  onNavigate,
}: {
  label: ConversationLabel;
  href: string;
  isActive: boolean;
  onNavigate: () => void;
}) {
  return (
    <Button
      asChild
      variant="ghost"
      className={cn(
        navButtonClassName,
        isActive &&
          "bg-[var(--accent-soft)] text-foreground hover:bg-[var(--accent-soft)] hover:text-foreground",
      )}
    >
      <Link href={href} onClick={onNavigate}>
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: label.color }}
          aria-hidden
        />
        <span className="truncate">{label.name}</span>
      </Link>
    </Button>
  );
}

function SidebarSection({
  section,
  pathname,
  search,
  onNavigate,
  labels,
  buildLabelHref,
  activeLabelId,
}: {
  section: SidebarNavSection;
  pathname: string;
  search: string;
  onNavigate: () => void;
  labels?: ConversationLabel[];
  buildLabelHref?: (label: ConversationLabel) => string;
  activeLabelId?: string | null;
}) {
  const SectionIcon = section.icon;
  const sectionActive =
    section.id === "settings"
      ? (pathname.startsWith("/dashboard/settings") &&
          pathname !== "/dashboard/settings/appointments") ||
        pathname.startsWith("/dashboard/help-center")
      : section.id === "organization"
        ? pathname.startsWith("/org")
        : section.items.some((item) =>
            isNavItemActive(pathname, search, item.href),
          );

  const labelRows =
    labels && labels.length > 0 && buildLabelHref ? (
      <>
        {labels.map((label) => (
          <SidebarLabelRow
            key={label.id}
            label={label}
            href={buildLabelHref(label)}
            isActive={activeLabelId === label.id}
            onNavigate={onNavigate}
          />
        ))}
      </>
    ) : null;

  const navItems = (
    // Indented under the group heading with a vertical guide line on the left
    // (connects the heading to its items, like a grouped tree).
    <nav
      className="ml-[19px] flex flex-col gap-0.5 border-l-2 border-[color:var(--border-strong,#cbd5e1)] pl-2"
      aria-label={section.title}
    >
      {section.items.map((item) => (
        <SidebarNavItemLink
          key={item.href}
          href={item.href}
          title={item.title}
          icon={item.icon}
          isActive={isNavItemActive(pathname, search, item.href)}
          onNavigate={onNavigate}
          iconSize={15}
        />
      ))}
      {labelRows}
    </nav>
  );

  return (
    <Collapsible
      defaultOpen={sectionActive}
      className="group/collapsible mb-2 last:mb-0"
    >
      <SidebarSectionHeader
        title={section.title}
        icon={SectionIcon}
        isActive={sectionActive}
      />
      <CollapsibleContent className="pt-1">{navItems}</CollapsibleContent>
    </Collapsible>
  );
}

function UsageMeterRow({
  label,
  valueText,
  ratio,
  unlimited,
}: {
  label: string;
  valueText: string;
  ratio: number;
  unlimited: boolean;
}) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const isNearFull = !unlimited && clamped >= 0.9;
  const percent = unlimited ? 100 : clamped * 100;

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <span
          className={cn(
            "text-xs tabular-nums text-content-medium",
            isNearFull && "text-[var(--danger)]",
          )}
        >
          {valueText}
        </span>
      </div>
      <div
        className="h-1 w-full overflow-hidden rounded-full bg-[var(--border-soft,#e5e7eb)]"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div
          className={cn(
            "h-full rounded-full transition-all",
            isNearFull ? "bg-[var(--danger)]" : "bg-[var(--accent)]",
            unlimited && "opacity-60",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function formatStorage(mb: number): string {
  if (mb >= 1024) {
    const gb = mb / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function formatPlanName(planId: string): string {
  const trimmed = planId.trim();
  if (!trimmed) {
    return "Free";
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function SidebarUsagePanel({
  usage,
  onNavigate,
}: {
  usage: AccountUsage;
  onNavigate: () => void;
}) {
  const {
    creditsUsed,
    creditsTotal,
    purchasedCredits,
    storageUsedBytes,
    storageTotalMb,
    planId,
    isCustomPricing,
  } = usage;

  const planName = formatPlanName(planId);
  // Enterprise plans use per-tenant plan ids, so detect them via the
  // custom-pricing flag rather than matching the id against "enterprise".
  const isEnterprise = isCustomPricing || planId.trim().toLowerCase() === "enterprise";

  const creditsUnlimited = creditsTotal === -1;
  const creditsText = creditsUnlimited
    ? "Unlimited"
    : `${creditsUsed.toLocaleString()} / ${creditsTotal.toLocaleString()}`;
  const creditsRatio = creditsUnlimited
    ? 0
    : Math.max(0, Math.min(1, creditsUsed / creditsTotal));

  const storageUnlimited = storageTotalMb === -1;
  const storageUsedMb = storageUsedBytes / (1024 * 1024);
  const storageText = storageUnlimited
    ? "Unlimited"
    : `${formatStorage(storageUsedMb)} / ${formatStorage(storageTotalMb)}`;
  const storageRatio = storageUnlimited ? 0 : storageUsedMb / storageTotalMb;

  return (
    <div className="rounded-[10px] border border-sidebar-border bg-surface-elevated p-2 shadow-sm">
      {/* Plan and upgrade share a row to preserve navigation space. */}
      <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate rounded-full bg-[var(--bg-active,#eef0f4)] px-2 py-0.5 text-[0.7rem] font-semibold text-content-medium" title={planName}>
          {planName}
        </span>
        {!isEnterprise ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1 rounded-[6px] border-[var(--accent)]/30 px-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
          >
            <Link href="/dashboard/settings/billing" onClick={onNavigate} aria-label="Upgrade Plan">
              <ArrowUp className="size-3" aria-hidden />
              Upgrade
            </Link>
          </Button>
        ) : null}
      </div>

      {/* Credits */}
      <div>
        <UsageMeterRow
          label="Credits"
          valueText={creditsText}
          ratio={creditsRatio}
          unlimited={creditsUnlimited}
        />
        {purchasedCredits > 0 ? (
          <p className="mt-1 text-[0.7rem] font-medium text-content-medium">
            +{purchasedCredits.toLocaleString()} booster credits (resets at
            renewal)
          </p>
        ) : null}
      </div>

      {/* Storage */}
      <div className="mt-1.5">
        <UsageMeterRow
          label="Storage"
          valueText={storageText}
          ratio={storageRatio}
          unlimited={storageUnlimited}
        />
      </div>

    </div>
  );
}

function BusinessSwitcher({ onNavigate }: { onNavigate: () => void }) {
  const router = useRouter();
  const { teams, selectedTeam, selectedTeamId, setSelectedTeam } =
    useSelectedTeam();

  const currentName =
    selectedTeam?.name ?? teams[0]?.name ?? "Select business";

  const handleSelect = useCallback(
    (teamId: string) => {
      setSelectedTeam(teamId);
      router.refresh();
    },
    [router, setSelectedTeam],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full justify-between gap-2 rounded-[10px] border-border bg-surface-input px-3 text-sm font-semibold text-foreground shadow-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-ring/20"
          aria-label="Switch business"
        >
          <span className="truncate">{currentName}</span>
          <ChevronsUpDown
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-[12rem] rounded-[12px] border-border"
      >
        {teams.map((team) => {
          const isActive = team.id === selectedTeamId;
          return (
            <DropdownMenuItem
              key={team.id}
              onSelect={() => handleSelect(team.id)}
              className="cursor-pointer gap-2 rounded-[8px]"
            >
              <span className="truncate">{team.name}</span>
              {isActive ? (
                <Check className="ml-auto size-4 text-[var(--accent)]" aria-hidden />
              ) : null}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="cursor-pointer gap-2 rounded-[8px]">
          <Link href="/dashboard/settings/profile" onClick={onNavigate}>
            <Plus className="size-4" aria-hidden />
            <span>Add business</span>
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppSidebar({
  isOrgLevel = false,
  usage,
  alertCount = 0,
  labels,
}: AppSidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { open, setOpen, closeSidebar } = useDashboardSidebar();
  // Live unread alert count (bumped in real time by NotificationCenterProvider);
  // falls back to the server-provided alertCount outside the provider.
  const liveAlertCount = useNotificationCount(alertCount);

  const permissions = usePermissions();

  // Hide routes the user's role does not grant (org owner sees everything);
  // sections whose items are all hidden disappear entirely. Server-side
  // enforcement lives in requireRoutePermission — this is only presentation.
  const sidebarNav = useMemo(() => {
    const entries = getDashboardSidebarNav(isOrgLevel);
    const visible: typeof entries = [];

    for (const entry of entries) {
      if (entry.kind === "link") {
        if (canAccessRoute(entry.item.href, permissions)) {
          visible.push(entry);
        }
        continue;
      }

      const items = entry.section.items.filter((item) =>
        canAccessRoute(item.href, permissions),
      );
      if (items.length > 0) {
        visible.push({
          kind: "section",
          section: { ...entry.section, items },
        });
      }
    }

    return visible;
  }, [isOrgLevel, permissions]);

  const activeLabelId = searchParams.get("label");
  const search = searchParams.toString();

  const teamLabels = useMemo(
    () => (labels ?? []).filter((label) => label.isActive),
    [labels],
  );

  const buildContactsLabelHref = useCallback(
    (label: ConversationLabel) =>
      `/dashboard/contacts?label=${encodeURIComponent(label.id)}`,
    [],
  );

  const handleNavigate = useCallback(() => {
    closeSidebar();
  }, [closeSidebar]);

  useEffect(() => {
    closeSidebar();
  }, [pathname, closeSidebar]);

  const renderBody = (variant: "desktop" | "mobile") => (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-sidebar-border px-4">
        <Link
          href="/dashboard/settings/profile"
          className="inline-flex min-w-0 shrink items-center"
          onClick={handleNavigate}
        >
          <Image
            src="/logo/rc-logo-long.svg"
            alt="ReplyCleverly Logo"
            width={140}
            height={40}
            className="h-9 w-auto max-w-[140px] object-contain object-left"
            priority
          />
        </Link>
        {variant === "mobile" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={closeSidebar}
            className="size-9 shrink-0 rounded-[10px] text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
            aria-label="Close sidebar"
          >
            <X className="size-5" aria-hidden />
          </Button>
        ) : null}
      </div>

      <div className="border-b border-sidebar-border px-3 py-3">
        <BusinessSwitcher onNavigate={handleNavigate} />
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-1 px-2 py-4">
          {sidebarNav.map((entry) => {
            if (entry.kind === "link") {
              const { item } = entry;

              return (
                <SidebarNavItemLink
                  key={item.id}
                  href={item.href}
                  title={item.title}
                  icon={item.icon}
                  isActive={isNavItemActive(pathname, search, item.href)}
                  onNavigate={handleNavigate}
                  badgeCount={item.id === "alerts" ? liveAlertCount : 0}
                />
              );
            }

            const isCrm = entry.section.id === "crm";

            const sectionLabels = isCrm ? teamLabels : undefined;
            const buildLabelHref = isCrm ? buildContactsLabelHref : undefined;
            const sectionActiveLabelId =
              isCrm && pathname.startsWith("/dashboard/contacts")
                ? activeLabelId
                : null;

            return (
              <SidebarSection
                key={entry.section.id}
                section={entry.section}
                pathname={pathname}
                search={search}
                onNavigate={handleNavigate}
                labels={sectionLabels}
                buildLabelHref={buildLabelHref}
                activeLabelId={sectionActiveLabelId}
              />
            );
          })}
        </div>
      </ScrollArea>

      <div className="mt-auto border-t border-sidebar-border px-2 py-2">
        {usage ? (
          <SidebarUsagePanel usage={usage} onNavigate={handleNavigate} />
        ) : null}
      </div>
    </>
  );

  return (
    <>
      {/* Desktop: permanently docked sidebar */}
      <aside className="hidden h-svh w-[230px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        {renderBody("desktop")}
      </aside>

      {/* Mobile: slide-in drawer */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          id="dashboard-sidebar"
          side="left"
          showCloseButton={false}
          overlayClassName="bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 lg:hidden"
          className={cn(
            "flex w-[min(18rem,85vw)] max-w-[18rem] flex-col gap-0 border-r border-sidebar-border bg-sidebar p-0 shadow-dashboard lg:hidden",
            "data-[state=closed]:duration-300 data-[state=open]:duration-300",
            "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          )}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Dashboard navigation</SheetTitle>
            <SheetDescription>
              ReplyCleverly dashboard navigation and settings
            </SheetDescription>
          </SheetHeader>
          {renderBody("mobile")}
        </SheetContent>
      </Sheet>
    </>
  );
}
