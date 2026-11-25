import "server-only";

/**
 * Transactional staff mail, delivered by the `rc-email-sender` worker
 * (workers/rc-email-sender) through the Cloudflare Email Service binding. The
 * dashboard holds no Cloudflare credential: it only needs
 *
 *   EMAIL_WORKER_URL   the worker's URL (no trailing slash needed)
 *   CRON_SECRET        shared bearer secret; must equal the worker's CRON_SECRET
 *
 * The sender address is fixed inside the worker. Customer-facing mail goes
 * through the team's own SMTP / Resend paths, not this.
 */

export type CloudflareEmail = {
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
};

export type CloudflareEmailResult = { ok: true } | { ok: false; error: string };

export function isCloudflareEmailConfigured(): boolean {
  return Boolean(process.env.EMAIL_WORKER_URL?.trim() && process.env.CRON_SECRET?.trim());
}

/** Split a comma/semicolon/whitespace separated env list into addresses. */
export function parseEmailList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry));
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Never throws. The error string is safe to log (it carries no credential). */
export async function sendCloudflareEmail(
  email: CloudflareEmail,
): Promise<CloudflareEmailResult> {
  const baseUrl = process.env.EMAIL_WORKER_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  if (!baseUrl || !secret) {
    return {
      ok: false,
      error: "Email worker is not configured (EMAIL_WORKER_URL / CRON_SECRET).",
    };
  }
  if (email.to.length === 0) return { ok: false, error: "No recipients." };

  try {
    const res = await fetch(`${baseUrl}/send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(email),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      return { ok: false, error: `HTTP ${res.status} ${detail}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Send failed." };
  }
}
