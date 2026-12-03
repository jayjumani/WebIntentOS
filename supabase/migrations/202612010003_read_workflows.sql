-- Supabase's migration runner owns the transaction; never embed BEGIN/COMMIT here.
-- A standalone runner must use a single transaction and stop on the first error.
reset webintent.migration_transaction;
set local webintent.migration_transaction = 'required';
do $$ begin
  if current_setting('webintent.migration_transaction', true) is distinct from 'required' then
    raise exception 'migration 003 requires a transaction and stop-on-error runner';
  end if;
end $$;

-- Customer names are a separately authorized, minimal source projection.
-- Retention is disabled until an administrator explicitly marks a demo workspace.
alter table public.workspaces add column retention_profile text not null default 'unconfigured'
  check (retention_profile in ('unconfigured', 'demo_90_days'));
alter table public.workspace_permissions drop constraint workspace_permissions_permission_check;
alter table public.workspace_permissions add constraint workspace_permissions_permission_check check (permission in (
  'intent.execute.read', 'orders.read', 'payments.read', 'customers.read', 'history.read.shared',
  'history.read.workspace', 'audit.read.workspace', 'workspace.manage', 'members.manage'
));
create table public.customers (
  workspace_id uuid not null references public.workspaces(id),
  customer_id text not null check (length(customer_id) > 0),
  name text not null check (length(name) > 0),
  primary key (workspace_id, customer_id)
);
alter table public.customers enable row level security;
revoke all on public.customers from public, anon, authenticated;
grant select on public.customers to webintent_backend_reader;
create policy customers_read on public.customers for select to authenticated using (app_private.has_permission(workspace_id, 'customers.read'));
alter table public.orders add column customer_id text;
alter table public.orders add constraint orders_customer_workspace_fk foreign key (workspace_id, customer_id) references public.customers(workspace_id, customer_id);
grant select (workspace_id, report) on app_private.import_runs to webintent_backend_reader;
alter table app_private.import_staging_rows drop constraint import_staging_rows_source_file_check;
alter table app_private.import_staging_rows add constraint import_staging_rows_source_file_check check (source_file in ('customers.csv', 'orders.csv', 'payments.csv'));

-- Workflow writes are separate from business tables. The fixed RPCs below are
-- callable only by the trusted application server, never an authenticated browser.
create table app_private.workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid not null references auth.users(id),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  request_text text not null check (length(request_text) between 1 and 500),
  status text not null check (status in ('received','running','verifying','succeeded','needs_clarification','failed','expired')),
  action_id text,
  shared_with_workspace boolean not null default false,
  question text,
  business_date date not null,
  clock_mode text not null check (clock_mode in ('demo','real')),
  claim_token uuid,
  claim_expires_at timestamptz,
  verification text,
  safe_error_code text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, actor_id, key_hash)
);
create index workflows_workspace_time_idx on app_private.workflows (workspace_id, created_at desc, id desc);
create index workflows_retention_idx on app_private.workflows (workspace_id, updated_at, id)
  where status in ('succeeded', 'failed', 'expired');
create table app_private.workflow_steps (
  workflow_id uuid primary key references app_private.workflows(id),
  status text not null check (status in ('pending','running','verifying','succeeded','failed')),
  attempt_count integer not null default 0,
  updated_at timestamptz not null default clock_timestamp()
);
create table app_private.workflow_attempts (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references app_private.workflows(id),
  status text not null check (status in ('running','succeeded','failed')),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  safe_error_code text
);
create table app_private.audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid not null references auth.users(id),
  workflow_id uuid references app_private.workflows(id),
  correlation_id uuid not null,
  event_type text not null,
  outcome text not null,
  occurred_at timestamptz not null default clock_timestamp()
);
create table app_private.result_cursors (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references app_private.workflows(id),
  actor_id uuid not null references auth.users(id),
  order_date date not null,
  order_id text not null,
  expires_at timestamptz not null default (clock_timestamp() + interval '30 minutes')
);
create index workflow_attempts_workflow_idx on app_private.workflow_attempts (workflow_id);
create index result_cursors_workflow_idx on app_private.result_cursors (workflow_id);
create index audit_events_workflow_idx on app_private.audit_events (workflow_id) where workflow_id is not null;
create index audit_events_workspace_retention_idx on app_private.audit_events (workspace_id, occurred_at);
revoke all on app_private.workflows, app_private.workflow_steps, app_private.workflow_attempts, app_private.audit_events, app_private.result_cursors from public, anon, authenticated;
grant select, insert, update on app_private.workflows, app_private.workflow_steps, app_private.workflow_attempts, app_private.result_cursors to webintent_backend_reader;
grant insert on app_private.audit_events to webintent_backend_reader;

