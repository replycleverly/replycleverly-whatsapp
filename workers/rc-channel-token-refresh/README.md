# rc-channel-token-refresh

Channel token re-mirror scheduler: **Cron Trigger (every 6 hours) → batched
loop over the dashboard's `/api/cron/refresh-channel-tokens` endpoint.**

Chat channels connected through Nango OAuth keep their provider token in
Supabase Vault, where the chat worker reads it. Nango refreshes tokens, but
sends **no webhook on a successful refresh**, so nothing updates the Vault copy.
Meta Page tokens never expire, so that's fine for Instagram/Messenger — but a
TikTok access token lives **24 hours**. This worker re-mirrors those tokens
every 6 hours so a TikTok channel never goes quiet. All the Nango/Vault logic
lives in the dashboard (`lib/channels/token-refresh.ts`); this worker only
*drives* it.

## Flow

```
Cron Trigger (0 */6 * * *)
        │
        ▼
this worker ──► POST {APP_URL}/api/cron/refresh-channel-tokens?limit=25          (batch 1)
            ──► POST …?limit=25&cursor=<last nango connection id>                (batch 2)
            ──► …repeat until the response says done: true
                or the 10-minute run budget is hit (leftovers roll to the next run)
```

The endpoint selects the distinct `nango_connection_id`s of
`channel_connections` rows with `auth_provider = 'nango'` on a short-lived-token
channel (`SHORT_LIVED_TOKEN_CHANNELS`, today just `tiktok`), and for each calls
`remirrorNangoConnection`: read the connection from Nango (which refreshes the
token), derive the channel credentials, rewrite the Vault secret.

The first batch of each run also copies every Nango channel's **platform app
secret** from its Nango integration into Vault (`channel_app_<channel>`), which
the chat worker verifies inbound webhooks with. A `platform_app_secret_sync_incomplete`
warning means a channel's secret couldn't be copied — its OAuth webhooks are
being rejected until it is (check the Nango integration and that
`NANGO_SECRET_KEY` has `environment:integrations:read_credentials`).

A refresh that **fails** (the business revoked access) is not this worker's
concern: Nango's auth webhook reports it to `/api/nango/webhook`, which flags the
rows so the integrations card shows "Reconnect".

## Config

| Env         | `APP_URL`                       |
| ----------- | ------------------------------- |
| dev         | `https://replycleverly.xyz`     |
| staging     | `https://app.replycleverly.xyz` |
| production  | `https://app.replycleverly.com` |

### Secrets

- `CRON_SECRET` — must match the dashboard's `CRON_SECRET` env. Pushed by
  `.github/workflows/deploy-channel-token-refresh.yml` from the GitHub
  environment; the endpoint refuses to run when it is unset.

## Deploy

Push to `master` touching this directory deploys production; staging is a
manual dispatch of **Deploy channel token refresh** from any branch.
