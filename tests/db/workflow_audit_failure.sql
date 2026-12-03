\set ON_ERROR_STOP on
begin;
set role service_role;
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('f',64),'Find orders with pending payments.','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()) as response \gset
select (:'response'::jsonb->>'workflowId') as workflow_id, (:'response'::jsonb->>'claimToken') as claim_token \gset
select set_config('test.failure_id', :'workflow_id', true),set_config('test.failure_claim', :'claim_token', true);
select public.wi_start('00000000-0000-0000-0000-000000000001',:'workflow_id'::uuid,:'claim_token'::uuid,gen_random_uuid());
reset role;
create function app_private.fail_test_audit() returns trigger language plpgsql as $$ begin raise exception 'synthetic audit failure'; end $$;
create trigger synthetic_audit_failure before insert on app_private.audit_events for each row when (new.event_type = 'results.read') execute function app_private.fail_test_audit();
set role service_role;
do $$ begin
  begin perform public.wi_execute('00000000-0000-0000-0000-000000000001',current_setting('test.failure_id')::uuid,current_setting('test.failure_claim')::uuid,gen_random_uuid()); raise exception 'audit failure returned results';
  exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if (select status from app_private.workflows where id=current_setting('test.failure_id')::uuid) <> 'running' then raise exception 'audit failure persisted success'; end if;
  if (select status from app_private.workflow_steps where workflow_id=current_setting('test.failure_id')::uuid) <> 'running' then raise exception 'audit failure persisted step success'; end if;
end $$;
rollback;
