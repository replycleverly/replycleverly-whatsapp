-- External API operations — the endpoints of an External API connection that
-- the AI may call during a conversation, and how.
--
-- WHY A SECOND TABLE
-- A connection (external_api_connections) is WHERE and WHO: base URL, auth type,
-- the Vault-held credential. Until now that was all there was, and the AI chose
-- a free-form GET path from the connection's prose description. That cannot
-- express "POST /reservations with this body, only after the customer says
-- yes", it cannot say which values are required, and it lets the model invent
-- paths. An operation is one call the business has explicitly described:
-- method, path template, typed inputs, body, headers, how to read the response,
-- and whether a person must confirm it first. One connection holds many.
--
-- The connection keeps the secret; operations never hold one. Static headers
-- here (and connection default_headers) are plain configuration rendered back
-- in the dashboard — credentials go through the connection's auth, which lives
-- in Supabase Vault (`external_api_<team_id>_<connection_id>`).
--
-- BACKWARD COMPATIBILITY
-- A connection with NO operations keeps the legacy behaviour (the chat worker
-- plans a GET path from its description), so every existing connection works
-- unchanged until the business adds operations to it.
--
-- PLATFORM KILL SWITCH
-- app_config `external_api.actions_enabled` stops every AI-initiated ACTION
-- (interaction_type = 'action') at once, for every business. Lookups keep
-- working. Seeded at its current value (true) with ON CONFLICT DO NOTHING.
--
-- DEPLOY ORDERING
-- Lands BEFORE the dashboard build and the rc-widget-websocket deploy that read
-- it. Every object is new or a defaulted column, so the running code is
-- unaffected. Idempotent throughout.

-- ---------- Connection additions --------------------------------------------
alter table public.external_api_connections
  add column if not exists default_headers jsonb not null default '[]'::jsonb,
  add column if not exists last_test_at timestamptz,
  add column if not exists last_test_status integer,
  add column if not exists last_test_message text;

comment on column public.external_api_connections.default_headers is
  'Non-secret headers sent on every call of this connection: [{"name","value"}]. Never a credential — the auth header is built from the Vault secret and always wins over these.';
comment on column public.external_api_connections.last_test_status is
  'HTTP status of the last dashboard "Test connection" (0 = no response). Diagnostics only.';

-- ---------- Operations -------------------------------------------------------
create table if not exists public.external_api_operations (
  id                     uuid primary key default public.uuid_generate_v7(),
  connection_id          uuid not null references public.external_api_connections(id) on delete cascade,
  -- Denormalised from the connection so every read and write can scope by
  -- team without a join; must always equal the connection's team_id.
  team_id                uuid not null references public.teams(id) on delete cascade,
  name                   text not null,
  -- What it does, WHEN the AI should call it, what it needs and returns. The
  -- planner reasons over this text.
  description            text not null,
  method                 text not null default 'GET',
  -- Relative to the connection's base URL; {placeholders} are path inputs.
  path                   text not null,
  -- 'read' retrieves information; 'action' changes something in the external
  -- system. Independent of method — a POST search is a 'read'.
  interaction_type       text not null default 'read',
  -- [{name,label,location(path|query|body),type,required,description,
  --   source(customer|contact_name|contact_email|contact_phone|conversation_id|fixed),
  --   value,options[],pattern}] — validated by the dashboard on save and again
  -- by the chat worker on every call.
  parameters             jsonb not null default '[]'::jsonb,
  -- Non-secret static headers for this operation: [{"name","value"}].
  headers                jsonb not null default '[]'::jsonb,
  body_type              text not null default 'none',
  -- Optional JSON body with "{{input}}" placeholders. NULL = the body is built
  -- from the body-located inputs (dotted names nest).
  body_template          text,
  -- Dot paths kept from the response (e.g. "status", "items[].name"); empty =
  -- the whole (redacted, size-capped) response is handed to the AI.
  response_fields        jsonb not null default '[]'::jsonb,
  response_instructions  text,
  -- Ask the customer to confirm the exact details before calling. Defaults on
  -- for actions in the dashboard; ignored for reads.
  requires_confirmation  boolean not null default true,
  -- Send a per-attempt Idempotency-Key header on actions, so a provider that
  -- supports it can drop a duplicate submission.
  send_idempotency_key   boolean not null default true,
  timeout_ms             integer not null default 10000,
  is_active              boolean not null default true,
  -- Last live or test call — safe diagnostics only (no values, no bodies).
  last_called_at         timestamptz,
  last_status            integer,
  last_outcome           text,
  metadata               jsonb not null default '{}'::jsonb,
  created_by             uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz,
  constraint external_api_operations_name_not_blank
    check (length(btrim(name)) between 1 and 80),
  constraint external_api_operations_description_not_blank
    check (length(btrim(description)) between 1 and 2000),
  constraint external_api_operations_method_valid
    check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  constraint external_api_operations_path_relative
    check (left(path, 1) = '/' and length(path) <= 500),
  constraint external_api_operations_interaction_valid
    check (interaction_type in ('read', 'action')),
  constraint external_api_operations_body_type_valid
    check (body_type in ('none', 'json', 'form')),
  constraint external_api_operations_timeout_valid
    check (timeout_ms between 1000 and 20000),
  constraint external_api_operations_parameters_array
    check (jsonb_typeof(parameters) = 'array'),
  constraint external_api_operations_headers_array
    check (jsonb_typeof(headers) = 'array'),
  constraint external_api_operations_response_fields_array
    check (jsonb_typeof(response_fields) = 'array')
);

comment on table public.external_api_operations is
  'One callable endpoint of an External API connection: method, path template, typed inputs, body, headers, response handling and confirmation rule. The chat worker exposes ACTIVE operations of ACTIVE connections to the AI; it builds and validates every request itself — the model only proposes which operation and which input values.';

create unique index if not exists external_api_operations_connection_name_key
  on public.external_api_operations (connection_id, lower(name));

create index if not exists external_api_operations_team_active_idx
  on public.external_api_operations (team_id, is_active);

create or replace trigger external_api_operations_set_updated_at
  before update on public.external_api_operations
  for each row execute function public.set_updated_at();

-- Server-side access only (dashboard via its DB role, chat worker via
-- Hyperdrive). RLS on with no policies, like external_api_connections.
alter table public.external_api_operations enable row level security;
revoke all on table public.external_api_operations from anon, authenticated;

-- ---------- Platform kill switch --------------------------------------------
insert into public.app_config (key, value, description)
values (
  'external_api.actions_enabled',
  'true'::jsonb,
  'Platform-wide switch for AI-initiated ACTIONS on businesses'' external APIs (creating bookings, cancelling orders, opening tickets…). Set to false to stop every business''s AI from changing anything in an external system at once; read-only lookups keep working. Read by the chat worker on every action; a missing row or failed read means ON.'
)
on conflict (key) do nothing;
