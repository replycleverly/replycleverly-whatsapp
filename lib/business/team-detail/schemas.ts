import { z } from "zod";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/constants";

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .or(z.literal(""))
    .transform((value) => {
      const trimmed = value?.trim() ?? "";
      return trimmed.length > 0 ? trimmed : null;
    });

export const updateTeamOverviewSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Business name is required.")
    .max(120, "Business name must be 120 characters or fewer."),
  description: optionalText(2000),
  website: optionalText(500),
  email: z
    .union([
      z.literal(""),
      z.email("Enter a valid business email."),
    ])
    .transform((value) => (value === "" ? null : value)),
  phone: optionalText(40),
  address1: optionalText(200),
  address2: optionalText(200),
  country: optionalText(80),
});

export const addMemberSchema = z
  .object({
    email: z.email("Enter a valid email address."),
    displayName: z
      .string()
      .trim()
      .min(1, "Display name is required.")
      .max(80, "Display name must be 80 characters or fewer."),
    roleId: z.uuid("Select a role.").nullable().optional(),
    isActive: z.boolean(),
    isAdmin: z.boolean(),
    authMethod: z.enum(["email", "sso"]),
    password: z.string().optional(),
    repeatPassword: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.authMethod !== "email") {
      return;
    }

    if (!data.password || data.password.length < MIN_PASSWORD_LENGTH) {
      ctx.addIssue({
        code: "custom",
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
        path: ["password"],
      });
    }

    if (data.password !== data.repeatPassword) {
      ctx.addIssue({
        code: "custom",
        message: "Passwords do not match.",
        path: ["repeatPassword"],
      });
    }
  });

export const teamMemberAccessTypeSchema = z.enum([
  "Admin",
  "Live Agent",
  "Custom",
]);

export const addTeamMemberWithAccessSchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(1, "First name is required.")
    .max(60, "First name must be 60 characters or fewer."),
  lastName: z
    .string()
    .trim()
    .max(60, "Last name must be 60 characters or fewer.")
    .optional()
    .or(z.literal(""))
    .transform((value) => value?.trim() ?? ""),
  email: z.email("Enter a valid email address."),
  accessType: teamMemberAccessTypeSchema,
  // Permission slugs chosen in the matrix (catalog read/edit slugs). Ignored
  // for Admin (all permissions are granted automatically).
  permissionSlugs: z.array(z.string()).default([]),
  // Account scope. Only honored for Custom members: Admins are always ORG
  // (enforced server-side), Live Agents are always TEAM.
  userLevel: z.enum(["ORG", "TEAM"]).optional(),
  // Teams to assign a TEAM-level Custom member to (user_team_assignments).
  // Empty falls back to the currently selected team; ignored for ORG level.
  teamIds: z.array(z.uuid()).max(100).default([]),
});

export const updateMemberSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Display name is required.")
    .max(80, "Display name must be 80 characters or fewer."),
  roleId: z.uuid("Select a role.").nullable().optional(),
  isActive: z.boolean(),
});

/**
 * Full access edit for Settings → Members: display name, rank (admin/member),
 * account scope, home team and granted permission slugs. Role/level/slug
 * consistency (admin ⇒ ORG + full access) is enforced by the action.
 */
export const updateMemberAccessSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Display name is required.")
    .max(80, "Display name must be 80 characters or fewer."),
  role: z.enum(["admin", "member"]),
  userLevel: z.enum(["ORG", "TEAM"]),
  // Live-agent duty for ORG-level members: serves every business. Team-level
  // membership and agent duty are managed by assignMemberTeams instead.
  orgLevelAgent: z.boolean().default(false),
  // Catalog slugs granted in the matrix. Ignored for admins.
  permissionSlugs: z.array(z.string()).default([]),
});

/**
 * Assign-teams dialog: team membership and per-team live-agent duty for a
 * TEAM-level member (user_team_assignments is the single source of truth).
 */
export const assignMemberTeamsSchema = z.object({
  teamIds: z
    .array(z.uuid())
    .min(1, "Select at least one team.")
    .max(100),
  // Subset of teamIds; the member takes live chats for these teams.
  agentTeamIds: z.array(z.uuid()).max(100).default([]),
});

export const addRoleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Role name is required.")
    .max(80, "Role name must be 80 characters or fewer."),
  description: optionalText(500),
});

export const updateRoleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Role name is required.")
    .max(80, "Role name must be 80 characters or fewer."),
  description: optionalText(500),
  isActive: z.boolean(),
});

export const updateTeamBrandingSchema = z.object({
  brandingEnabled: z.boolean(),
  poweredByText: optionalText(120),
  website: optionalText(500),
  logoUrl: z
    .union([z.url("Enter a valid logo URL."), z.literal(""), z.null()])
    .optional()
    .transform((value) => {
      if (value === "" || value === undefined) {
        return null;
      }
      return value;
    }),
});

export const upsertTeamSsoProviderSchema = z
  .object({
    source: z.enum(["metadata_url", "metadata_xml"]),
    metadataUrl: z
      .union([z.url("Enter a valid metadata URL."), z.literal("")])
      .optional()
      .transform((value) => (value ? value : null)),
    metadataXml: z
      .string()
      .optional()
      .transform((value) => {
        const trimmed = value?.trim() ?? "";
        return trimmed.length > 0 ? trimmed : null;
      }),
    domains: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter a valid domain."),
      )
      .min(1, "Add at least one email domain."),
    attributeMapping: z.record(z.string(), z.unknown()).nullable().optional(),
    autoProvision: z.boolean(),
    defaultRoleId: z.uuid("Select a valid role.").nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.source === "metadata_url" && !data.metadataUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["metadataUrl"],
        message: "Metadata URL is required.",
      });
    }
    if (data.source === "metadata_xml" && !data.metadataXml) {
      ctx.addIssue({
        code: "custom",
        path: ["metadataXml"],
        message: "Metadata XML is required.",
      });
    }
  });

export type UpsertTeamSsoProviderInput = z.infer<
  typeof upsertTeamSsoProviderSchema
>;

export type UpdateTeamOverviewInput = z.infer<typeof updateTeamOverviewSchema>;
export type UpdateTeamBrandingInput = z.infer<typeof updateTeamBrandingSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type TeamMemberAccessType = z.infer<typeof teamMemberAccessTypeSchema>;
export type AddTeamMemberWithAccessInput = z.infer<
  typeof addTeamMemberWithAccessSchema
>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type UpdateMemberAccessInput = z.infer<typeof updateMemberAccessSchema>;
export type AddRoleInput = z.infer<typeof addRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
