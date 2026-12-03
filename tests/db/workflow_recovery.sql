\set ON_ERROR_STOP on
begin;
insert into public.customers values ('10000000-0000-0000-0000-000000000001','customer-a','Synthetic Name');
update public.orders set customer_id = 'customer-a' where workspace_id = '10000000-0000-0000-0000-000000000001' and order_id = 'A';
insert into public.workspace_permissions values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','customers.read');
set role service_role;
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('d',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()) as response \gset
select (:'response'::jsonb->>'workflowId') as workflow_id, (:'response'::jsonb->>'claimToken') as claim_token \gset
select public.wi_start('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,:'claim_token'::uuid,gen_random_uuid());
select public.wi_execute('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,:'claim_token'::uuid,gen_random_uuid()) as response \gset
select (:'response'::jsonb->'result'->'rows'->0->>'customer') = 'Synthetic Name' as customer_visible \gset
\if :customer_visible
\else
do $$ begin raise exception 'assertion failed: customer_visible'; end $$;
\endif
reset role;
delete from public.workspace_permissions where workspace_id='10000000-0000-0000-0000-000000000001' and user_id='00000000-0000-0000-0000-000000000001' and permission='customers.read';
set role service_role;
select (public.wi_detail('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,gen_random_uuid(),null)->'result'->'rows'->0->>'customer') is null as customer_revoked \gset
\if :customer_revoked
\else
do $$ begin raise exception 'assertion failed: customer_revoked'; end $$;
\endif
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('e',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()) as response \gset
select (:'response'::jsonb->>'workflowId') as stale_id, (:'response'::jsonb->>'claimToken') as stale_claim \gset
select public.wi_start('00000000-0000-0000-0000-000000000001',:'stale_id'::uuid,:'stale_claim'::uuid,gen_random_uuid());
reset role;
update app_private.workflows set claim_expires_at=clock_timestamp() - interval '1 second' where id=:'stale_id'::uuid;
set role service_role;
select (public.wi_detail('00000000-0000-0000-0000-000000000001',:'stale_id'::uuid,gen_random_uuid(),null)->>'status') = 'failed' as stale_failed \gset
\if :stale_failed
\else
do $$ begin raise exception 'assertion failed: stale_failed'; end $$;
\endif
select set_config('test.stale_id', :'stale_id', true),set_config('test.stale_claim', :'stale_claim', true);
do $$ begin
  begin perform public.wi_execute('00000000-0000-0000-0000-000000000001',current_setting('test.stale_id')::uuid,current_setting('test.stale_claim')::uuid,gen_random_uuid()); raise exception 'stale claim accepted';
  exception when raise_exception then if sqlerrm <> 'CLAIM_EXPIRED' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if (select status from app_private.workflow_attempts where workflow_id=current_setting('test.stale_id')::uuid) <> 'failed' then raise exception 'stale attempt was not reconciled'; end if;
end $$;
rollback;
