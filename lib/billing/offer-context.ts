import "server-only";

import { headers } from "next/headers";

import { getClientInfo } from "@/lib/request/client-info";
import type { OfferContext } from "@/lib/db/platform-schema";

/** Coarse device class from a user-agent string. Best effort, never exact. */
export function deviceFromUserAgent(ua: string | null): OfferContext["device"] {
  if (!ua) return "unknown";
  if (/bot|crawl|spider|slurp/i.test(ua)) return "bot";
  if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android/i.test(ua)) return "mobile";
  return "desktop";
}

/**
 * The in-flight request as an offer audit entry: IP, the site it was made on,
 * device and location. Returns null outside a request (cron, background job) or
 * if headers can't be read — callers treat the audit trail as best effort and
 * must never fail a checkout over it.
 */
export async function getOfferContext(): Promise<OfferContext | null> {
  try {
    const [info, h] = await Promise.all([getClientInfo(), headers()]);
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const proto = h.get("x-forwarded-proto") ?? "https";
    const website = h.get("origin") ?? (host ? `${proto}://${host}` : null);
    return {
      at: new Date().toISOString(),
      ip: info.ipAddress,
      website,
      device: deviceFromUserAgent(info.userAgent),
      userAgent: info.userAgent,
      country: info.location.country,
      city: info.location.city,
    };
  } catch {
    return null;
  }
}