-- RPC callers are server-only. Actor is derived from a verified Supabase session
-- by the server, and this local JWT context makes business-table RLS apply.
create function app_private.use_actor(actor uuid) returns uuid
language plpgsql set search_path = '' as $$
declare scoped_workspace uuid; membership_count integer;
begin
  if actor is null then raise exception 'UNAUTHENTICATED'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor::text, 'role', 'authenticated')::text, true);
  select count(*), min(workspace_id::text)::uuid into membership_count, scoped_workspace
    from public.workspace_memberships where user_id = actor and status = 'active';
  if membership_count <> 1 then raise exception 'WORKSPACE_UNAVAILABLE'; end if;
  return scoped_workspace;
end $$;
revoke all on function app_private.use_actor(uuid) from public, anon, authenticated;
grant execute on function app_private.use_actor(uuid) to webintent_backend_reader;

-- Internal result builder. It always audits in the same transaction as the read.
create function app_private.pending_results(actor uuid, workflow uuid, cursor_token uuid, correlation uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare w app_private.workflows%rowtype; cursor_date date; cursor_order text;
        result_rows jsonb; grouped_totals jsonb; total_count bigint; more boolean; next_token uuid;
        last_date date; last_order text; coverage jsonb;
begin
  select * into w from app_private.workflows where id = workflow and actor_id = actor;
  if not found or w.status <> 'succeeded' then raise exception 'NOT_FOUND'; end if;
  if not app_private.has_permission(w.workspace_id, 'orders.read') or not app_private.has_permission(w.workspace_id, 'payments.read') then
    raise exception 'FORBIDDEN';
  end if;
  if cursor_token is not null then
    select order_date, order_id into cursor_date, cursor_order from app_private.result_cursors
      where id = cursor_token and workflow_id = workflow and actor_id = actor and expires_at > clock_timestamp();
    if not found then raise exception 'INVALID_CURSOR'; end if;
  end if;
  with matches as materialized (
    select o.order_id, o.order_date, o.status, o.total_amount, o.currency, p.pending_amount, c.name as customer_name
    from public.orders o
    left join public.customers c on c.workspace_id = o.workspace_id and c.customer_id = o.customer_id
    join lateral (
      select sum(amount) as pending_amount from public.payments p
      where p.workspace_id = o.workspace_id and p.order_id = o.order_id and p.status = 'pending'
    ) p on p.pending_amount is not null
    where o.workspace_id = w.workspace_id and o.order_date >= w.business_date - 6 and o.order_date < w.business_date + 1
  ), page_candidates as materialized (
    select * from matches
    where cursor_date is null or (order_date, order_id) < (cursor_date, cursor_order)
    order by order_date desc, order_id desc limit 101
  ), page as materialized (
    select * from page_candidates order by order_date desc, order_id desc limit 100
  ), totals as (
    select currency, sum(pending_amount) as amount, count(*) as orders from matches group by currency
  )
  select
    (select count(*) from matches),
    coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount::text, 'orders', orders) order by currency) from totals), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('orderId', order_id, 'orderDate', order_date, 'orderStatus', status,
      'total', total_amount::text, 'currency', currency, 'paymentStatus', 'pending', 'pendingPaymentAmount', pending_amount::text,
      'customer', customer_name) order by order_date desc, order_id desc) from page), '[]'::jsonb),
    (select count(*) > 100 from page_candidates),
    (select order_date from page order by order_date asc, order_id asc limit 1),
    (select order_id from page order by order_date asc, order_id asc limit 1)
  into total_count, grouped_totals, result_rows, more, last_date, last_order;
  if more then
    insert into app_private.result_cursors(workflow_id, actor_id, order_date, order_id)
      values (workflow, actor, last_date, last_order) returning id into next_token;
  end if;
  select report->'coverage' into coverage from app_private.import_runs where workspace_id = w.workspace_id;
  insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
    values (w.workspace_id, actor, workflow, correlation, 'results.read', 'allowed');
  return jsonb_build_object('rows', result_rows, 'nextCursor', next_token, 'matchingOrders', total_count,
    'pendingTotals', grouped_totals, 'dataCoverage', coverage, 'source', 'orders and payments', 'verification', 'verified');
