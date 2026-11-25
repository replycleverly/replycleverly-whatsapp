# Widget local test environment

Runs the real chat widget (`widget/src/script.js` + `public/widget/frame.html`) against a
locally running worker, reproducing the production three-origin layout:

| Origin                  | Role                                              |
| ----------------------- | ------------------------------------------------- |
| `http://localhost:5502` | Fake customer website embedding the widget script |
| `http://localhost:3001` | Widget iframe host (`frame.html`)                 |
| `http://localhost:8787` | The worker (`wrangler dev`) — REST + WebSocket    |

## Usage

```bash
# terminal 1 — the worker
npm run dev

# terminal 2 — the widget test site
npm run test:widget
```

Then open <http://localhost:5502> and chat. Messages flow through the real
widget path: config bootstrap → session token → WebSocket + REST POST into the
ChatRoom Durable Object.

## Options

```bash
node local-test/serve.mjs \
  --token widget_xxx \            # chatbot_scripts.widget_token (default: seeded dev token)
  --worker http://localhost:8787 \
  --site-port 5502 --frame-port 3001
```

The token must reference an **active** row in `chatbot_scripts` whose team is
active, in the Supabase project the worker's dev env points at
(`wrangler.jsonc` → `env.dev.vars.SUPABASE_URL`). Insert one with:

```sql
insert into chatbot_scripts (team_id, name, widget_token, collect_user_info, is_active)
values ('<team-uuid>', 'Local dev widget test', 'widget_<random>', false, true);
```

## Notes

- Nothing is copied or built: `script.js` is read from `widget/src/` on every
  request with the build-time defines (`RC_WIDGET_API_BASE` /
  `RC_WIDGET_WS_BASE` / `RC_WIDGET_FRAME_ORIGIN`) declared ahead of it, pointed
  at localhost, so edits to the widget source apply on browser refresh.
- If the widget reports **"Widget disabled"** on a valid token, the worker's
  `SUPABASE_SERVICE_KEY` in `.env` probably belongs to a different Supabase
  project than the dev `SUPABASE_URL`. Restart `wrangler dev` after fixing —
  it does not hot-reload `.env`.
- The widget stores its conversation per token in `localStorage`
  (`rc_<token>_conversation_id`); clear it to start a fresh conversation.
