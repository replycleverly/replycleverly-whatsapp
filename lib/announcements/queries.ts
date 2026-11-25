import "server-only";

/**
 * Reader for the live announcement banner / flash screen. The rows are WRITTEN
 * by the separate admin app; this module only reads them, which is why it lives
 * here and not under anything admin-shaped.
 */

import { and, desc, eq, isNull, lte, gte, or } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { announcements, type Announcement } from "@/lib/db/platform-schema";

export interface ActiveAnnouncements {
  banner: PublicAnnouncement | null;
  flash: PublicAnnouncement | null;
}

export interface PublicAnnouncement {
  id: string;
  type: "BANNER" | "FLASH";
  title: string | null;
  body: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  bgColor: string | null;
  dismissible: boolean;
  endsAt: string | null;
}

function toPublic(a: Announcement): PublicAnnouncement {
  return {
    id: a.id,
    type: a.type,
    title: a.title,
    body: a.body,
    imageUrl: a.imageUrl,
    linkUrl: a.linkUrl,
    linkLabel: a.linkLabel,
    bgColor: a.bgColor,
    dismissible: a.dismissible,
    endsAt: a.endsAt ? new Date(a.endsAt).toISOString() : null,
  };
}

/**
 * The currently-live banner and flash screen (active + within any scheduled
 * window). Consumed by the public /api/announcements endpoint that both the
 * marketing site and the dashboard app read.
 */
export async function getActiveAnnouncements(): Promise<ActiveAnnouncements> {
  if (!isDbConfigured()) return { banner: null, flash: null };
  const now = new Date();
  const rows = await getDb()
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.isActive, true),
        or(isNull(announcements.startsAt), lte(announcements.startsAt, now)),
        or(isNull(announcements.endsAt), gte(announcements.endsAt, now)),
      ),
    )
    .orderBy(desc(announcements.createdAt));

  const banner = rows.find((r) => r.type === "BANNER");
  const flash = rows.find((r) => r.type === "FLASH");
  return {
    banner: banner ? toPublic(banner) : null,
    flash: flash ? toPublic(flash) : null,
  };
}
