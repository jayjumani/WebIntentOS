\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('90000000-0000-4000-8000-000000000001'), ('90000000-0000-4000-8000-000000000002');
select set_config('test.generic_a', (select workspace_id::text from public.workspace_owners where user_id='90000000-0000-4000-8000-000000000001'), true);
select set_config('test.generic_b', (select workspace_id::text from public.workspace_owners where user_id='90000000-0000-4000-8000-000000000002'), true);
do $$ begin
  if has_function_privilege('anon', 'public.wi_generic_confirm(uuid,uuid,uuid)', 'execute') or has_function_privilege('authenticated', 'public.wi_generic_confirm(uuid,uuid,uuid)', 'execute') or not has_function_privilege('service_role', 'public.wi_generic_confirm(uuid,uuid,uuid)', 'execute') then raise exception 'incorrect RPC privileges'; end if;
end $$;
set local role service_role;
select set_config('test.generic_import', public.wi_generic_preview('90000000-0000-4000-8000-000000000001', 'Synthetic', '[{"name":"Order text","type":"text","missing":0}]', '[["one"],["two"]]', 0, repeat('a',64))::text, true);
do $$ begin
  begin perform public.wi_generic_confirm('90000000-0000-4000-8000-000000000002', current_setting('test.generic_import')::uuid, gen_random_uuid()); raise exception 'cross-workspace confirmation allowed';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
end $$;
reset role;
delete from public.workspace_permissions where workspace_id=current_setting('test.generic_a')::uuid and user_id='90000000-0000-4000-8000-000000000001' and permission='workspace.manage';
set local role service_role;
do $$ begin
  begin perform public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_import')::uuid, gen_random_uuid()); raise exception 'revoked import accepted';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
insert into public.workspace_permissions(workspace_id, user_id, permission) values (current_setting('test.generic_a')::uuid, '90000000-0000-4000-8000-000000000001', 'workspace.manage');
create function pg_temp.reject_generic_audit() returns trigger language plpgsql as $$
begin if new.event_type = 'dataset.import' then raise exception 'synthetic audit failure'; end if; return new; end $$;
create trigger reject_generic_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_generic_audit();
set local role service_role;
do $$ begin
  begin perform public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_import')::uuid, gen_random_uuid()); raise exception 'audit failure accepted';
  exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.generic_datasets where workspace_id=current_setting('test.generic_a')::uuid) or exists (select 1 from public.generic_dataset_rows where workspace_id=current_setting('test.generic_a')::uuid) then raise exception 'audit failure left partial records'; end if;
end $$;
drop trigger reject_generic_audit on app_private.audit_events;
set local role service_role;
select set_config('test.generic_dataset', public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_import')::uuid, gen_random_uuid())::text, true);
do $$ begin
  if public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_import')::uuid, gen_random_uuid())::text <> current_setting('test.generic_dataset') then raise exception 'confirmation not idempotent'; end if;
  if jsonb_array_length(public.wi_generic_datasets('90000000-0000-4000-8000-000000000002', null)) <> 0 then raise exception 'cross-workspace data leak'; end if;
  begin perform public.wi_generic_datasets('90000000-0000-4000-8000-000000000002', current_setting('test.generic_dataset')::uuid); raise exception 'cross-workspace detail allowed';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
end $$;
select set_config('test.generic_duplicate', public.wi_generic_preview('90000000-0000-4000-8000-000000000001', 'Duplicate', '[{"name":"Order text","type":"text","missing":0}]', '[["one"],["two"]]', 0, repeat('a',64))::text, true);
do $$ begin
  if public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_duplicate')::uuid, gen_random_uuid())::text <> current_setting('test.generic_dataset') then raise exception 'duplicate import created a dataset'; end if;
end $$;
select set_config('test.generic_import2', public.wi_generic_preview('90000000-0000-4000-8000-000000000001', 'Second', '[{"name":"Other","type":"text","missing":0}]', '[["three"]]', 0, repeat('b',64))::text, true);
select public.wi_generic_confirm('90000000-0000-4000-8000-000000000001', current_setting('test.generic_import2')::uuid, gen_random_uuid());
reset role;
do $$ begin
  if (select count(*) from public.generic_datasets where workspace_id=current_setting('test.generic_a')::uuid) <> 2 or
     (select count(*) from public.generic_dataset_rows where workspace_id=current_setting('test.generic_a')::uuid) <> 3 then raise exception 'incorrect dataset persistence'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '90000000-0000-4000-8000-000000000002', true);
do $$ begin
  if exists (select 1 from public.generic_datasets where workspace_id=current_setting('test.generic_a')::uuid) or exists (select 1 from public.generic_dataset_rows where workspace_id=current_setting('test.generic_a')::uuid) then raise exception 'RLS isolation failed'; end if;
end $$;
reset role;
rollback;
