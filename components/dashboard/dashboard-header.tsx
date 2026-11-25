"use client";

import { useDashboardSidebar } from "@/components/dashboard/dashboard-sidebar-context";
import { useNotificationCount } from "@/components/dashboard/notification-center";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getDashboardBreadcrumbs } from "@/lib/dashboard/navigation";
import { cn } from "@/lib/utils";
import {
  AgentAvailability,
  AgentAvailabilityMenuItems,
} from "@/components/dashboard/agent-availability";
import { QueueAlertToggle } from "@/components/dashboard/queue-alert-toggle";
import { Bell, LogOut, Menu } from "lucide-react";
import { ThemeMenuItems, ThemeSelector } from "@/components/theme/theme-selector";
import { useIsMobile } from "@/hooks/use-mobile";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { Fragment } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { DashboardBreadcrumbItem } from "@/lib/dashboard/navigation";

type DashboardHeaderProps = {
  userEmail?: string | null;
  notificationCount?: number;
  displayName?: string | null;
};

function getInitials(email?: string | null) {
  if (!email) return "RC";
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._-]/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase() || "RC";
}

type BreadcrumbDisplayEntry =
  | { kind: "crumb"; crumb: DashboardBreadcrumbItem; isLast: boolean }
  | { kind: "ellipsis" };

function getMobileBreadcrumbEntries(
  breadcrumbs: DashboardBreadcrumbItem[],
): BreadcrumbDisplayEntry[] {
  if (breadcrumbs.length <= 2) {
    return breadcrumbs.map((crumb, index) => ({
      kind: "crumb",
      crumb,
      isLast: index === breadcrumbs.length - 1,
    }));
  }

  if (breadcrumbs.length === 3) {
    return [
      { kind: "crumb", crumb: breadcrumbs[0], isLast: false },
      { kind: "ellipsis" },
      { kind: "crumb", crumb: breadcrumbs[2], isLast: true },
    ];
  }

  return [
    { kind: "crumb", crumb: breadcrumbs[0], isLast: false },
    { kind: "ellipsis" },
    ...breadcrumbs.slice(-2).map((crumb, index, tail) => ({
      kind: "crumb" as const,
      crumb,
      isLast: index === tail.length - 1,
    })),
  ];
}

