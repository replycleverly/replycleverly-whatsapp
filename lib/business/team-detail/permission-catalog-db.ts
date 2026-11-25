import "server-only";

import { asc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { permissionSlugs } from "@/lib/db/schema";

import type { PermissionModule } from "./permission-catalog";

export type SlugScope = "ORG" | "TEAM" | "BOTH";

/**
 * Active permission slugs and their allowed scope, straight from the
 * permission_slugs table — the single source of truth for what is grantable.
 * Used to validate grant payloads server-side.
 */
export async function loadActiveSlugScopes(): Promise<Map<string, SlugScope>> {
  const db = getDb();
  const rows = await db
    .select({
      slug: permissionSlugs.slug,
      allowedScope: permissionSlugs.allowedScope,
    })
    .from(permissionSlugs)
    .where(eq(permissionSlugs.isActive, true));

  return new Map(rows.map((row) => [row.slug, row.allowedScope as SlugScope]));
}

/**
 * The permission catalog rendered by the module matrix, built from the
 * permission_slugs table (data-driven — no hardcoded module list). Slugs
 * group into modules by `category`; the `.view` / `.manage` / `.export`
 * suffix decides the column; the module description comes from the `.view`
 * slug (falling back to the first row with one); `sort_order` fixes the
 * display order. A module is org-only when every slug in it has
 * allowed_scope = 'ORG'.
 */
export async function loadPermissionCatalog(): Promise<PermissionModule[]> {
  const db = getDb();
  const rows = await db
    .select({
      slug: permissionSlugs.slug,
      category: permissionSlugs.category,
      description: permissionSlugs.description,
      allowedScope: permissionSlugs.allowedScope,
    })
    .from(permissionSlugs)
    .where(eq(permissionSlugs.isActive, true))
    .orderBy(asc(permissionSlugs.sortOrder), asc(permissionSlugs.slug));

  const modules = new Map<
    string,
    PermissionModule & { orgScopedCount: number; slugCount: number }
  >();

  for (const row of rows) {
    let entry = modules.get(row.category);
    if (!entry) {
      entry = {
        key: row.category,
        label: row.category,
        description: null,
        viewSlug: null,
        manageSlug: null,
        exportSlug: null,
        orgOnly: false,
        orgScopedCount: 0,
        slugCount: 0,
      };
      modules.set(row.category, entry);
    }

    if (row.slug.endsWith(".view")) {
      entry.viewSlug = row.slug;
      entry.description = row.description ?? entry.description;
    } else if (row.slug.endsWith(".manage")) {
      entry.manageSlug = row.slug;
    } else if (row.slug.endsWith(".export")) {
      entry.exportSlug = row.slug;
    } else {
      // Unknown suffix — skip rather than mis-render.
      continue;
    }

    entry.slugCount += 1;
    if (row.allowedScope === "ORG") {
      entry.orgScopedCount += 1;
    }
    if (!entry.description && row.description) {
      entry.description = row.description;
    }
  }

  return [...modules.values()].map(
    ({ orgScopedCount, slugCount, ...module }) => ({
      ...module,
      orgOnly: slugCount > 0 && orgScopedCount === slugCount,
    }),
  );
}
