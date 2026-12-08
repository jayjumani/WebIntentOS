\set ON_ERROR_STOP on
begin;
do $$ begin
  if has_function_privilege('anon','public.wi_commerce_analytics(uuid,text,date,date,text,uuid)','execute')
  or has_function_privilege('authenticated','public.wi_commerce_analytics(uuid,text,date,date,text,uuid)','execute')
  or not has_function_privilege('service_role','public.wi_commerce_analytics(uuid,text,date,date,text,uuid)','execute')
  or not (select prosecdef from pg_proc where oid='public.wi_commerce_analytics(uuid,text,date,date,text,uuid)'::regprocedure)
  or (select pg_get_userbyid(proowner) from pg_proc where oid='public.wi_commerce_analytics(uuid,text,date,date,text,uuid)'::regprocedure) <> 'migration_owner'
  then raise exception 'unexpected analytics function ACL or owner'; end if;
end $$;
insert into auth.users(id) values ('60000000-0000-4000-8000-000000000001'), ('60000000-0000-4000-8000-000000000002'), ('60000000-0000-4000-8000-000000000003');
select set_config('test.a', (select workspace_id::text from public.workspace_owners where user_id='60000000-0000-4000-8000-000000000001'), true);
set local role service_role;
select set_config('test.imp', public.wi_commerce_preview('60000000-0000-4000-8000-000000000001','Sales','USD','{}',
 '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"2","unit_price":"12.25"},
 {"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Gadget","region":"West","quantity":"1","unit_price":"3.10"},
 {"order_id":"B","order_date":"2026-12-01","customer_name":"Bea","product_name":"Widget","region":"East","quantity":"0.5","unit_price":"2.00"},
 {"order_id":"C","order_date":"2026-12-08","customer_name":"Cal","product_name":"Gadget","region":"East","quantity":"2","unit_price":"2.45"}]')::text, true);
select public.wi_commerce_confirm('60000000-0000-4000-8000-000000000001',current_setting('test.imp')::uuid,gen_random_uuid());
select set_config('test.impb', public.wi_commerce_preview('60000000-0000-4000-8000-000000000002','Other','EUR','{}',
 '[{"order_id":"Z","order_date":"2026-12-01","customer_name":"Z","product_name":"Other","region":"North","quantity":"1","unit_price":"99.00"}]')::text, true);
select public.wi_commerce_confirm('60000000-0000-4000-8000-000000000002',current_setting('test.impb')::uuid,gen_random_uuid());
do $$ declare r jsonb; begin
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary',null,null,null,gen_random_uuid());
  if r->>'currency' <> 'USD' or (r#>>'{result,totalRevenue}')::numeric <> 33.50
    or (r#>>'{result,orderCount}')::int <> 3 or (r#>>'{result,unitsSold}')::numeric <> 5.5
    or (r#>>'{result,averageOrderValue}')::numeric <> 11.166667 then raise exception 'wrong summary: %',r; end if;
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_by_region',null,null,null,gen_random_uuid());
  if r#>>'{result,rows,0,region}' <> 'West' or (r#>>'{result,rows,0,revenue}')::numeric <> 27.60
    or (r#>>'{result,rows,0,orderCount}')::int <> 1 or (r#>>'{result,rows,0,revenuePercentage}')::numeric <> 82.3881
    or r#>>'{result,rows,1,region}' <> 'East' then raise exception 'wrong region results: %',r; end if;
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','top_products',null,null,null,gen_random_uuid());
  if r#>>'{result,rows,0,productName}' <> 'Widget' or (r#>>'{result,rows,0,revenue}')::numeric <> 25.5
    or (r#>>'{result,rows,0,unitsSold}')::numeric <> 2.5 or (r#>>'{result,rows,1,revenue}')::numeric <> 8
    then raise exception 'wrong products: %',r; end if;
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_trends',null,null,'week',gen_random_uuid());
  if r#>>'{result,rows,0,period}' <> '2026-11-30' or (r#>>'{result,rows,0,revenue}')::numeric <> 28.60
    or (r#>>'{result,rows,0,orderCount}')::int <> 2 or r#>>'{result,rows,1,period}' <> '2026-12-07'
    then raise exception 'wrong weekly trend: %',r; end if;
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary','2026-12-01','2026-12-01',null,gen_random_uuid());
  if (r#>>'{result,totalRevenue}')::numeric <> 1 or (r#>>'{result,orderCount}')::int <> 1 then raise exception 'wrong date filter: %',r; end if;
  r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000002','revenue_summary',null,null,null,gen_random_uuid());
  if r->>'currency' <> 'EUR' or (r#>>'{result,totalRevenue}')::numeric <> 99 then raise exception 'cross workspace leak: %',r; end if;
  begin perform public.wi_commerce_analytics('60000000-0000-4000-8000-000000000003','revenue_summary',null,null,null,gen_random_uuid()); raise exception 'missing dataset accepted';
    exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  begin perform public.wi_commerce_analytics(null,'revenue_summary',null,null,null,gen_random_uuid()); raise exception 'null actor accepted';
    exception when raise_exception then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
  begin perform public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','invalid',null,null,null,gen_random_uuid()); raise exception 'invalid operation accepted';
    exception when raise_exception then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from app_private.audit_events where workspace_id=current_setting('test.a')::uuid and event_type='commerce.analytics') <> 5 then raise exception 'missing audit'; end if;
end $$;
-- Empty active datasets and empty date windows have explicit zero/null semantics.
insert into public.datasets(workspace_id, owner_id, name, schema_metadata)
 select workspace_id, user_id, 'Empty', '{"format":"flat-commerce-v1","currency":"GBP"}'::jsonb
 from public.workspace_owners where user_id='60000000-0000-4000-8000-000000000003';
-- Six tied products verify the top-five bound and deterministic name ordering.
insert into public.commerce_items(workspace_id,dataset_id,row_number,order_id,order_date,customer_name,product_name,region,quantity,unit_price)
 select d.workspace_id,d.id,n+1,'Z'||n,'2026-12-01','Z',chr(64+n),'North',1,1
 from public.datasets d cross join generate_series(1,6) as n
 where d.owner_id='60000000-0000-4000-8000-000000000002';
set local role service_role;
do $$ declare r jsonb; begin
 r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000003','revenue_summary',null,null,null,gen_random_uuid());
 if r->>'currency' <> 'GBP' or (r#>>'{result,totalRevenue}')::numeric <> 0
 or (r#>>'{result,orderCount}')::int <> 0 or r#>'{result,averageOrderValue}' <> 'null'::jsonb then raise exception 'wrong empty dataset result: %', r; end if;
 r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary','2027-01-01',null,null,gen_random_uuid());
 if (r#>>'{result,orderCount}')::int <> 0 or r#>'{result,averageOrderValue}' <> 'null'::jsonb then raise exception 'wrong empty window result: %', r; end if;
 r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_trends',null,null,'month',gen_random_uuid());
 if r#>>'{result,rows,0,period}' <> '2026-11-01' or (r#>>'{result,rows,1,revenue}')::numeric <> 5.9 then raise exception 'wrong monthly trend: %', r; end if;
 r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_trends',null,null,'day',gen_random_uuid());
 if jsonb_array_length(r#>'{result,rows}') <> 3 or r#>>'{result,rows,2,period}' <> '2026-12-08' then raise exception 'wrong daily trend: %', r; end if;
 r := public.wi_commerce_analytics('60000000-0000-4000-8000-000000000002','top_products',null,null,null,gen_random_uuid());
 if jsonb_array_length(r#>'{result,rows}') <> 5 or r#>>'{result,rows,0,productName}' <> 'Other'
 or r#>>'{result,rows,1,productName}' <> 'A' or r#>>'{result,rows,4,productName}' <> 'D' then raise exception 'wrong top product order: %', r; end if;
end $$;
reset role;
create function pg_temp.reject_analytics_audit() returns trigger language plpgsql as $$
begin if new.event_type = 'commerce.analytics' then raise exception 'synthetic audit failure'; end if; return new; end $$;
create trigger reject_analytics_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_analytics_audit();
set local role service_role;
do $$ begin
 begin perform public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary',null,null,null,gen_random_uuid()); raise exception 'analytics succeeded without audit';
 exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
end $$;
reset role;
drop trigger reject_analytics_audit on app_private.audit_events;
delete from public.workspace_permissions where user_id='60000000-0000-4000-8000-000000000001' and permission='orders.read';
set local role service_role;
do $$ begin
 begin perform public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary',null,null,null,gen_random_uuid()); raise exception 'revoked grant accepted';
 exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
set local role authenticated;
do $$ begin
 begin perform public.wi_commerce_analytics('60000000-0000-4000-8000-000000000001','revenue_summary',null,null,null,gen_random_uuid()); raise exception 'browser RPC accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
