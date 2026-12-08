\set ON_ERROR_STOP on
begin;
do $$ begin
 if has_function_privilege('anon','public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid)','execute')
 or has_function_privilege('authenticated','public.wi_commerce_detail(uuid,uuid,uuid)','execute')
 or not has_function_privilege('service_role','public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid)','execute')
 then raise exception 'unexpected workflow function ACL'; end if;
end $$;
insert into auth.users(id) values ('70000000-0000-4000-8000-000000000001'),('70000000-0000-4000-8000-000000000002');
select set_config('test.a',(select workspace_id::text from public.workspace_owners where user_id='70000000-0000-4000-8000-000000000001'),true);
select set_config('test.b',(select workspace_id::text from public.workspace_owners where user_id='70000000-0000-4000-8000-000000000002'),true);
set local role service_role;
select set_config('test.import', public.wi_commerce_preview('70000000-0000-4000-8000-000000000001','Sales','USD','{}',
 '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"2","unit_price":"12.25"},{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Other","region":"West","quantity":"1","unit_price":"3.10"}]')::text,true);
select public.wi_commerce_confirm('70000000-0000-4000-8000-000000000001',current_setting('test.import')::uuid,gen_random_uuid());
select set_config('test.actions','[{"operation":"revenue_summary"},{"operation":"revenue_by_region"},{"operation":"top_products"},{"operation":"revenue_trends","grouping":"month"}]',true);
select set_config('test.run',public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),'Revenue and trends','2026-11-30','demo',current_setting('test.actions')::jsonb,gen_random_uuid())->>'workflowId',true);
do $$ declare r jsonb; begin
 r:=public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),'Revenue and trends','2026-11-30','demo',current_setting('test.actions')::jsonb,gen_random_uuid());
 if r->>'workflowId' <> current_setting('test.run') or r->>'status' <> 'succeeded' then raise exception 'replay failed: %',r; end if;
 r:=public.wi_commerce_detail('70000000-0000-4000-8000-000000000001',current_setting('test.run')::uuid,gen_random_uuid());
 if r->>'kind'<>'commerce' or r->>'requestText'<>'Revenue and trends' or jsonb_array_length(r->'plan')<>4
 or jsonb_array_length(r->'results')<>4 or (r#>>'{results,0,result,totalRevenue}')::numeric<>27.6
 or (r#>>'{results,0,result,orderCount}')::int<>1 then raise exception 'wrong detail: %',r; end if;
 if public.wi_commerce_detail('70000000-0000-4000-8000-000000000002',current_setting('test.run')::uuid,gen_random_uuid()) is not null then raise exception 'cross workspace detail'; end if;
 r:=public.wi_commerce_history('70000000-0000-4000-8000-000000000002','mine',20,null,null,gen_random_uuid());
 if jsonb_array_length(r->'items')<>0 then raise exception 'cross workspace history'; end if;
 r:=public.wi_commerce_history('70000000-0000-4000-8000-000000000001','mine',20,null,null,gen_random_uuid());
 if r#>>'{items,0,actionLabel}'<>'Commerce analytics' then raise exception 'incorrect history label'; end if;
 begin perform public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('a',64),'Other question','2026-11-30','demo',current_setting('test.actions')::jsonb,gen_random_uuid()); raise exception 'conflicting replay accepted';
 exception when raise_exception then if sqlerrm<>'IDEMPOTENCY_CONFLICT' then raise; end if; end;
 begin perform public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('b',64),'Bad','2026-11-30','demo','[{"operation":"revenue_summary","sql":"DROP TABLE x"}]',gen_random_uuid()); raise exception 'SQL injection accepted';
 exception when raise_exception then if sqlerrm<>'INVALID_INPUT' then raise; end if; end;
 begin perform public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.b')::uuid,repeat('b',64),'Bad','2026-11-30','demo','[{"operation":"revenue_summary"}]',gen_random_uuid()); raise exception 'foreign workspace accepted';
 exception when raise_exception then if sqlerrm<>'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from app_private.workflows where id=current_setting('test.run')::uuid)<>1
 or (select count(*) from app_private.audit_events where workflow_id=current_setting('test.run')::uuid and event_type='commerce.workflow.completed')<>1
 then raise exception 'duplicate workflow or audit'; end if;
end $$;
-- The second operation fails after the first succeeded; inner writes must all roll back.
create temporary table analytics_test_counter(n integer not null);
insert into analytics_test_counter values (0);
grant select, update on analytics_test_counter to migration_owner;
create function pg_temp.fail_analytics() returns trigger language plpgsql as $$ begin
 if new.event_type='commerce.analytics' then
   update pg_temp.analytics_test_counter set n=n+1;
   if (select n from pg_temp.analytics_test_counter)=2 then raise exception 'test failure'; end if;
 end if;
 return new;
end $$;
create trigger fail_analytics before insert on app_private.audit_events for each row execute function pg_temp.fail_analytics();
set local role service_role;
select set_config('test.fail_correlation',gen_random_uuid()::text,true);
select set_config('test.failed',public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('c',64),'Failure','2026-11-30','demo',current_setting('test.actions')::jsonb,current_setting('test.fail_correlation')::uuid)->>'workflowId',true);
do $$ declare r jsonb; begin
 r:=public.wi_commerce_detail('70000000-0000-4000-8000-000000000001',current_setting('test.failed')::uuid,gen_random_uuid());
 if r->>'status'<>'failed' or r->'results'<>'null'::jsonb or r->>'errorCode'<>'ANALYTICS_FAILED' then raise exception 'partial result or missing failure: %',r; end if;
end $$;
reset role;
drop trigger fail_analytics on app_private.audit_events;
do $$ begin
 if exists (select 1 from app_private.audit_events where correlation_id=current_setting('test.fail_correlation')::uuid and event_type='commerce.analytics')
 then raise exception 'partial analytics audit survived rollback'; end if;
end $$;
delete from public.workspace_permissions where workspace_id=current_setting('test.a')::uuid and user_id='70000000-0000-4000-8000-000000000001' and permission='customers.read';
set local role service_role;
do $$ begin
 begin perform public.wi_commerce_run('70000000-0000-4000-8000-000000000001',current_setting('test.a')::uuid,repeat('d',64),'Denied','2026-11-30','demo',current_setting('test.actions')::jsonb,gen_random_uuid()); raise exception 'revocation ignored';
 exception when raise_exception then if sqlerrm<>'FORBIDDEN' then raise; end if; end;
 begin perform public.wi_commerce_detail('70000000-0000-4000-8000-000000000001',current_setting('test.run')::uuid,gen_random_uuid()); raise exception 'revocation ignored for result';
 exception when raise_exception then if sqlerrm<>'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
rollback;
