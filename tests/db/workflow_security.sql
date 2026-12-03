\set ON_ERROR_STOP on
begin;
insert into public.workspace_permissions values
  ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','history.read.shared'),
  ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','history.read.workspace');
insert into public.orders(workspace_id,order_id,order_date,status,total_amount,currency)
select '10000000-0000-0000-0000-000000000001', 'synthetic-' || lpad(n::text, 4, '0'), '2026-11-30', 'shipped', 0.1, 'INR' from generate_series(1,102) n;
insert into public.payments(workspace_id,payment_id,order_id,status,amount)
select '10000000-0000-0000-0000-000000000001', 'synthetic-payment-' || n, 'synthetic-' || lpad(n::text, 4, '0'), 'pending', 0.1 from generate_series(1,102) n;
set role authenticated;
do $$ begin
  begin perform app_private.use_actor('00000000-0000-0000-0000-000000000001'); raise exception 'authenticated actor spoofing allowed';
  exception when insufficient_privilege then null; end;
  begin perform public.wi_history('00000000-0000-0000-0000-000000000001','mine',10,null,null,gen_random_uuid()); raise exception 'browser RPC allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role service_role;
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('b',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()) as response \gset
select (:'response'::jsonb->>'workflowId') as workflow_id, (:'response'::jsonb->>'claimToken') as claim_token \gset
select set_config('test.workflow_id', :'workflow_id', true), set_config('test.claim_token', :'claim_token', true);
do $$ declare duplicate jsonb; begin
  duplicate := public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('b',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid());
  if duplicate->>'workflowId' <> current_setting('test.workflow_id') or duplicate->>'claimToken' is not null then raise exception 'idempotency failed'; end if;
  begin perform public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('b',64),'Different request','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()); raise exception 'idempotency conflict was accepted';
  exception when raise_exception then if sqlerrm <> 'IDEMPOTENCY_CONFLICT' then raise; end if; end;
  begin perform public.wi_begin('00000000-0000-0000-0000-000000000002',repeat('c',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()); raise exception 'viewer execution allowed';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
select public.wi_start('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,:'claim_token'::uuid,gen_random_uuid());
select public.wi_execute('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,:'claim_token'::uuid,gen_random_uuid()) as response \gset
select (:'response'::jsonb->'result'->>'nextCursor') as next_cursor \gset
select set_config('test.cursor', :'next_cursor', true);
do $$ declare detail jsonb; history jsonb; begin
  detail := public.wi_detail('00000000-0000-0000-0000-000000000001', current_setting('test.workflow_id')::uuid, gen_random_uuid(), current_setting('test.cursor')::uuid);
  if jsonb_array_length(detail->'result'->'rows') <> 3 then raise exception 'result pagination failed'; end if;
  begin perform public.wi_detail('00000000-0000-0000-0000-000000000001',current_setting('test.workflow_id')::uuid,gen_random_uuid(),gen_random_uuid()); raise exception 'tampered cursor accepted';
  exception when raise_exception then if sqlerrm <> 'INVALID_CURSOR' then raise; end if; end;
  detail := public.wi_detail('00000000-0000-0000-0000-000000000002', current_setting('test.workflow_id')::uuid, gen_random_uuid(), null);
  if detail->>'requestText' is not null or detail->'result' <> 'null'::jsonb then raise exception 'shared history exposed private details'; end if;
  history := public.wi_history('00000000-0000-0000-0000-000000000004','workspace',20,null,null,gen_random_uuid());
  if jsonb_array_length(history->'items') <> 1 or history->'items'->0->>'requestText' is not null then raise exception 'admin history failed'; end if;
end $$;
reset role;
rollback;
