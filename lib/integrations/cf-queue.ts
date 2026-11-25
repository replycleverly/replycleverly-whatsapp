import "server-only";

/**
 * Cloudflare Queues publisher for webhook delivery jobs. Publishing goes
 * through the REST API (Next.js has no queue binding); consumption is native —
 * the Worker in workers/webhook-consumer is bound to the queue as a consumer,
 * delivers each job, updates the webhook row's status, and retries with
 * exponential backoff (max 6 retries).
 *
 * Env (see .env.example): CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN
 * (Queues Edit permission), CLOUDFLARE_QUEUE_ID. Until all three are set,
 * isQueueConfigured() is false and dispatch falls back to direct delivery.
 */

type QueueConfig = {
  accountId: string;
  apiToken: string;
  queueId: string;
};

function getQueueConfig(): QueueConfig | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const queueId = process.env.CLOUDFLARE_QUEUE_ID?.trim();
  if (!accountId || !apiToken || !queueId) return null;
  return { accountId, apiToken, queueId };
}

export function isQueueConfigured(): boolean {
  return getQueueConfig() !== null;
}

/** Publish one message to the queue. Returns false on any failure. */
export async function publishQueueMessage(body: unknown): Promise<boolean> {
  const config = getQueueConfig();
  if (!config) return false;
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/queues/${config.queueId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body: JSON.stringify(body), content_type: "text" }),
    },
  );
  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
  } | null;
  return res.ok && json?.success !== false;
}
