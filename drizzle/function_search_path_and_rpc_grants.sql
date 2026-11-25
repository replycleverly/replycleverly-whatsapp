-- ReplyCleverly — fix Supabase linter findings:
--   * function_search_path_mutable (7 functions): pin search_path so a caller
--     can't hijack unqualified references by pre-setting their own path.
--     The six plpgsql functions schema-qualify every table they touch, so
--     they get the strictest setting (''). match_knowledge_chunks references
--     tables unqualified AND uses the pgvector <=> operator, which lives in
--     the "extensions" schema on Supabase — it needs (public, extensions).
--   * anon/authenticated_security_definer_function_executable:
--     create_conversation_with_metadata is only ever called by the widget
--     worker through the service_role key (workers/rc-widget-websocket/
--     utils/supabase.ts), so nothing anonymous or user-facing needs the RPC.
--     Revoke EXECUTE from PUBLIC/anon/authenticated; keep service_role.
ALTER FUNCTION public.set_updated_at() SET search_path = '';
ALTER FUNCTION public.create_team_ticket_number(uuid, integer) SET search_path = '';
ALTER FUNCTION public.set_ticket_reference() SET search_path = '';
ALTER FUNCTION public.log_ticket_creation() SET search_path = '';
ALTER FUNCTION public.log_ticket_changes() SET search_path = '';
ALTER FUNCTION public.log_ticket_comment() SET search_path = '';
ALTER FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  SET search_path = public, extensions;

REVOKE EXECUTE ON FUNCTION public.create_conversation_with_metadata(
  uuid, uuid, uuid, text, inet, text, text, text, text, text, text, text,
  text, text, text, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_conversation_with_metadata(
  uuid, uuid, uuid, text, inet, text, text, text, text, text, text, text,
  text, text, text, text, jsonb
) TO service_role;
