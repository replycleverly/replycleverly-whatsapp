import "server-only";

import { and, eq, or, sql, type SQL } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { contacts } from "@/lib/db/schema";

import type { RetargetSegment } from "./engine";
import { phoneKey } from "./phone";
import type { ContactLike } from "./variables";

/**
 * Who may receive a WhatsApp marketing message. THIS is the only place that
 * decides it, and the rule is deliberately narrow:
 *
 *   a contact is eligible  <=>  explicitly opted in  AND  has a valid number
 *                               AND is not a duplicate of an earlier recipient.
 *
 * "unknown" (never recorded) is NOT eligible - silence is not consent - and
 * "opted_out" is never eligible. The campaign wizard shows the exclusion counts
 * so the sender can see exactly why someone is left out, and the sender re-checks
 * eligibility at send time (a customer who replies STOP while a campaign is
 * queued must not get the next message).
 */

export type AudienceFilter = {
  tags: string[];
  /**
   * Re-engage people from a PAST campaign by what happened to them. Applied on top of
   * the usual eligibility rules - someone who has since opted out is still excluded.
   */
  retarget?: { campaignId: string; segment: RetargetSegment } | null;
};

/** What "happened" means for each retarget choice. A closed whitelist: never user text. */
const RETARGET_SQL: Record<RetargetSegment, string> = {
  not_read: "r.status in ('sent','delivered')",
  not_delivered: "r.status in ('failed','unknown','sent')",
  failed: "r.status = 'failed'",
  read_not_clicked: "r.status = 'read' and r.clicked_at is null",
  not_clicked: "r.status in ('sent','delivered','read') and r.clicked_at is null",
  clicked: "r.clicked_at is not null",
  replied: "r.replied_at is not null",
  not_replied: "r.status in ('sent','delivered','read') and r.replied_at is null",
};

export function retargetCondition(teamId: string, f: NonNullable<AudienceFilter["retarget"]>): SQL {
  // The campaign must belong to THIS business, so another team's campaign id yields nobody.
  return sql`${contacts.id} in (
    select r.contact_id from campaign_recipients r join campaigns c on c.id = r.campaign_id
     where c.id = ${f.campaignId} and c.team_id = ${teamId} and c.channel = 'WHATSAPP'
       and r.contact_id is not null and ${sql.raw(RETARGET_SQL[f.segment])} )`;
}

export type AudienceExclusions = {
  /** No marketing consent recorded. */
  notOptedIn: number;
  /** Replied STOP (or was opted out by a team member). */
  optedOut: number;
  /** No phone number, or not a valid international number. */
  invalidPhone: number;
  /** Same number appears on more than one contact - sent once. */
  duplicate: number;
};

export type EligibleContact = ContactLike & {
  id: string;
  /** Digits only (the WhatsApp id), e.g. 97455123456. */
  digits: string;
};

export type Audience = {
  matched: number;
  eligible: EligibleContact[];
  exclusions: AudienceExclusions;
};

export function tagCondition(tags: string[]): SQL | undefined {
  const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  if (clean.length === 0) return undefined;
  // any-of: the contact carries at least one of the chosen tags
  return or(...clean.map((t) => sql`${contacts.tags} @> ${JSON.stringify([t])}::jsonb`));
}

export async function resolveAudience(
  teamId: string,
  filter: AudienceFilter,
): Promise<Audience> {
  const rows = await getDb()
    .select({
      id: contacts.id,
      name: contacts.name,
      phone: contacts.phone,
      email: contacts.email,
      country: contacts.country,
      metadata: contacts.metadata,
      status: contacts.waOptInStatus,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
        tagCondition(filter.tags),
        filter.retarget ? retargetCondition(teamId, filter.retarget) : undefined,
      ),
    )
    .orderBy(contacts.createdAt);

  const exclusions: AudienceExclusions = { notOptedIn: 0, optedOut: 0, invalidPhone: 0, duplicate: 0 };
  const seen = new Set<string>();
  const eligible: EligibleContact[] = [];

  for (const r of rows) {
    // Order matters: report the most actionable reason first.
    if (r.status === "opted_out") {
      exclusions.optedOut++;
      continue;
    }
    if (r.status !== "opted_in") {
      exclusions.notOptedIn++;
      continue;
    }
    const key = phoneKey(r.phone);
    if (!key) {
      exclusions.invalidPhone++;
      continue;
    }
    if (seen.has(key)) {
      exclusions.duplicate++;
      continue;
    }
    seen.add(key);
    eligible.push({
      id: r.id,
      name: r.name,
      phone: r.phone,
      email: r.email,
      country: r.country,
      metadata: r.metadata,
      digits: key,
    });
  }
  return { matched: rows.length, eligible, exclusions };
}

/** Every tag in use on the team's contacts, with how many contacts carry it. */
export async function getTeamTags(teamId: string): Promise<{ tag: string; count: number }[]> {
  const rows = (await getDb().execute(sql`
    select t.tag as tag, count(*)::int as count
    from ${contacts} c, jsonb_array_elements_text(c.tags) as t(tag)
    where c.team_id = ${teamId} and c.is_deleted = false
    group by t.tag
    order by count(*) desc, t.tag asc
    limit 200
  `)) as unknown as { tag: string; count: number }[];
  return rows.map((r) => ({ tag: r.tag, count: Number(r.count) }));
}