function DashboardBreadcrumbNav({
  breadcrumbs,
}: {
  breadcrumbs: DashboardBreadcrumbItem[];
}) {
  const desktopEntries: BreadcrumbDisplayEntry[] = breadcrumbs.map(
    (crumb, index) => ({
      kind: "crumb",
      crumb,
      isLast: index === breadcrumbs.length - 1,
    }),
  );
  const mobileEntries = getMobileBreadcrumbEntries(breadcrumbs);

  const renderEntries = (entries: BreadcrumbDisplayEntry[]) =>
    entries.map((entry, index) => (
      <Fragment
        key={entry.kind === "ellipsis" ? `ellipsis-${index}` : entry.crumb.href}
      >
        {index > 0 ? (
          <BreadcrumbSeparator className="text-content-dim [&>svg]:size-3.5" />
        ) : null}
        {entry.kind === "ellipsis" ? (
          <BreadcrumbItem className="shrink-0">
            <BreadcrumbEllipsis className="size-7 text-muted-foreground" />
          </BreadcrumbItem>
        ) : (
          <BreadcrumbItem className="inline-flex min-w-0 max-w-[9rem] shrink-0 sm:max-w-none">
            {entry.isLast ? (
              <BreadcrumbPage className="truncate font-display text-sm font-semibold text-foreground sm:text-base">
                {entry.crumb.label}
              </BreadcrumbPage>
            ) : (
              <BreadcrumbLink asChild>
                <Link
                  href={entry.crumb.href}
                  className="truncate font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {entry.crumb.label}
                </Link>
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>
        )}
      </Fragment>
    ));

  const listClassName =
    "flex-nowrap gap-1 text-sm text-muted-foreground sm:gap-1.5";

  return (
    <Breadcrumb className="min-w-0 flex-1 overflow-hidden">
      <BreadcrumbList className={cn(listClassName, "hidden sm:flex")}>
        {renderEntries(desktopEntries)}
      </BreadcrumbList>
      <BreadcrumbList
        aria-hidden
        className={cn(listClassName, "flex sm:hidden")}
      >
        {renderEntries(mobileEntries)}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function DashboardHeader({
  userEmail,
  notificationCount = 0,
  displayName,
}: DashboardHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isMobile = useIsMobile();
  const { open, openSidebar } = useDashboardSidebar();
  const breadcrumbs = getDashboardBreadcrumbs(pathname);
  // Live unread count (bumped in real time by NotificationCenterProvider);
  // falls back to the server-provided count when used outside the provider.
  const liveNotificationCount = useNotificationCount(notificationCount);
  const hasUnread = liveNotificationCount > 0;
  const accountLabel = displayName || userEmail;

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/auth/login");
  };

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface-app/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-surface-app/80 md:h-12 md:gap-2 md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={openSidebar}
          className="size-9 shrink-0 rounded-[10px] text-foreground hover:bg-surface-hover hover:text-foreground md:size-9 lg:hidden"
          aria-label="Open sidebar"
          aria-expanded={open}
          aria-controls="dashboard-sidebar"
        >
          <Menu className="size-5" aria-hidden />
        </Button>

        <Separator
          orientation="vertical"
          className="hidden h-6 bg-border sm:block"
        />

        <DashboardBreadcrumbNav breadcrumbs={breadcrumbs} />
      </div>

      <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
        {/* On small screens these controls collapse into the profile-avatar
            menu below, leaving just the breadcrumbs and the avatar in the bar. */}
        {!isMobile ? (
          <>
            {/* Business switching lives in the sidebar; agents get their
                availability control here instead. */}
            <AgentAvailability />

            <QueueAlertToggle />

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => router.push("/dashboard/alerts")}
              className={cn(
                "relative size-9 shrink-0 rounded-[10px] hover:bg-surface-hover hover:text-foreground md:size-9",
                hasUnread ? "text-[var(--accent)]" : "text-muted-foreground",
              )}
              aria-label={
                hasUnread
                  ? `Notifications, ${liveNotificationCount} unread`
                  : "Notifications"
              }
            >
              <Bell
                className="size-5"
                fill={hasUnread ? "currentColor" : "none"}
                aria-hidden
              />
              {hasUnread ? (
                <Badge
                  className="absolute -right-0.5 -top-0.5 flex size-4 min-w-4 items-center justify-center rounded-full border-0 bg-[var(--danger)] p-0 text-[10px] font-bold text-white"
                  aria-hidden
                >
                  {liveNotificationCount > 9 ? "9+" : liveNotificationCount}
                </Badge>
              ) : null}
            </Button>

            {/* Theme (light / dark / system) — persists to the user's profile. */}
            <ThemeSelector align="end" />
          </>
        ) : null}

        <DropdownMenu>
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "relative size-9 shrink-0 rounded-full p-0 md:size-9",
                      "hover:bg-surface-hover",
                    )}
                    aria-label={
                      accountLabel
                        ? `Account menu for ${accountLabel}`
                        : "Account menu"
                    }
                  >
                    <Avatar className="size-9 border border-border md:size-9">
                      <AvatarFallback className="bg-[var(--accent-soft)] text-xs font-semibold text-foreground">
                        {getInitials(displayName || userEmail)}
                      </AvatarFallback>
                    </Avatar>
                    {/* Unread notifications collapse into this menu on mobile,
                        so surface the count as a dot on the avatar itself. */}
                    {isMobile && hasUnread ? (
                      <span
                        className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface-app bg-[var(--danger)]"
                        aria-hidden
                      />
                    ) : null}
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              {accountLabel ? (
                <TooltipContent side="bottom" sideOffset={8}>
                  {accountLabel}
                </TooltipContent>
              ) : null}
            </Tooltip>
          </TooltipProvider>
          <DropdownMenuContent
            align="end"
            className="w-56 rounded-[12px] border-border"
          >
            {userEmail ? (
              <>
                <DropdownMenuLabel className="font-normal">
                  <p className="text-xs text-muted-foreground">Signed in as</p>
                  <p className="truncate text-sm font-medium text-foreground">
                    {userEmail}
                  </p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-border" />
              </>
            ) : null}
            {isMobile ? (
              <>
                <AgentAvailabilityMenuItems />
                <DropdownMenuItem
                  asChild
                  className="cursor-pointer rounded-[8px]"
                >
                  <Link href="/dashboard/alerts">
                    <Bell
                      className="size-4"
                      fill={hasUnread ? "currentColor" : "none"}
                      aria-hidden
                    />
                    <span className="flex-1">Notifications</span>
                    {hasUnread ? (
                      <Badge className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full border-0 bg-[var(--danger)] px-1 text-[10px] font-bold text-white">
                        {liveNotificationCount > 9 ? "9+" : liveNotificationCount}
                      </Badge>
                    ) : null}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Theme
                </DropdownMenuLabel>
                <ThemeMenuItems />
                <DropdownMenuSeparator className="bg-border" />
              </>
            ) : null}
            <DropdownMenuItem asChild className="cursor-pointer rounded-[8px]">
              <Link href="/dashboard/settings/profile">Profile settings</Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              className="cursor-pointer rounded-[8px] text-red-600 focus:text-red-600"
              onClick={handleLogout}
            >
              <LogOut aria-hidden />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
