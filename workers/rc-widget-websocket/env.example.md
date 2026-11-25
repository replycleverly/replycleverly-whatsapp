# Environment Variables

Use the following environment variables to run this project.

## Example Values

```env
WIDGET_SESSION_SECRET=your_secret_key_here
GEMINI_API_KEY=your_gemini_api_key_here
SUPABASE_SERVICE_KEY=sb_secret_random_string
DEEPSEEK_API_KEY=sk-deepseek_api_key
OPENAI_API_KEY=sk-openai_api_key
RC_API_KEY=your_trusted_server_api_key
R2_PUBLIC_URL=https://attachments.example.com
APP_BASE_URL=http://localhost:3000
VERCEL_PROTECTION_BYPASS=
NODE_ENV=development
```

## Variable Reference

| Variable                | Description                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `WIDGET_SESSION_SECRET` | Secret used to sign and verify widget session or conversation tokens. Use a long random value in production.                    |
| `GEMINI_API_KEY`        | API key used to authenticate requests to Gemini services.                                                                       |
| `SUPABASE_SERVICE_KEY`  | Supabase service role key used for server-side privileged operations. Keep this secret and never expose it to client-side code. |
| `R2_PUBLIC_URL`         | Public base URL for attachment files served from R2 (custom domain or `r2.dev` URL, without trailing slash).                    |
| `DEEPSEEK_API_KEY`      | API key used to authenticate requests to Deepseek services — the PRIMARY intent engine (classification, escalation detection).   |
| `OPENAI_API_KEY`        | Optional. Fallback intent engine, used only when DeepSeek does not answer (HTTP error, network failure, timeout, unusable output). Unset = no fallback: a DeepSeek outage means requests for a human agent are answered by the bot instead of being escalated, because the answer engine has no escalation path. Model is `OPENAI_INTENT_MODEL` (a wrangler var, default `gpt-4.1-nano`). |
| `EXTERNAL_API_PLANNER`  | Optional wrangler var. Which planner picks External API operations: unset or `json` = the JSON-prompt planner (default); `tools` = native Gemini function calling; `shadow` = run both, log the difference as `planner_shadow`, act on the JSON one (doubles the planner's model calls, so staging or short samples only). Set from the `EXTERNAL_API_PLANNER` GitHub environment variable on deploy. |
| `CONTACT_CAPTURE`       | Optional wrangler var. How the answer model reports the details a customer volunteers (name, email, phone, custom data-collection fields): unset or `json` = two fields of its JSON answer (default); `tools` = it calls `save_contact_details` (a function call). Values go through the same sanitizers either way. In `tools` mode a turn that only calls the function costs one extra model call. Set from the `CONTACT_CAPTURE` GitHub environment variable on deploy. |
| `KNOWLEDGE_TOOL`        | Optional wrangler var. Lets the answer model search the knowledge base again with its own wording (synonyms, another language) before it says it has no information: unset = off (default); `tools` = it may call `search_knowledge`, at most 2 searches per answer. The first retrieval is unchanged; each tool round costs one extra model call. Ranked retrieval only (not the whole-KB fallback). Set from the `KNOWLEDGE_TOOL` GitHub environment variable on deploy. |
| `RC_API_KEY`            | API key for trusted-server calls to internal endpoints (sent via `X-RC-API-KEY` header). Must match the dashboard's `RC_API_KEY`. |
| `APP_BASE_URL`          | Dashboard origin (no trailing slash). Used for `POST /api/internal/ticket-alert` (the "Email my team" ticket alert, sent by the app over the business's own SMTP — unset = skipped, logged, never fatal) and for `POST /api/internal/booking/*` (chat appointment booking — unset = the customer is told times can't be checked and is handed to a person). |
| `VERCEL_PROTECTION_BYPASS` | Only for dashboards behind Vercel Deployment Protection (staging/preview): the project's **Protection Bypass for Automation** secret, sent as `x-vercel-protection-bypass`. Without it Vercel answers the ticket-alert POST with a 401 "Protected deployment" before the route runs. Leave unset for an unprotected production dashboard. |
| `NODE_ENV`              | Node environment                                                                                                                |

## R2 Setup

Both buckets are Worker bindings (`wrangler.jsonc`) — no R2 access keys are involved.

1. **Chat attachments** — create `rc-widget-attachments` (staging: `rc-uploads-qa`), bound as `ATTACHMENTS_BUCKET`. Enable public access via a custom domain or R2.dev subdomain, then set `R2_PUBLIC_URL` in `wrangler.jsonc` vars (or `.dev.vars` for local dev).
2. **Voice-call recordings** — create `rc-voice-recordings` (staging: `rc-voice-recordings-qa`), bound as `VOICE_RECORDINGS_BUCKET`. Keep it **private**: no custom domain, no R2.dev subdomain. The dashboard serves recordings to agents through short-lived signed links.
3. Create both buckets before deploying — a binding to a bucket that does not exist fails the deploy.

## Security Notes

- Do not commit real secrets to version control.
- Rotate any key immediately if it is exposed.
- Store production secrets using your deployment platform's secret manager.
