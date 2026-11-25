"use client";

import { useState } from "react";
import { Search } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { type PermissionModule } from "@/lib/business/team-detail/permission-catalog";

type PermissionMatrixProps = {
  /** Modules to render — data-driven from the permission_slugs table. */
  catalog: PermissionModule[];
  /** Currently granted catalog slugs. */
  granted: Set<string>;
  onChange: (next: Set<string>) => void;
  disabled?: boolean;
  /** Render every box checked and locked (admin preview). */
  allGranted?: boolean;
  /** Show org-only modules (allowed_scope 'ORG'); off for TEAM-level members. */
  includeOrgOnly?: boolean;
};

/**
 * The module × (View / Manage) grant matrix shared by the add and
 * edit member dialogs. Manage implies view; removing view removes both.
 * The Export column is intentionally hidden from the UI, but the export
 * slug is still cleared alongside view so stored grants stay consistent.
 */
export function PermissionMatrix({
  catalog,
  granted,
  onChange,
  disabled = false,
  allGranted = false,
  includeOrgOnly = true,
}: PermissionMatrixProps) {
  const [search, setSearch] = useState("");

  function toggleView(module: PermissionModule, checked: boolean) {
    if (!module.viewSlug) return;
    const next = new Set(granted);
    if (checked) {
      next.add(module.viewSlug);
    } else {
      next.delete(module.viewSlug);
      if (module.manageSlug) {
        next.delete(module.manageSlug);
      }
      if (module.exportSlug) {
        next.delete(module.exportSlug);
      }
    }
    onChange(next);
  }

  function toggleImplying(
    module: PermissionModule,
    slug: string,
    checked: boolean,
  ) {
    const next = new Set(granted);
    if (checked) {
      next.add(slug);
      if (module.viewSlug) {
        next.add(module.viewSlug);
      }
    } else {
      next.delete(slug);
    }
    onChange(next);
  }

  const locked = disabled || allGranted;
  const query = search.trim().toLowerCase();
  const modules = catalog
    .filter((module) => includeOrgOnly || !module.orgOnly)
    .filter(
      (module) =>
        query.length === 0 ||
        module.label.toLowerCase().includes(query) ||
        (module.description?.toLowerCase().includes(query) ?? false),
    );

  return (
    <div className="overflow-hidden rounded-[12px] border border-border">
      <div className="border-b border-border p-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search modules…"
            className="h-9 rounded-[10px] border-border pl-9"
            aria-label="Search permission modules"
          />
        </div>
      </div>
      <div className="grid grid-cols-[1fr_4rem_4rem] items-center gap-2 border-b border-border bg-surface-hover/50 px-4 py-2.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Module
        </span>
        <span className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          View
        </span>
        <span className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Manage
        </span>
      </div>
      <div className="divide-y divide-border">
        {modules.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            No modules match &quot;{search.trim()}&quot;.
          </p>
        ) : null}
        {modules.map((module) => {
          const viewChecked =
            module.viewSlug !== null &&
            (allGranted || granted.has(module.viewSlug));
          const manageChecked =
            module.manageSlug !== null &&
            (allGranted || granted.has(module.manageSlug));
          return (
            <div
              key={module.key}
              className="grid grid-cols-[1fr_4rem_4rem] items-center gap-2 px-4 py-3"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium text-foreground">{module.label}</p>
                {module.description ? (
                  <p className="text-xs text-muted-foreground">
                    {module.description}
                  </p>
                ) : null}
              </div>
              <div className="flex justify-center">
                {module.viewSlug ? (
                  <Checkbox
                    checked={viewChecked}
                    disabled={locked}
                    onCheckedChange={(checked) =>
                      toggleView(module, checked === true)
                    }
                    aria-label={`View access for ${module.label}`}
                  />
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
              <div className="flex justify-center">
                {module.manageSlug ? (
                  <Checkbox
                    checked={manageChecked}
                    disabled={locked}
                    onCheckedChange={(checked) =>
                      toggleImplying(
                        module,
                        module.manageSlug as string,
                        checked === true,
                      )
                    }
                    aria-label={`Manage access for ${module.label}`}
                  />
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
