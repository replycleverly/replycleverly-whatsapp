"use client";

import { createContext, useContext, useMemo } from "react";

import { canAccessRoute } from "@/lib/access/route-permissions";

export type PermissionsState = {
  isOrgOwner: boolean;
  /** Tenant admin rank — holds every permission, like the org owner. */
  isAdmin: boolean;
  /** Hierarchy-expanded slugs from the user's role (team or global). */
  permissionSlugs: ReadonlySet<string>;
};

const defaultState: PermissionsState = {
  // Safe fallback outside the provider: nothing beyond open routes.
  isOrgOwner: false,
  isAdmin: false,
  permissionSlugs: new Set<string>(),
};

const PermissionsContext = createContext<PermissionsState>(defaultState);

export function PermissionsProvider({
  isOrgOwner,
  isAdmin,
  permissionSlugs,
  children,
}: {
  isOrgOwner: boolean;
  isAdmin: boolean;
  permissionSlugs: string[];
  children: React.ReactNode;
}) {
  const value = useMemo<PermissionsState>(
    () => ({ isOrgOwner, isAdmin, permissionSlugs: new Set(permissionSlugs) }),
    [isOrgOwner, isAdmin, permissionSlugs],
  );

  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions(): PermissionsState {
  return useContext(PermissionsContext);
}

/** True when the current user holds the slug (owner and admins hold everything). */
export function useHasPermission(slug: string): boolean {
  const { isOrgOwner, isAdmin, permissionSlugs } = usePermissions();
  return isOrgOwner || isAdmin || permissionSlugs.has(slug);
}

/** True when the current user may open the given dashboard href. */
export function useCanAccessRoute(href: string): boolean {
  const access = usePermissions();
  return canAccessRoute(href, access);
}
