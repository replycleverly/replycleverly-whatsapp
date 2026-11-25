import "server-only";

import { createSign } from "node:crypto";

/**
 * Google Document AI OCR fallback.
 *
 * Used by the knowledge indexer as a high-accuracy fallback for PDFs/images
 * when Gemini's extraction comes back thin or empty (dense tables, forms,
 * invoices, low-quality scans, skewed images). Off by default — only runs when
 * all env vars below are set, so nothing breaks before it's configured.
 *
 * Required env (add in Vercel):
 *   GOOGLE_DOCAI_PROJECT_ID    GCP project id
 *   GOOGLE_DOCAI_LOCATION      processor region: "us" or "eu"
 *   GOOGLE_DOCAI_PROCESSOR_ID  the Document OCR processor id
 *   GOOGLE_DOCAI_CLIENT_EMAIL  service-account email
 *   GOOGLE_DOCAI_PRIVATE_KEY   service-account private key (PEM; \n escaped ok)
 *
 * Auth is done by signing a JWT with the service-account key and exchanging it
 * for an OAuth token — no extra SDK dependency.
 */

const MAX_OCR_CHARS = 30000;

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/** True when Document AI is fully configured. */
export function hasDocumentAi(): boolean {
  return Boolean(
    env("GOOGLE_DOCAI_PROJECT_ID") &&
      env("GOOGLE_DOCAI_LOCATION") &&
      env("GOOGLE_DOCAI_PROCESSOR_ID") &&
      env("GOOGLE_DOCAI_CLIENT_EMAIL") &&
      env("GOOGLE_DOCAI_PRIVATE_KEY"),
  );
}

let cachedToken: { token: string; exp: number } | null = null;

/** Mint (and cache) a cloud-platform access token from the service account. */
async function getAccessToken(): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 60 > now) return cachedToken.token;

  const clientEmail = env("GOOGLE_DOCAI_CLIENT_EMAIL");
  const privateKey = env("GOOGLE_DOCAI_PRIVATE_KEY")?.replace(/\\n/g, "\n");
  if (!clientEmail || !privateKey) return null;

  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  const signingInput = `${b64(header)}.${b64(claims)}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256")
      .update(signingInput)
      .sign(privateKey, "base64url");
  } catch {
    return null;
  }
  const assertion = `${signingInput}.${signature}`;

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    cachedToken = {
      token: data.access_token,
      exp: now + (data.expires_in ?? 3600),
    };
    return cachedToken.token;
  } catch {
    return null;
  }
}

/**
 * Run a document/image buffer through Document AI OCR and return its text, or
 * null on any failure (so callers fall back to whatever Gemini produced). Sync
 * processing handles up to ~15 pages / ~20MB; larger docs return null.
 */
export async function extractWithDocumentAi(
  buf: Buffer,
  mimeType: string,
): Promise<string | null> {
  if (!hasDocumentAi()) return null;
  const projectId = env("GOOGLE_DOCAI_PROJECT_ID")!;
  const location = env("GOOGLE_DOCAI_LOCATION")!;
  const processorId = env("GOOGLE_DOCAI_PROCESSOR_ID")!;

  const token = await getAccessToken();
  if (!token) return null;

  const endpoint =
    `https://${location}-documentai.googleapis.com/v1/projects/${projectId}` +
    `/locations/${location}/processors/${processorId}:process`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        skipHumanReview: true,
        rawDocument: { content: buf.toString("base64"), mimeType },
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { document?: { text?: string } };
    const text = (data.document?.text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_OCR_CHARS);
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
