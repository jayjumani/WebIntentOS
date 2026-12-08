\set ON_ERROR_STOP on
begin;
do $$ begin
  if has_function_privilege('anon', 'public.wi_commerce_preview(uuid,text,text,jsonb,jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.wi_commerce_confirm(uuid,uuid,uuid)', 'execute')
    or not has_function_privilege('service_role', 'public.wi_commerce_confirm(uuid,uuid,uuid)', 'execute')
    or not (select prosecdef from pg_proc where oid = 'public.wi_commerce_confirm(uuid,uuid,uuid)'::regprocedure)
    or (select pg_get_userbyid(proowner) from pg_proc where oid = 'public.wi_commerce_confirm(uuid,uuid,uuid)'::regprocedure) <> 'migration_owner'
    then raise exception 'unexpected import function ownership or ACL'; end if;
end $$;
insert into auth.users(id) values ('50000000-0000-0000-0000-000000000001'), ('50000000-0000-0000-0000-000000000002');
select set_config('test.a', (select workspace_id::text from public.workspace_owners where user_id = '50000000-0000-0000-0000-000000000001'), true);
select set_config('test.b', (select workspace_id::text from public.workspace_owners where user_id = '50000000-0000-0000-0000-000000000002'), true);

-- Removing the explicit grant or active membership must prevent even preview creation.
delete from public.workspace_permissions where user_id = '50000000-0000-0000-0000-000000000001' and permission = 'workspace.manage';
set local role service_role;
do $$ begin
  begin
    perform public.wi_commerce_preview('50000000-0000-0000-0000-000000000001', 'Denied', 'USD', '{}', '[{}]');
    raise exception 'preview accepted after permission revocation';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
insert into public.workspace_permissions(workspace_id, user_id, permission)
  values (current_setting('test.a')::uuid, '50000000-0000-0000-0000-000000000001', 'workspace.manage');
update public.workspace_memberships set status = 'revoked' where user_id = '50000000-0000-0000-0000-000000000001';
set local role service_role;
do $$ begin
  begin
    perform public.wi_commerce_preview('50000000-0000-0000-0000-000000000001', 'Denied', 'USD', '{}', '[{}]');
    raise exception 'preview accepted after membership revocation';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
update public.workspace_memberships set status = 'active' where user_id = '50000000-0000-0000-0000-000000000001';

set local role service_role;
select set_config('test.import', public.wi_commerce_preview('50000000-0000-0000-0000-000000000001', 'Synthetic', 'USD',
  '{"order_id":"Order ID"}', '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"2","unit_price":"12.25"},{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Gadget","region":"West","quantity":"1","unit_price":"3.00"}]')::text, true);
do $$ begin
  begin
    perform public.wi_commerce_confirm('50000000-0000-0000-0000-000000000002', current_setting('test.import')::uuid, gen_random_uuid());
    raise exception 'cross-workspace confirmation accepted';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
end $$;
reset role;

-- Revocation between preview and confirmation must prevent promotion.
delete from public.workspace_permissions where user_id = '50000000-0000-0000-0000-000000000001' and permission = 'customers.read';
set local role service_role;
do $$ begin
  begin
    perform public.wi_commerce_confirm('50000000-0000-0000-0000-000000000001', current_setting('test.import')::uuid, gen_random_uuid());
    raise exception 'confirmation accepted after permission revocation';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
insert into public.workspace_permissions(workspace_id, user_id, permission)
  values (current_setting('test.a')::uuid, '50000000-0000-0000-0000-000000000001', 'customers.read');

create function pg_temp.reject_commerce_audit() returns trigger language plpgsql as $$
begin if new.event_type = 'dataset.import' then raise exception 'synthetic audit failure'; end if; return new; end $$;
create trigger reject_commerce_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_commerce_audit();
set local role service_role;
do $$ begin
  begin
    perform public.wi_commerce_confirm('50000000-0000-0000-0000-000000000001', current_setting('test.import')::uuid, gen_random_uuid());
    raise exception 'audit failure accepted';
  exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.datasets where workspace_id = current_setting('test.a')::uuid)
    or exists (select 1 from public.commerce_items where workspace_id = current_setting('test.a')::uuid)
    or (select status from public.dataset_imports where id = current_setting('test.import')::uuid) <> 'pending'
    then raise exception 'audit failure left a partial import'; end if;
end $$;
drop trigger reject_commerce_audit on app_private.audit_events;
set local role service_role;
select set_config('test.dataset', public.wi_commerce_confirm('50000000-0000-0000-0000-000000000001', current_setting('test.import')::uuid, gen_random_uuid())::text, true);
do $$ begin
  if public.wi_commerce_confirm('50000000-0000-0000-0000-000000000001', current_setting('test.import')::uuid, gen_random_uuid())::text <> current_setting('test.dataset') then raise exception 'duplicate confirmation not idempotent'; end if;
  if public.wi_commerce_dataset('50000000-0000-0000-0000-000000000002', gen_random_uuid()) is not null then raise exception 'cross-workspace dataset returned'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.commerce_items where workspace_id = current_setting('test.a')::uuid) <> 2
    or (select rows_accepted from public.dataset_imports where id = current_setting('test.import')::uuid) <> 2
    or (select count(*) from app_private.audit_events where workspace_id = current_setting('test.a')::uuid and event_type = 'dataset.import') <> 1
    or not exists (select 1 from public.datasets where id = current_setting('test.dataset')::uuid
      and workspace_id = current_setting('test.a')::uuid and owner_id = '50000000-0000-0000-0000-000000000001')
    or not exists (select 1 from public.commerce_items where workspace_id = current_setting('test.a')::uuid
      and dataset_id = current_setting('test.dataset')::uuid and order_id = 'A' and quantity = 2 and unit_price = 12.25)
    or exists (select 1 from app_private.commerce_previews where import_id = current_setting('test.import')::uuid)
    then raise exception 'incorrect persisted count or audit'; end if;
  begin
    insert into public.orders(workspace_id, order_id, order_date, status, total_amount, currency)
      values (current_setting('test.a')::uuid, 'admin-attempt', '2026-11-30', 'processing', 1, 'USD');
    raise exception 'conflicting administrator import accepted';
  exception when raise_exception then if sqlerrm <> 'WORKSPACE_NOT_EMPTY' then raise; end if; end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '50000000-0000-0000-0000-000000000002', true);
do $$ begin
  begin
    perform 1 from public.commerce_items;
    raise exception 'direct browser read allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.wi_commerce_confirm('50000000-0000-0000-0000-000000000001', current_setting('test.import')::uuid, gen_random_uuid());
    raise exception 'browser RPC allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role webintent_backend_reader;
select set_config('request.jwt.claim.sub', '50000000-0000-0000-0000-000000000002', true);
do $$ begin
  if exists (select 1 from public.commerce_items) then raise exception 'cross-workspace row leak'; end if;
end $$;
select set_config('request.jwt.claim.sub', '50000000-0000-0000-0000-000000000001', true);
do $$ begin
  if (select count(*) from public.commerce_items) <> 2 then raise exception 'own workspace rows unavailable'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform 1 from public.commerce_items; raise exception 'anonymous read allowed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