end $$;
revoke all on function app_private.pending_results(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function app_private.pending_results(uuid, uuid, uuid, uuid) to webintent_backend_reader;

create function public.wi_begin(actor uuid, key_hash text, request_text text, intent_kind text,
  question text, business_date date, clock_mode text, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; w app_private.workflows%rowtype; new_claim uuid;
begin
  workspace := app_private.use_actor(actor);
  if not app_private.has_permission(workspace, 'intent.execute.read') or not app_private.has_permission(workspace, 'orders.read') or not app_private.has_permission(workspace, 'payments.read') then
    raise exception 'FORBIDDEN';
  end if;
  if key_hash is null or key_hash !~ '^[0-9a-f]{64}$' or request_text is null or length(trim(request_text)) not between 1 and 500 or
     intent_kind is null or intent_kind not in ('orders.pending_payment', 'needs_clarification') or
     clock_mode is null or clock_mode not in ('demo','real') or business_date is null or correlation is null or
     (intent_kind = 'needs_clarification' and (question is null or length(question) > 300)) or
     (intent_kind = 'orders.pending_payment' and question is not null) then
    raise exception 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('webintent:' || actor::text, 0));
  if not exists (select 1 from app_private.workflows where workspace_id = workspace and actor_id = actor and app_private.workflows.key_hash = wi_begin.key_hash)
     and (select count(*) from app_private.workflows where actor_id = actor and created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMITED';
  end if;
  new_claim := case when intent_kind = 'orders.pending_payment' then gen_random_uuid() else null end;
  insert into app_private.workflows(workspace_id, actor_id, key_hash, request_text, status, action_id, shared_with_workspace, question,
    business_date, clock_mode, claim_token, claim_expires_at)
  values (workspace, actor, key_hash, trim(request_text),
    case when intent_kind = 'orders.pending_payment' then 'received' else 'needs_clarification' end,
    case when intent_kind = 'orders.pending_payment' then 'orders.find_with_pending_payments' else null end,
    intent_kind = 'orders.pending_payment', question, business_date, clock_mode, new_claim,
    case when new_claim is not null then clock_timestamp() + interval '30 seconds' else null end)
  on conflict on constraint workflows_workspace_id_actor_id_key_hash_key do nothing returning * into w;
  if found then
    if new_claim is not null then insert into app_private.workflow_steps(workflow_id, status) values (w.id, 'pending'); end if;
    insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
      values (workspace, actor, w.id, correlation, 'workflow.created', w.status);
    return jsonb_build_object('workflowId', w.id, 'status', w.status, 'claimToken', new_claim, 'question', w.question);
  end if;
  select * into w from app_private.workflows where workspace_id = workspace and actor_id = actor and app_private.workflows.key_hash = wi_begin.key_hash;
  if w.request_text <> trim(request_text) then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
  return jsonb_build_object('workflowId', w.id, 'status', w.status, 'claimToken', null, 'question', w.question);
end $$;

create function public.wi_start(actor uuid, workflow uuid, claim uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; w app_private.workflows%rowtype;
begin
  workspace := app_private.use_actor(actor);
  if not app_private.has_permission(workspace, 'intent.execute.read') or not app_private.has_permission(workspace, 'orders.read') or not app_private.has_permission(workspace, 'payments.read') then raise exception 'FORBIDDEN'; end if;
  select * into w from app_private.workflows where id = workflow and workspace_id = workspace and actor_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if w.status <> 'received' or claim is null or w.claim_token is distinct from claim or w.claim_expires_at <= clock_timestamp() then raise exception 'CLAIM_EXPIRED'; end if;
  update app_private.workflows set status = 'running', updated_at = clock_timestamp() where id = workflow;
  update app_private.workflow_steps set status = 'running', attempt_count = 1, updated_at = clock_timestamp() where workflow_id = workflow;
  insert into app_private.workflow_attempts(workflow_id, status) values (workflow, 'running');
  insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
    values (workspace, actor, workflow, correlation, 'action.started', 'allowed');
  return jsonb_build_object('workflowId', workflow, 'status', 'running');
end $$;

create function public.wi_execute(actor uuid, workflow uuid, claim uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; w app_private.workflows%rowtype; attempt uuid; result jsonb;
begin
  workspace := app_private.use_actor(actor);
  if not app_private.has_permission(workspace, 'intent.execute.read') or not app_private.has_permission(workspace, 'orders.read') or not app_private.has_permission(workspace, 'payments.read') then raise exception 'FORBIDDEN'; end if;
  select * into w from app_private.workflows where id = workflow and workspace_id = workspace and actor_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if w.status <> 'running' or claim is null or w.claim_token is distinct from claim or w.claim_expires_at <= clock_timestamp() then raise exception 'CLAIM_EXPIRED'; end if;
  select id into attempt from app_private.workflow_attempts where workflow_id = workflow and status = 'running' order by started_at desc limit 1;
  if not found then raise exception 'INVALID_STATE'; end if;
  update app_private.workflows set status = 'verifying', updated_at = clock_timestamp() where id = workflow;
  update app_private.workflow_steps set status = 'verifying', updated_at = clock_timestamp() where workflow_id = workflow;
  -- The action and audited result read share the finalization transaction. A
  -- failed query, audit insert or expired lease rolls the entire transaction back.
  update app_private.workflows set status = 'succeeded', verification = 'verified', updated_at = clock_timestamp()
    where id = workflow and claim_token = claim and claim_expires_at > clock_timestamp();
  if not found then raise exception 'CLAIM_EXPIRED'; end if;
  result := app_private.pending_results(actor, workflow, null, correlation);
  if w.claim_expires_at <= clock_timestamp() then raise exception 'CLAIM_EXPIRED'; end if;
  update app_private.workflow_steps set status = 'succeeded', updated_at = clock_timestamp() where workflow_id = workflow;
  update app_private.workflow_attempts set status = 'succeeded', finished_at = clock_timestamp() where id = attempt;
  update app_private.workflows set claim_token = null, claim_expires_at = null, updated_at = clock_timestamp() where id = workflow;
  insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
    values (workspace, actor, workflow, correlation, 'workflow.completed', 'succeeded');
  return jsonb_build_object('workflowId', workflow, 'status', 'succeeded', 'interpretation', 'Orders with pending payments',
    'dateRange', jsonb_build_object('start', w.business_date - 6, 'endExclusive', w.business_date + 1, 'timezone', 'Asia/Kolkata'),
    'clock', jsonb_build_object('mode', w.clock_mode, 'businessDate', w.business_date), 'result', result);
end $$;

create function public.wi_detail(actor uuid, workflow uuid, correlation uuid, cursor_token uuid default null)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; w app_private.workflows%rowtype; can_view boolean; result jsonb; step_status text;
begin
  workspace := app_private.use_actor(actor);
  select * into w from app_private.workflows where id = workflow and workspace_id = workspace for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  can_view := w.actor_id = actor or (w.shared_with_workspace and app_private.has_permission(workspace, 'history.read.shared')) or app_private.has_permission(workspace, 'history.read.workspace');
  if not can_view then raise exception 'NOT_FOUND'; end if;
  if w.status in ('received', 'running', 'verifying') and w.claim_expires_at <= clock_timestamp() then
    update app_private.workflows set status = 'failed', safe_error_code = 'STALE_EXECUTION', claim_token = null, claim_expires_at = null, updated_at = clock_timestamp() where id = workflow returning * into w;
    update app_private.workflow_steps set status = 'failed', updated_at = clock_timestamp() where workflow_id = workflow;
    update app_private.workflow_attempts set status = 'failed', finished_at = clock_timestamp(), safe_error_code = 'STALE_EXECUTION' where workflow_id = workflow and status = 'running';
    insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
      values (workspace, actor, workflow, correlation, 'workflow.reconciled', 'failed');
  elsif w.status = 'needs_clarification' and w.created_at < clock_timestamp() - interval '24 hours' then
    update app_private.workflows set status = 'expired', updated_at = clock_timestamp() where id = workflow returning * into w;
    insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
      values (workspace, actor, workflow, correlation, 'workflow.expired', 'expired');
  end if;
  if w.status = 'succeeded' and w.actor_id = actor then
    result := app_private.pending_results(actor, workflow, cursor_token, correlation);
  elsif cursor_token is not null then
    raise exception 'FORBIDDEN';
  end if;
  select status into step_status from app_private.workflow_steps where workflow_id = workflow;
  insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
    values (workspace, actor, workflow, correlation, 'execution.detail', 'allowed');
  return jsonb_build_object('workflowId', w.id, 'status', w.status, 'actionLabel', case when w.action_id is not null then 'Orders with pending payments' else null end,
    'requestText', case when w.actor_id = actor then w.request_text else null end,
    'question', case when w.actor_id = actor then w.question else null end,
    'createdAt', w.created_at, 'updatedAt', w.updated_at, 'errorCode', w.safe_error_code,
    'dateRange', jsonb_build_object('start', w.business_date - 6, 'endExclusive', w.business_date + 1, 'timezone', 'Asia/Kolkata'),
    'clock', jsonb_build_object('mode', w.clock_mode, 'businessDate', w.business_date),
    'steps', case when step_status is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('stepId','step-1','status',step_status)) end,
    'verification', w.verification, 'result', result);
end $$;

create function public.wi_history(actor uuid, scope text, page_limit integer, before_time timestamptz, before_id uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; result jsonb;
begin
  workspace := app_private.use_actor(actor);
  if page_limit is null or page_limit not between 1 and 101 or scope is null or scope not in ('mine', 'shared', 'workspace') or correlation is null or ((before_time is null) <> (before_id is null)) then raise exception 'INVALID_INPUT'; end if;
  if scope = 'shared' and not app_private.has_permission(workspace, 'history.read.shared') then raise exception 'FORBIDDEN'; end if;
  if scope = 'workspace' and not app_private.has_permission(workspace, 'history.read.workspace') then raise exception 'FORBIDDEN'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('workflowId', id, 'status', status, 'createdAt', created_at,
    'updatedAt', updated_at, 'requestText', case when actor_id = actor then request_text else null end,
    'actionLabel', case when action_id is null then null else 'Orders with pending payments' end) order by created_at desc, id desc), '[]'::jsonb)
  into result from (select * from app_private.workflows where workspace_id = workspace
    and (scope <> 'mine' or actor_id = actor)
    and (scope <> 'shared' or shared_with_workspace)
    and (before_time is null or (created_at, id) < (before_time, before_id))
    order by created_at desc, id desc limit page_limit) entries;
  -- Even an empty history read has an auditable access event.
  insert into app_private.audit_events(workspace_id, actor_id, workflow_id, correlation_id, event_type, outcome)
    values (workspace, actor, null, correlation, 'execution.history', 'allowed');
  return jsonb_build_object('items', result);
end $$;

-- Set ACLs while the migration role still owns these functions. The service key
-- has broader privileges than these RPCs and must remain on the server.
revoke all on function public.wi_begin(uuid,text,text,text,text,date,text,uuid) from public, anon, authenticated;
revoke all on function public.wi_start(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.wi_execute(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.wi_detail(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.wi_history(uuid,text,integer,timestamptz,uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_begin(uuid,text,text,text,text,date,text,uuid) to service_role;
grant execute on function public.wi_start(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.wi_execute(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.wi_detail(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.wi_history(uuid,text,integer,timestamptz,uuid,uuid) to service_role;

-- PostgreSQL 16+ does not automatically allow a non-superuser role creator to
-- SET ROLE to its new role. Give only the migration role temporary SET access.
do $$ begin
  if current_setting('server_version_num')::integer >= 160000 then
    execute 'grant webintent_backend_reader to current_user with set true, inherit false';
  else
    execute 'grant webintent_backend_reader to current_user';
  end if;
end $$;
grant create on schema public to webintent_backend_reader;
alter function public.wi_begin(uuid,text,text,text,text,date,text,uuid) owner to webintent_backend_reader;
alter function public.wi_start(uuid,uuid,uuid,uuid) owner to webintent_backend_reader;
alter function public.wi_execute(uuid,uuid,uuid,uuid) owner to webintent_backend_reader;
alter function public.wi_detail(uuid,uuid,uuid,uuid) owner to webintent_backend_reader;
alter function public.wi_history(uuid,text,integer,timestamptz,uuid,uuid) owner to webintent_backend_reader;
revoke create on schema public from webintent_backend_reader;
revoke webintent_backend_reader from current_user;

-- Manual, bounded cleanup for an explicitly confirmed demo workspace only.
-- This is SECURITY INVOKER and is never callable by application roles.
create function app_private.prune_demo_history(target_workspace uuid, confirmation text)
returns jsonb language plpgsql set search_path = '' set timezone = 'UTC' as $$
declare
  cutoff timestamptz := clock_timestamp() - interval '90 days';
  candidate record;
  affected integer;
  audits_deleted integer := 0;
  workflows_deleted integer := 0;
begin
  if target_workspace is null or confirmation is distinct from 'DEMO_WORKSPACE_CONFIRMED' then
    raise exception 'DEMO_WORKSPACE_CONFIRMATION_REQUIRED';
  end if;
  perform 1 from public.workspaces where id = target_workspace and retention_profile = 'demo_90_days' for share;
  if not found then
    raise exception 'DEMO_RETENTION_NOT_ENABLED';
  end if;
  delete from app_private.audit_events where ctid in (
    select a.ctid from app_private.audit_events a
    left join app_private.workflows w on w.id = a.workflow_id and w.workspace_id = a.workspace_id
    where a.workspace_id = target_workspace and a.occurred_at < cutoff
      and (a.workflow_id is null or w.status in ('succeeded', 'failed', 'expired'))
    order by a.occurred_at limit 500
  );
  get diagnostics audits_deleted = row_count;
  for candidate in
    select w.id from app_private.workflows w
    where w.workspace_id = target_workspace
      and w.status in ('succeeded', 'failed', 'expired') and w.updated_at < cutoff
      and not exists (
        select 1 from app_private.audit_events a
        where a.workflow_id = w.id and (a.workspace_id <> target_workspace or a.occurred_at >= cutoff)
      )
    order by w.updated_at, w.id limit 500 for update of w skip locked
  loop
    delete from app_private.audit_events where workflow_id = candidate.id and workspace_id = target_workspace and occurred_at < cutoff;
    get diagnostics affected = row_count;
    audits_deleted := audits_deleted + affected;
    delete from app_private.result_cursors where workflow_id = candidate.id;
    delete from app_private.workflow_attempts where workflow_id = candidate.id;
    delete from app_private.workflow_steps where workflow_id = candidate.id;
    delete from app_private.workflows where id = candidate.id and workspace_id = target_workspace;
    get diagnostics affected = row_count;
    workflows_deleted := workflows_deleted + affected;
  end loop;
  return jsonb_build_object('auditEventsDeleted', audits_deleted, 'workflowsDeleted', workflows_deleted);
end $$;
revoke all on function app_private.prune_demo_history(uuid,text) from public, anon, authenticated, service_role, webintent_backend_reader;
