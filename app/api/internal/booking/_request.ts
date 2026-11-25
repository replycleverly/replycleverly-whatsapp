import { NextResponse } from "next/server";

import { isAuthorized, UUID_RE } from "./_auth";

/**
 * The preamble every booking endpoint shares: the key must be configured and
 * present, the body must be JSON, and teamId must be a uuid. Returns the parsed
 * body or the response to send instead.
 */
export async function readBookingRequest(
  req: Request,
): Promise<{ ok: true; body: Record<string, unknown>; teamId: string } | { ok: false; response: Response }> {
  if (!process.env.RC_API_KEY?.trim()) {
    return { ok: false, response: NextResponse.json({ error: "RC_API_KEY is not configured." }, { status: 503 }) };
  }
  if (!isAuthorized(req)) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Invalid JSON." }, { status: 400 }) };
  }

  const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";
  if (!UUID_RE.test(teamId)) {
    return { ok: false, response: NextResponse.json({ error: "teamId is required." }, { status: 400 }) };
  }

  return { ok: true, body, teamId };
}

export function uuidField(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === "string" && UUID_RE.test(value.trim()) ? value.trim() : null;
}

export function textField(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
