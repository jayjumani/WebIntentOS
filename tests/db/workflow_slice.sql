\set ON_ERROR_STOP on
begin;
insert into public.orders(workspace_id,order_id,order_date,status,total_amount,currency) values ('10000000-0000-0000-0000-000000000001','C','2026-11-24','shipped',100.10,'INR');
insert into public.orders(workspace_id,order_id,order_date,status,total_amount,currency) values ('10000000-0000-0000-0000-000000000001','D','2026-11-23','processing',500,'INR');
insert into public.orders(workspace_id,order_id,order_date,status,total_amount,currency) values ('10000000-0000-0000-0000-000000000001','E','2026-11-30','processing',2.30,'EUR');
insert into public.payments values ('10000000-0000-0000-0000-000000000001','P3','C','pending',0.10);
insert into public.payments values ('10000000-0000-0000-0000-000000000001','P4','C','pending',0.20);
insert into public.payments values ('10000000-0000-0000-0000-000000000001','P5','D','pending',500);
insert into public.payments values ('10000000-0000-0000-0000-000000000001','P6','E','pending',2.30);
set role service_role;
select public.wi_begin('00000000-0000-0000-0000-000000000001', repeat('a',64), 'Find orders with pending payments.', 'orders.pending_payment', null, '2026-11-30', 'demo', gen_random_uuid()) as response \gset
select (:'response'::jsonb->>'workflowId') as workflow_id, (:'response'::jsonb->>'claimToken') as claim_token \gset
select public.wi_start('00000000-0000-0000-0000-000000000001', :'workflow_id'::uuid, :'claim_token'::uuid, gen_random_uuid());
select public.wi_execute('00000000-0000-0000-0000-000000000001', :'workflow_id'::uuid, :'claim_token'::uuid, gen_random_uuid()) as response \gset
select (:'response'::jsonb->'result'->>'matchingOrders')::int = 3 as expected_count,
       :'response'::jsonb->'result'->'pendingTotals'->0->>'currency' = 'EUR' and :'response'::jsonb->'result'->'pendingTotals'->0->>'amount' = '2.30'
       and :'response'::jsonb->'result'->'pendingTotals'->1->>'currency' = 'INR' and :'response'::jsonb->'result'->'pendingTotals'->1->>'amount' = '12.64' as exact_total,
       jsonb_array_length(:'response'::jsonb->'result'->'rows') = 3 as no_duplicate \gset
\if :expected_count
\else
do $$ begin raise exception 'assertion failed: expected_count'; end $$;
\endif
\if :exact_total
\else
do $$ begin raise exception 'assertion failed: exact_total'; end $$;
\endif
\if :no_duplicate
\else
do $$ begin raise exception 'assertion failed: no_duplicate'; end $$;
\endif
select public.wi_detail('00000000-0000-0000-0000-000000000001', :'workflow_id'::uuid, gen_random_uuid(), null)->>'status' = 'succeeded' as reconnected \gset
\if :reconnected
\else
do $$ begin raise exception 'assertion failed: reconnected'; end $$;
\endif
rollback;
