import { NextResponse } from "next/server";

import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { authenticateApiKey } from "@/lib/integrations/api-auth";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, x-api-key, Content-Type",
};

/**
 * Public API: returns the authenticated account's basic profile. Serves as the
 * canonical "is my key working" check for customers integrating our API into
 * their own systems. Authenticate with `Authorization: Bearer rc_live_…`.
 */
export async function GET(request: Request) {
  const auth = await authenticateApiKey(request);
  if (!auth) {
    return NextResponse.json(
      { error: "Invalid or missing API key." },
      { status: 401, headers: CORS },
    );
  }
  let org: { id: string; name: string | null; plan: string | null } | null =
    null;
  if (isDbConfigured()) {
    const [row] = await getDb()
      .select({
        id: organizations.id,
        name: organizations.name,
        plan: organizations.orgPlanId,
      })
      .from(organizations)
      .where(eq(organizations.id, auth.orgId))
      .limit(1);
    org = row ?? null;
  }
  return NextResponse.json(
    {
      orgId: auth.orgId,
      teamId: auth.teamId,
      scope: auth.scope,
      business: org,
    },
    { headers: CORS },
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
