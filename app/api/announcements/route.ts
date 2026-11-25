import { NextResponse } from "next/server";

import { getActiveAnnouncements } from "@/lib/announcements/queries";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/**
 * Public endpoint returning the live banner + flash screen. Read by both the
 * marketing site (cross-origin) and the dashboard app. Cached briefly at the
 * edge so a publish appears within ~1 minute without hammering the DB.
 */
export async function GET() {
  let data: Awaited<ReturnType<typeof getActiveAnnouncements>> = {
    banner: null,
    flash: null,
  };
  try {
    data = await getActiveAnnouncements();
  } catch {
    /* return empty on any error so consumers degrade gracefully */
  }
  return NextResponse.json(data, {
    headers: {
      ...CORS,
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
