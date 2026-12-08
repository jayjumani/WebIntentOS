\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values
 ('72000000-0000-4000-8000-000000000001'),
 ('72000000-0000-4000-8000-000000000002'),
 ('72000000-0000-4000-8000-000000000003'),
 ('72000000-0000-4000-8000-000000000004');
select set_config('test.workspace', (select workspace_id::text from public.workspace_owners
 where user_id='72000000-0000-4000-8000-000000000001'), true);
update public.workspace_memberships set status='revoked'
 where user_id in ('72000000-0000-4000-8000-000000000002','72000000-0000-4000-8000-000000000003');
insert into public.workspace_memberships(workspace_id,user_id,role,status) values
 (current_setting('test.workspace')::uuid,'72000000-0000-4000-8000-000000000002','admin','active'),
 (current_setting('test.workspace')::uuid,'72000000-0000-4000-8000-000000000003','analyst','active');
insert into public.workspace_permissions(workspace_id,user_id,permission) values
 (current_setting('test.workspace')::uuid,'72000000-0000-4000-8000-000000000002','history.read.workspace'),
 (current_setting('test.workspace')::uuid,'72000000-0000-4000-8000-000000000003','history.read.workspace');
set local role service_role;
select set_config('test.import', public.wi_commerce_preview('72000000-0000-4000-8000-000000000001','Security','USD','{}',
 '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"1","unit_price":"5"}]')::text,true);
select public.wi_commerce_confirm('72000000-0000-4000-8000-000000000001',current_setting('test.import')::uuid,gen_random_uuid());
select set_config('test.workflow', public.wi_commerce_run('72000000-0000-4000-8000-000000000001',
 current_setting('test.workspace')::uuid,repeat('1',64),'Private question','2026-11-30','demo',
 '[{"operation":"revenue_summary"}]',gen_random_uuid())->>'workflowId',true);
do $$ declare detail jsonb; history jsonb; begin
 detail := public.wi_commerce_detail('72000000-0000-4000-8000-000000000002',current_setting('test.workflow')::uuid,gen_random_uuid());
 if detail->>'workflowId' <> current_setting('test.workflow') or detail->'requestText' <> 'null'::jsonb
   or detail->'plan' <> 'null'::jsonb or detail->'results' <> 'null'::jsonb then
   raise exception 'non-owner admin detail was not redacted: %', detail;
 end if;
 history := public.wi_commerce_history('72000000-0000-4000-8000-000000000002','workspace',20,null,null,gen_random_uuid());
 if jsonb_array_length(history->'items') <> 1 or history#>>'{items,0,workflowId}' <> current_setting('test.workflow')
   or history#>'{items,0,requestText}' <> 'null'::jsonb then raise exception 'admin history not redacted: %', history; end if;
 begin
   perform public.wi_commerce_detail('72000000-0000-4000-8000-000000000003',current_setting('test.workflow')::uuid,gen_random_uuid());
   raise exception 'non-admin detail was exposed';
 exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
 begin
   perform public.wi_commerce_history('72000000-0000-4000-8000-000000000003','workspace',20,null,null,gen_random_uuid());
   raise exception 'non-admin workspace history was exposed';
 exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
 if public.wi_commerce_detail('72000000-0000-4000-8000-000000000004',current_setting('test.workflow')::uuid,gen_random_uuid()) is not null
   then raise exception 'foreign workspace detail was exposed'; end if;
end $$;
reset role;
delete from public.workspace_permissions where workspace_id=current_setting('test.workspace')::uuid
 and user_id='72000000-0000-4000-8000-000000000002' and permission='history.read.workspace';
set local role service_role;
do $$ begin
 begin
   perform public.wi_commerce_detail('72000000-0000-4000-8000-000000000002',current_setting('test.workflow')::uuid,gen_random_uuid());
   raise exception 'admin without history permission saw detail';
 exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
end $$;
reset role;

-- Fail individual audit writes and prove the whole workflow transaction is rolled back.
create function pg_temp.reject_commerce_audit() returns trigger language plpgsql as $$ begin
 if (current_setting('test.audit_failure',true)='approved' and new.event_type='commerce.workflow.approved')
 or (current_setting('test.audit_failure',true)='succeeded' and new.event_type='commerce.workflow.completed' and new.outcome='succeeded')
 or (current_setting('test.audit_failure',true)='failed' and new.event_type in ('commerce.analytics','commerce.workflow.completed'))
 then raise exception 'synthetic audit failure'; end if;
 return new;
end $$;
create trigger reject_commerce_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_commerce_audit();
set local role service_role;
do $$ declare mode text; marker text; begin
 foreach mode in array array['approved','succeeded','failed'] loop
  marker := repeat(case mode when 'approved' then '2' when 'succeeded' then '3' else '4' end,64);
  perform set_config('test.audit_failure',mode,true);
  begin
   perform public.wi_commerce_run('72000000-0000-4000-8000-000000000001',current_setting('test.workspace')::uuid,
     marker,'Audit failure','2026-11-30','demo','[{"operation":"revenue_summary"}]',gen_random_uuid());
   raise exception 'audit failure incorrectly reported success';
  exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
 end loop;
end $$;
reset role;
do $$ begin
 if exists (select 1 from app_private.workflows where workspace_id=current_setting('test.workspace')::uuid
  and key_hash in (repeat('2',64),repeat('3',64),repeat('4',64))) then
  raise exception 'workflow survived failed audit';
 end if;
end $$;
rollback;
