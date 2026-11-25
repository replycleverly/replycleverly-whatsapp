-- AI labelling — platform-wide kill switch.
--
-- The chat worker (workers/rc-widget-websocket, utils/ai-labelling-runner.ts)
-- lets the AI apply a team's EXISTING labels to a conversation, for labels that
-- have an ai_hint. This row lets an operator stop that for every business at
-- once. A missing row or a failed read means ON (code default), so this seed
-- changes nothing about behaviour on its own.
--
-- Deploy ordering: none. The worker treats the row as optional, so this can land
-- before or after the worker.
--
-- ON CONFLICT DO NOTHING, never DO UPDATE: re-running must not resurrect `true`
-- over a deliberate `false`.
insert into public.app_config (key, value, description)
values (
  'labels.ai_enabled',
  'true'::jsonb,
  'Platform-wide switch for AI labelling. Set to false to stop the chat worker applying labels to conversations for every business at once — use if the model starts mislabelling. Labels already applied and manual labelling are untouched. Per-label opt-in: conversation_labels.ai_hint.'
)
on conflict (key) do nothing;
