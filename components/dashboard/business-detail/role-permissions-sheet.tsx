"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  addRolePermission,
  fetchRolePermissions,
  removeRolePermissionBySlug,
} from "@/lib/business/team-detail/actions";
import {
  type PermissionModule,
} from "@/lib/business/team-detail/permission-catalog";

type RolePermissionsSheetProps = {
  teamId: string;
  roleId: string | null;
  onClose: () => void;
};

export function RolePermissionsSheet({
  teamId,
  roleId,
  onClose,
}: RolePermissionsSheetProps) {
  const [loading, setLoading] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  // Data-driven from permission_slugs — fetched with the role data.
  const [catalog, setCatalog] = useState<readonly PermissionModule[]>([]);
  const [grantedSlugs, setGrantedSlugs] = useState<Set<string>>(new Set());
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!roleId) {
      return;
    }

    setLoading(true);
    fetchRolePermissions(roleId, teamId)
      .then((result) => {
        if (!result.ok) {
          toast.error(result.error);
          onClose();
          return;
        }

        setRoleName(result.role.name);
        setCanEdit(result.canEdit);
        setCatalog(result.catalog);
        setGrantedSlugs(
          new Set(
            result.assignments
              .filter((row) => row.isActive)
              .map((row) => row.permissionSlug),
          ),
        );
      })
      .finally(() => setLoading(false));
  }, [roleId, teamId, onClose]);

  function applyGrant(slug: string, grant: boolean) {
    if (!roleId) {
      return;
    }

    // Optimistic update so the matrix reflects the toggle immediately.
    setGrantedSlugs((current) => {
      const next = new Set(current);
      if (grant) {
        next.add(slug);
      } else {
        next.delete(slug);
      }
      return next;
    });

    setPendingSlug(slug);
    startTransition(async () => {
      const result = grant
        ? await addRolePermission(teamId, roleId, slug)
        : await removeRolePermissionBySlug(teamId, roleId, slug);

      setPendingSlug(null);

      if (result.error) {
        // Roll back the optimistic change on failure.
        setGrantedSlugs((current) => {
          const next = new Set(current);
          if (grant) {
            next.delete(slug);
          } else {
            next.add(slug);
          }
          return next;
        });
        toast.error(result.error);
      }
    });
  }

  function handleToggleView(module: PermissionModule, checked: boolean) {
    if (!module.viewSlug) return;
    if (checked) {
      applyGrant(module.viewSlug, true);
    } else {
      // Removing view also removes manage/export (both imply view).
      if (module.manageSlug && grantedSlugs.has(module.manageSlug)) {
        applyGrant(module.manageSlug, false);
      }
      if (module.exportSlug && grantedSlugs.has(module.exportSlug)) {
        applyGrant(module.exportSlug, false);
      }
      applyGrant(module.viewSlug, false);
    }
  }

  function handleToggleImplying(
    module: PermissionModule,
    slug: string,
    checked: boolean,
  ) {
    if (checked) {
      // Manage/export imply view: ensure view is granted too.
      if (module.viewSlug && !grantedSlugs.has(module.viewSlug)) {
        applyGrant(module.viewSlug, true);
      }
      applyGrant(slug, true);
    } else {
      applyGrant(slug, false);
    }
  }

  return (
    <Sheet open={roleId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto border-border sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="font-display text-foreground">
            {loading ? "Loading role…" : roleName}
          </SheetTitle>
          <SheetDescription className="text-muted-foreground">
            Choose what this role can do in each module. Granting Manage or
            Export also grants View.
          </SheetDescription>
        </SheetHeader>

        <p className="mt-2 text-xs text-muted-foreground">
          The changes will be applied to all the members of this role unless he
          has been added explicitly.
        </p>

        {loading ? (
          <div className="mt-6 space-y-3">
            <Skeleton className="h-10 w-full rounded-[10px]" />
            <Skeleton className="h-12 w-full rounded-[10px]" />
            <Skeleton className="h-12 w-full rounded-[10px]" />
            <Skeleton className="h-12 w-full rounded-[10px]" />
          </div>
        ) : (
          <div className="mt-6 overflow-hidden rounded-[12px] border border-border">
            <div className="grid grid-cols-[1fr_4rem_4rem_4rem] items-center gap-2 border-b border-border bg-surface-hover/50 px-4 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Module
              </span>
              <span className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                View
              </span>
              <span className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Manage
              </span>
              <span className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Export
              </span>
            </div>

            <div className="divide-y divide-border">
              {catalog.map((module) => {
                const viewChecked =
                  module.viewSlug !== null && grantedSlugs.has(module.viewSlug);
                const manageChecked =
                  module.manageSlug !== null &&
                  grantedSlugs.has(module.manageSlug);
                const exportChecked =
                  module.exportSlug !== null &&
                  grantedSlugs.has(module.exportSlug);
                const rowPending =
                  isPending &&
                  (pendingSlug === module.viewSlug ||
                    pendingSlug === module.manageSlug ||
                    pendingSlug === module.exportSlug);

                return (
                  <div
                    key={module.key}
                    className="grid grid-cols-[1fr_4rem_4rem_4rem] items-center gap-2 px-4 py-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="flex items-center gap-2 font-medium text-foreground">
                        {module.label}
                        {rowPending ? (
                          <Loader2
                            className="size-3.5 animate-spin text-muted-foreground"
                            aria-hidden
                          />
                        ) : null}
                      </p>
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
                          disabled={!canEdit || isPending}
                          onCheckedChange={(checked) =>
                            handleToggleView(module, checked === true)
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
                          disabled={!canEdit || isPending}
                          onCheckedChange={(checked) =>
                            handleToggleImplying(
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

                    <div className="flex justify-center">
                      {module.exportSlug ? (
                        <Checkbox
                          checked={exportChecked}
                          disabled={!canEdit || isPending}
                          onCheckedChange={(checked) =>
                            handleToggleImplying(
                              module,
                              module.exportSlug as string,
                              checked === true,
                            )
                          }
                          aria-label={`Export access for ${module.label}`}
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
        )}

        {!loading && !canEdit ? (
          <p className="mt-4 text-xs text-muted-foreground">
            You have read-only access to this role&apos;s permissions.
          </p>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
