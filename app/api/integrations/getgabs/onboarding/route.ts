import { NextResponse, type NextRequest } from "next/server";

import { buildMetaSignupUrl } from "@/lib/channels/getgabs/onboarding-link";

export const dynamic = "force-dynamic";

/**
 * GET /api/integrations/getgabs/onboarding?team=<teamId>
 *
 * Opened in a NEW TAB by the WhatsApp connect panel. Authenticates the viewer,
 * mints a GetGabs session and 302s to GetGabs' Meta signup page, so the session
 * token travels in the redirect and never reaches the page's JavaScript.
 */
export async function GET(request: NextRequest) {
  const teamId = request.nextUrl.searchParams.get("team") ?? "";
  const result = await buildMetaSignupUrl(teamId);
  if (!result.ok) {
    return new NextResponse(result.error, {
      status: result.status,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" },
    });
  }
  const response = NextResponse.redirect(result.url, 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
