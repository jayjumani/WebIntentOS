\set ON_ERROR_STOP on
begin;
do $$ begin
  begin
    perform app_private.prune_demo_history('10000000-0000-0000-0000-000000000001','DEMO_WORKSPACE_CONFIRMED');
    raise exception 'unconfigured workspace accepted';
  exception when raise_exception then if sqlerrm <> 'DEMO_RETENTION_NOT_ENABLED' then raise; end if; end;
end $$;
update public.workspaces set retention_profile = 'demo_90_days' where id = '10000000-0000-0000-0000-000000000001';
insert into app_private.workflows(id,workspace_id,actor_id,key_hash,request_text,status,business_date,clock_mode,created_at,updated_at) values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',repeat('1',64),'old terminal','succeeded','2026-11-30','demo',now()-interval '101 days',now()-interval '100 days'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',repeat('2',64),'recent terminal','failed','2026-11-30','demo',now()-interval '2 days',now()-interval '1 day'),
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',repeat('3',64),'active','running','2026-11-30','demo',now()-interval '101 days',now()-interval '100 days'),
 ('20000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',repeat('4',64),'recent audit','expired','2026-11-30','demo',now()-interval '101 days',now()-interval '100 days'),
 ('20000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003',repeat('5',64),'other workspace','failed','2026-11-30','demo',now()-interval '101 days',now()-interval '100 days');
insert into app_private.workflow_steps(workflow_id,status) values ('20000000-0000-0000-0000-000000000001','succeeded');
insert into app_private.workflow_attempts(workflow_id,status) values ('20000000-0000-0000-0000-000000000001','succeeded');
insert into app_private.result_cursors(workflow_id,actor_id,order_date,order_id) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','2026-11-30','A');
insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome,occurred_at) values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',gen_random_uuid(),'old','allowed',now()-interval '100 days'),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003',gen_random_uuid(),'active','allowed',now()-interval '100 days'),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004',gen_random_uuid(),'recent','allowed',now()-interval '1 day'),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',null,gen_random_uuid(),'history','allowed',now()-interval '100 days');
do $$ declare result jsonb; begin
  result := app_private.prune_demo_history('10000000-0000-0000-0000-000000000001','DEMO_WORKSPACE_CONFIRMED');
  if (result->>'workflowsDeleted')::integer <> 1 or (result->>'auditEventsDeleted')::integer <> 2 then raise exception 'unexpected cleanup counts'; end if;
  if exists (select 1 from app_private.workflows where id='20000000-0000-0000-0000-000000000001') then raise exception 'old workflow retained'; end if;
  if (select count(*) from app_private.workflows where id in ('20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000005')) <> 4 then raise exception 'protected workflow removed'; end if;
  if exists (select 1 from app_private.result_cursors where workflow_id='20000000-0000-0000-0000-000000000001') then raise exception 'cursor retained'; end if;
  if not exists (select 1 from app_private.audit_events where event_type='active') then raise exception 'active workflow audit removed'; end if;
end $$;
rollback;
