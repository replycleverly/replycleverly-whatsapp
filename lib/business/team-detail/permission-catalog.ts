/**
 * Shared types for the permission catalog.
 *
 * The catalog itself is DATA-DRIVEN: modules are built from the
 * permission_slugs table (see permission-catalog-db.ts) — grouped by
 * `category`, ordered by `sort_order`, with the module description taken
 * from the `.view` slug. There is no hardcoded module list; adding a
 * permission is a permission_slugs insert, no code change.
 *
 * NOTE: This file must remain a plain (non-"use server") module so the types
 * and constants can be imported on both the client and server.
 */

export type PermissionModule = {
  /** Stable identifier for the module (the permission_slugs category). */
  key: string;
  /** Human-readable module name shown in the matrix. */
  label: string;
  /** Optional helper text describing what the module covers. */
  description: string | null;
  /** Slug granted for view access; null when the module is manage-only. */
  viewSlug: string | null;
  /** Slug granted for manage (CRUD) access; null when the module is view-only. */
  manageSlug: string | null;
  /** Slug granted for exporting the module's data; null when not exportable. */
  exportSlug: string | null;
  /** Grantable to ORG-level members only (permission_slugs.allowed_scope). */
  orgOnly?: boolean;
};

/** The dedicated permission for adding organization members. */
export const MEMBERS_MANAGE_SLUG = "members.manage";
