-- Disposable local experiment only; this is not a migration or deployable SQL.
-- Run after migrations 001–004 in the fresh synthetic cluster created by run.py.
\set ON_ERROR_STOP on

create role wi_proto_executor nologin noinherit nobypassrls;
create role wi_proto_locker nologin noinherit nobypassrls;
-- Only the private synthetic cluster uses trust authentication for this login.
create role wi_proto_service_login login noinherit nobypassrls;
grant service_role to wi_proto_service_login with set true, inherit false;
grant authenticated to wi_proto_executor with inherit true;
grant usage on schema public, app_private to wi_proto_executor, wi_proto_locker;
grant select, update on public.workspace_memberships to wi_proto_locker;
grant select on public.workspace_permissions to wi_proto_locker;
grant update (permission) on public.workspace_permissions to wi_proto_locker;

-- USING permits locking reads; the restrictive policy denies actual UPDATEs.
create policy wi_proto_member_read on public.workspace_memberships for select to wi_proto_locker
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy wi_proto_member_lock on public.workspace_memberships for update to wi_proto_locker
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (false);
create policy wi_proto_member_no_write on public.workspace_memberships as restrictive for update to wi_proto_locker
  using (true) with check (false);
create policy wi_proto_grant_read on public.workspace_permissions for select to wi_proto_locker
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy wi_proto_grant_lock on public.workspace_permissions for update to wi_proto_locker
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (false);
create policy wi_proto_grant_no_write on public.workspace_permissions as restrictive for update to wi_proto_locker
  using (true) with check (false);

create table app_private.wi_proto_imports (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid not null references auth.users(id)
);
alter table app_private.wi_proto_imports enable row level security;
create policy wi_proto_import_scope on app_private.wi_proto_imports for all to wi_proto_executor
  using (workspace_id = nullif(current_setting('wi_proto.workspace', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('wi_proto.workspace', true), '')::uuid);
revoke all on app_private.wi_proto_imports from public, anon, authenticated, service_role;
grant select, update on app_private.wi_proto_imports to wi_proto_executor;

grant select on public.customers, public.orders, public.payments to wi_proto_executor;
grant select (workspace_id) on app_private.import_runs to wi_proto_executor;
grant insert (workspace_id, customer_id, name) on public.customers to wi_proto_executor;
create policy wi_proto_customer_insert on public.customers for insert to wi_proto_executor
  with check (workspace_id = nullif(current_setting('wi_proto.workspace', true), '')::uuid
    and app_private.has_permission(workspace_id, 'workspace.manage'));

create function app_private.wi_proto_lock_memberships() returns void
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.workspace_memberships in share mode;
end $$;
create function app_private.wi_proto_lock_authorization(actor uuid, workspace uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare active_count integer; membership_role text; required text;
begin
  if actor is distinct from nullif(current_setting('request.jwt.claim.sub', true), '')::uuid then
    raise exception 'FORBIDDEN';
  end if;
  select count(*) into active_count from public.workspace_memberships
    where user_id = actor and status = 'active';
  select role into membership_role from public.workspace_memberships
    where user_id = actor and workspace_id = workspace and status = 'active' for share;
  if active_count <> 1 or membership_role is distinct from 'admin' then raise exception 'FORBIDDEN'; end if;
  foreach required in array array['customers.read','orders.read','payments.read','workspace.manage'] loop
    perform 1 from public.workspace_permissions
      where user_id = actor and workspace_id = workspace and permission = required for share;
    if not found then raise exception 'FORBIDDEN'; end if;
  end loop;
end $$;
alter function app_private.wi_proto_lock_memberships() owner to wi_proto_locker;
alter function app_private.wi_proto_lock_authorization(uuid,uuid) owner to wi_proto_locker;
revoke all on function app_private.wi_proto_lock_memberships() from public, anon, authenticated, service_role;
revoke all on function app_private.wi_proto_lock_authorization(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.wi_proto_lock_memberships() to wi_proto_executor;
grant execute on function app_private.wi_proto_lock_authorization(uuid,uuid) to wi_proto_executor;

-- Actor is an assertion by a trusted server. It is deliberately NOT proof of identity.
create function public.wi_proto_promote(actor uuid, workspace uuid, import_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare imported app_private.wi_proto_imports%rowtype;
begin
  if actor is null or workspace is null or import_id is null then raise exception 'FORBIDDEN'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('wi_proto.workspace', workspace::text, true);
  perform pg_advisory_xact_lock(hashtextextended('webintentos-import:' || workspace::text, 0));
  perform app_private.wi_proto_lock_memberships();
  select * into imported from app_private.wi_proto_imports
    where id = import_id and workspace_id = workspace for update;
  if not found or imported.actor_id is distinct from actor then raise exception 'FORBIDDEN'; end if;
  perform app_private.wi_proto_lock_authorization(actor, workspace);
  if exists (select 1 from public.customers where workspace_id = workspace)
    or exists (select 1 from public.orders where workspace_id = workspace)
    or exists (select 1 from public.payments where workspace_id = workspace)
    or exists (select 1 from app_private.import_runs where workspace_id = workspace) then
    raise exception 'WORKSPACE_NOT_EMPTY';
  end if;
  insert into public.customers(workspace_id, customer_id, name) values (workspace, 'prototype-customer', 'Synthetic');
  return 'PROMOTED';
end $$;
alter function public.wi_proto_promote(uuid,uuid,uuid) owner to wi_proto_executor;
revoke all on function public.wi_proto_promote(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_proto_promote(uuid,uuid,uuid) to service_role;

-- Auth trigger provisions two synthetic owners and their workspaces.
insert into auth.users(id) values
  ('10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002');
insert into app_private.wi_proto_imports(id, workspace_id, actor_id)
select '20000000-0000-0000-0000-000000000001', workspace_id, user_id
from public.workspace_owners where user_id = '10000000-0000-0000-0000-000000000001';
insert into app_private.wi_proto_imports(id, workspace_id, actor_id)
select '20000000-0000-0000-0000-000000000002', workspace_id, user_id
from public.workspace_owners where user_id = '10000000-0000-0000-0000-000000000002';
