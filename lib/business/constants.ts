/**
 * Business settings pages are gated by the Settings category
 * (`settings.view` / `settings.manage`). Creating and editing businesses
 * are both "manage" operations.
 */
export const BUSINESS_PERMISSIONS = {
  VIEW: "settings.view",
  CREATE: "settings.manage",
  EDIT: "settings.manage",
} as const;

export const PLAN_PERMISSION = {
  MAX_VENDOR_CLIENTS: "max_vendor_clients",
};

export type BusinessPermissionSlug =
  (typeof BUSINESS_PERMISSIONS)[keyof typeof BUSINESS_PERMISSIONS];

export const BUSINESS_SETTINGS_PATH = "/dashboard/settings/business";
