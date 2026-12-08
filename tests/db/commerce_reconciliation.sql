\set ON_ERROR_STOP on
begin;
do $$ begin
 if has_function_privilege('anon','public.wi_commerce_reconcile(uuid,uuid,text,uuid)','execute')
 or has_function_privilege('authenticated','public.wi_commerce_reconcile(uuid,uuid,text,uuid)','execute')
 or not has_function_privilege('service_role','public.wi_commerce_reconcile(uuid,uuid,text,uuid)','execute')
 then raise exception 'unexpected reconciliation ACL'; end if;
end $$;
insert into auth.users(id) values ('73000000-0000-4000-8000-000000000001'),('73000000-0000-4000-8000-000000000002');
select set_config('test.a',(select workspace_id::text from public.workspace_owners where user_id='73000000-0000-4000-8000-000000000001'),true);
select set_config('test.b',(select workspace_id::text from public.workspace_owners where user_id='73000000-0000-4000-8000-000000000002'),true);
set local role service_role;
do $$ declare r jsonb; begin
 r:=public.wi_commerce_reconcile('73000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),gen_random_uuid());
 if r <> '{"status":"unknown"}'::jsonb then raise exception 'absent workflow must be unknown'; end if;
end $$;
select set_config('test.import',public.wi_commerce_preview('73000000-0000-4000-8000-000000000001','Recovery','USD','{}',
 '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"1","unit_price":"5"}]')::text,true);
select public.wi_commerce_confirm('73000000-0000-4000-8000-000000000001',current_setting('test.import')::uuid,gen_random_uuid());
select set_config('test.workflow',public.wi_commerce_run('73000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,
 repeat('a',64),'Same question','2026-11-30','demo','[{"operation":"revenue_summary"}]',gen_random_uuid())->>'workflowId',true);
-- Another identical question has a distinct key and must not be confused with the first.
select public.wi_commerce_run('73000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,
 repeat('b',64),'Same question','2026-11-30','demo','[{"operation":"revenue_summary"}]',gen_random_uuid());
do $$ declare r jsonb; begin
 r:=public.wi_commerce_reconcile('73000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),gen_random_uuid());
 if r->>'workflowId' <> current_setting('test.workflow') or r->>'status' <> 'succeeded' then raise exception 'wrong reconciliation: %',r; end if;
 r:=public.wi_commerce_reconcile('73000000-0000-4000-8000-000000000002',current_setting('test.b')::uuid,repeat('a',64),gen_random_uuid());
 if r <> '{"status":"unknown"}'::jsonb then raise exception 'other actor saw workflow'; end if;
 begin
  perform public.wi_commerce_reconcile('73000000-0000-4000-8000-000000000002',current_setting('test.a')::uuid,repeat('a',64),gen_random_uuid());
  raise exception 'forged workspace accepted';
 exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
delete from public.workspace_permissions where workspace_id=current_setting('test.a')::uuid
 and user_id='73000000-0000-4000-8000-000000000001' and permission='customers.read';
set local role service_role;
do $$ begin
 begin
  perform public.wi_commerce_reconcile('73000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),gen_random_uuid());
  raise exception 'revoked access accepted';
 exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
rollback;
