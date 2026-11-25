import "server-only";

import { headers } from "next/headers";

export type ClientLocation = {
  city: string | null;
  /** ISO 3166-1 alpha-2 code, e.g. "US". */
  country: string | null;
};

export type ClientInfo = {
  ipAddress: string | null;
  userAgent: string | null;
  location: ClientLocation;
};

/** Geo headers are percent-encoded on some platforms (e.g. Vercel city names). */
function decodeGeoHeader(value: string | null): string | null {
  if (!value?.trim()) return null;
  try {
    return decodeURIComponent(value.trim());
  } catch {
    return value.trim();
  }
}

/**
 * Best-effort caller IP/user-agent/geo for the in-flight server action or
 * route handler. `x-forwarded-for` may carry a proxy chain — the first entry
 * is the original client. City/country come from CDN geo headers (Vercel
 * `x-vercel-ip-*`, Cloudflare `cf-ip*` with the visitor-location managed
 * transform). Returns nulls when headers are unavailable (e.g. a cron or
 * background job with no request context) or the platform provides no geo.
 */
export async function getClientInfo(): Promise<ClientInfo> {
  const headerList = await headers();

  const forwardedFor = headerList.get("x-forwarded-for");
  const ipAddress =
    forwardedFor?.split(",")[0]?.trim() ||
    headerList.get("x-real-ip")?.trim() ||
    null;

  const userAgent = headerList.get("user-agent");

  const city = decodeGeoHeader(
    headerList.get("x-vercel-ip-city") ?? headerList.get("cf-ipcity"),
  );
  const countryRaw = decodeGeoHeader(
    headerList.get("x-vercel-ip-country") ?? headerList.get("cf-ipcountry"),
  );
  // Cloudflare sends "XX"/"T1" for unknown or Tor exit addresses.
  const country =
    countryRaw && countryRaw !== "XX" && countryRaw !== "T1"
      ? countryRaw.toUpperCase()
      : null;

  return {
    ipAddress: ipAddress || null,
    userAgent: userAgent || null,
    location: { city, country },
  };
}
