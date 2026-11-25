import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/lib/db";
import {
  organizations,
  planPermissions,
  planPermissionsAssignment,
  teams,
} from "@/lib/db/schema";

const TOKENIZATION_PERMISSION_CODE = "data_tokenization_enabled";

const ENTITY_TYPES = [
  "PERSON",
  "PHONE_NUMBER",
  "EMAIL_ADDRESS",
  "LOCATION",
  "CREDIT_CARD",
  "DATE_TIME",
  "QA_NATIONAL_ID",
] as const;

/**
 * Shape of `teams.tokenization_config`. The admin panel writes it; this module
 * only reads. `secretId` points at a row in Supabase Vault (vault.secrets); the
 * credential itself never lives in this column.
 */
export const tokenizationConfigSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z
    .url()
    .refine((value) => value.startsWith("https://"), "Vault URL must be HTTPS"),
  authMode: z.enum(["bearer", "mtls"]),
  secretId: z.uuid(),
  timeoutMs: z.number().int().min(100).max(10_000).default(1_500),
  entities: z.array(z.enum(ENTITY_TYPES)).default([...ENTITY_TYPES]),
  failureMode: z
    .object({
      inbound: z.enum(["queue", "holding_reply"]).default("queue"),
      outbound: z.literal("queue").default("queue"),
    })
    .default({ inbound: "queue", outbound: "queue" }),
});

export type TokenizationConfig = z.infer<typeof tokenizationConfigSchema>;

/**
 * - `off`: tokenization does not apply (plan lacks it, or no enabled config).
 * - `on`: both gates pass; use `config`.
 * - `error`: the state could not be determined, or the stored config is
 *   invalid. Callers must NOT fall back to plaintext handling: hold the
 *   message. Unlike the other plan reads, this one never fails open.
 */
export type TeamTokenization =
  | { status: "off" }
  | { status: "on"; config: TokenizationConfig }
  | { status: "error"; reason: "read_failed" | "invalid_config" };

/** Whether the team's plan grants `data_tokenization_enabled` (literal `true`). */
async function isPlanEntitled(teamId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({
      value:
        sql<string>`lower(trim(COALESCE(${planPermissionsAssignment.limitValue}, ${planPermissions.defaultValue}, '')))`,
    })
    .from(teams)
    .innerJoin(organizations, eq(organizations.id, teams.orgId))
    .innerJoin(
      planPermissions,
      and(
        eq(planPermissions.permissionCode, TOKENIZATION_PERMISSION_CODE),
        eq(planPermissions.isActive, true),
      ),
    )
    .leftJoin(
      planPermissionsAssignment,
      and(
        eq(planPermissionsAssignment.permissionCode, planPermissions.permissionCode),
        eq(planPermissionsAssignment.planId, organizations.orgPlanId),
        eq(planPermissionsAssignment.isActive, true),
      ),
    )
    .where(eq(teams.id, teamId))
    .limit(1);

  return row?.value === "true";
}

/**
 * Resolves whether a business tokenizes personal data. Requires the plan
 * permission AND an enabled, valid `tokenization_config`. Never throws.
 */
export async function getTeamTokenization(
  teamId: string,
): Promise<TeamTokenization> {
  try {
    const [row] = await getDb()
      .select({ config: teams.tokenizationConfig })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1);

    if (!row?.config) return { status: "off" };
    if (!(await isPlanEntitled(teamId))) return { status: "off" };

    const parsed = tokenizationConfigSchema.safeParse(row.config);
    if (!parsed.success) return { status: "error", reason: "invalid_config" };
    return parsed.data.enabled
      ? { status: "on", config: parsed.data }
      : { status: "off" };
  } catch {
    return { status: "error", reason: "read_failed" };
  }
}
