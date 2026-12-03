\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
  ('20000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002');

do $$
declare a uuid; b uuid; workspace_count integer;
begin
  select workspace_id into strict a from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000001';
  select workspace_id into strict b from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000002';
  if a = b or (select count(*) from public.workspace_memberships where user_id in
    ('20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002') and role='admin' and status='active') <> 2
    then raise exception 'new users did not receive separate owner memberships'; end if;
  if (select count(*) from public.workspace_permissions where user_id = '20000000-0000-0000-0000-000000000001') <> 9
    then raise exception 'owner grants missing'; end if;
  select count(*) into workspace_count from public.workspaces;
  begin
    insert into auth.users(id) values ('20000000-0000-0000-0000-000000000001');
    raise exception 'duplicate user unexpectedly accepted';
  exception when unique_violation then null; end;
  if (select count(*) from public.workspaces) <> workspace_count then raise exception 'duplicate created a workspace'; end if;
end $$;

create function pg_temp.reject_owner() returns trigger language plpgsql as $$
begin raise exception 'synthetic provisioning failure'; end $$;
create trigger synthetic_reject_owner before insert on public.workspace_owners
  for each row execute function pg_temp.reject_owner();
do $$
declare workspace_count integer;
begin
  select count(*) into workspace_count from public.workspaces;
  begin
    insert into auth.users(id) values ('20000000-0000-0000-0000-000000000003');
    raise exception 'failed provisioning was accepted';
  exception when raise_exception then
    if sqlerrm <> 'synthetic provisioning failure' then raise; end if;
  end;
  if exists (select 1 from auth.users where id = '20000000-0000-0000-0000-000000000003')
    or (select count(*) from public.workspaces) <> workspace_count
    then raise exception 'provisioning failure left an account or workspace'; end if;
end $$;
drop trigger synthetic_reject_owner on public.workspace_owners;

insert into public.datasets(id, workspace_id, owner_id, name)
select '30000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Dataset A'
from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000001';
insert into public.datasets(id, workspace_id, owner_id, name)
select '30000000-0000-0000-0000-000000000002', workspace_id, user_id, 'Dataset B'
from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000002';
insert into public.dataset_imports(workspace_id, dataset_id, actor_id, status, finished_at)
select workspace_id, id, owner_id, 'completed', now() from public.datasets
where id in ('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002');

do $$
declare a uuid; b uuid;
begin
  select workspace_id into a from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000001';
  select workspace_id into b from public.workspace_owners where user_id = '20000000-0000-0000-0000-000000000002';
  begin
    insert into public.datasets(workspace_id, owner_id, name) values (a, '20000000-0000-0000-0000-000000000001', 'Duplicate active');
    raise exception 'second active dataset accepted';
  exception when unique_violation then null; end;
  begin
    insert into public.datasets(workspace_id, owner_id, name, status) values (a, '20000000-0000-0000-0000-000000000002', 'Wrong owner', 'archived');
    raise exception 'cross-workspace dataset owner accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.dataset_imports(workspace_id, dataset_id, actor_id, status)
    values (a, '30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'pending');
    raise exception 'cross-workspace import accepted';
  exception when foreign_key_violation then null; end;
end $$;

select set_config('test.workspace_b', (select workspace_id::text from public.workspace_owners
  where user_id = '20000000-0000-0000-0000-000000000002'), true);
set local role anon;
do $$ begin
  begin
    if exists (select 1 from public.datasets) then raise exception 'anonymous dataset access'; end if;
  exception when insufficient_privilege then null; end;
  begin
    if exists (select 1 from public.dataset_imports) then raise exception 'anonymous import history access'; end if;
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true);
do $$ declare affected integer; begin
  if (select count(*) from public.datasets) <> 1 or not exists (select 1 from public.datasets where name='Dataset A')
    or (select count(*) from public.dataset_imports) <> 1 then raise exception 'workspace A isolation failed'; end if;
  begin
    insert into public.datasets(workspace_id, owner_id, name) values (gen_random_uuid(), auth.uid(), 'Forbidden');
    raise exception 'direct dataset write accepted';
  exception when insufficient_privilege then null; end;
  begin
    update public.datasets set name = 'forged' where id = '30000000-0000-0000-0000-000000000002';
    get diagnostics affected = row_count;
    if affected <> 0 then raise exception 'cross-workspace dataset update accepted'; end if;
  exception when insufficient_privilege then null; end;
  begin
    delete from public.datasets where id = '30000000-0000-0000-0000-000000000002';
    get diagnostics affected = row_count;
    if affected <> 0 then raise exception 'cross-workspace dataset deletion accepted'; end if;
  exception when insufficient_privilege then null; end;
  begin
    insert into public.dataset_imports(workspace_id, dataset_id, actor_id, status)
      values (current_setting('test.workspace_b')::uuid, '30000000-0000-0000-0000-000000000002', auth.uid(), 'pending');
    raise exception 'cross-workspace import creation accepted';
  exception when insufficient_privilege then null; end;
  begin
    update public.dataset_imports set safe_error_code = 'FORGED'
      where dataset_id = '30000000-0000-0000-0000-000000000002';
    get diagnostics affected = row_count;
    if affected <> 0 then raise exception 'cross-workspace import update accepted'; end if;
  exception when insufficient_privilege then null; end;
  begin
    delete from public.dataset_imports where dataset_id = '30000000-0000-0000-0000-000000000002';
    get diagnostics affected = row_count;
    if affected <> 0 then raise exception 'cross-workspace import deletion accepted'; end if;
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true);
do $$ begin
  if (select count(*) from public.datasets) <> 1 or not exists (select 1 from public.datasets where name='Dataset B')
    or (select count(*) from public.dataset_imports) <> 1 then raise exception 'workspace B isolation failed'; end if;
end $$;
reset role;
do $$ declare item record; begin
  for item in select p.oid, p.prosecdef, p.proconfig, p.proowner from pg_proc p
    where p.oid in ('app_private.provision_new_user()'::regprocedure, 'public.wi_registration_ready()'::regprocedure)
  loop
    if not item.prosecdef or pg_get_userbyid(item.proowner) <> 'migration_owner' or not exists
      (select 1 from unnest(item.proconfig) setting where setting = 'search_path=""')
      then raise exception 'onboarding function owner or security configuration incorrect'; end if;
  end loop;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('workspace_owners', 'datasets', 'dataset_imports')
      and not c.relrowsecurity) then raise exception 'onboarding table missing RLS'; end if;
  if has_function_privilege('anon', 'app_private.provision_new_user()', 'execute')
    or has_function_privilege('authenticated', 'app_private.provision_new_user()', 'execute')
    or has_function_privilege('service_role', 'app_private.provision_new_user()', 'execute')
    then raise exception 'provisioning trigger function executable by application role'; end if;
  if has_function_privilege('anon', 'public.wi_registration_ready()', 'execute')
    or has_function_privilege('authenticated', 'public.wi_registration_ready()', 'execute')
    or not has_function_privilege('service_role', 'public.wi_registration_ready()', 'execute')
    then raise exception 'registration readiness ACL incorrect'; end if;
end $$;
set local role service_role;
do $$ begin if not public.wi_registration_ready() then raise exception 'enabled trigger not ready'; end if; end $$;
reset role;
alter table auth.users disable trigger webintent_provision_user;
set local role service_role;
do $$ begin if public.wi_registration_ready() then raise exception 'disabled trigger reported ready'; end if; end $$;
reset role;
rollback;
