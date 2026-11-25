import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  campaigns,
  campaignRecipients,
  type CampaignRow,
  type CampaignRecipientRow,
} from "@/lib/db/schema";

export type CampaignStatusFilter =
  | "ALL"
  | "DRAFT"
  | "SCHEDULED"
  | "SENDING"
  | "SENT"
  | "PAUSED"
  | "FAILED";

const CAMPAIGNS_LIMIT = 200;

export async function getCampaignsForTeam(
  teamId: string,
  status: CampaignStatusFilter = "ALL",
): Promise<CampaignRow[]> {
  const db = getDb();
  const filters = [eq(campaigns.teamId, teamId), eq(campaigns.isDeleted, false)];
  if (status !== "ALL") filters.push(eq(campaigns.status, status));
  return db
    .select()
    .from(campaigns)
    .where(and(...filters))
    .orderBy(desc(campaigns.createdAt))
    .limit(CAMPAIGNS_LIMIT);
}

export type CampaignDetail = {
  campaign: CampaignRow;
  recipients: CampaignRecipientRow[];
};

export async function getCampaignDetail(
  teamId: string,
  campaignId: string,
): Promise<CampaignDetail | null> {
  const db = getDb();
  const [campaign] = await db
    .select()
    .from(campaigns)
    .where(
      and(
        eq(campaigns.id, campaignId),
        eq(campaigns.teamId, teamId),
        eq(campaigns.isDeleted, false),
      ),
    )
    .limit(1);
  if (!campaign) return null;

  const recipients = await db
    .select()
    .from(campaignRecipients)
    .where(eq(campaignRecipients.campaignId, campaignId))
    .limit(1000);

  return { campaign, recipients };
}
