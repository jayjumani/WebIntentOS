\set ON_ERROR_STOP on
begin;
set local statement_timeout = '10s';
insert into auth.users(id) values
 ('94000000-0000-4000-8000-000000000001'),
 ('94000000-0000-4000-8000-000000000002'),
 ('94000000-0000-4000-8000-000000000003');
select set_config('test.v2_workspace', (select workspace_id::text from public.workspace_owners where user_id='94000000-0000-4000-8000-000000000001'), true);
select set_config('test.v2_other_workspace', (select workspace_id::text from public.workspace_owners where user_id='94000000-0000-4000-8000-000000000002'), true);
update public.workspace_memberships set status='revoked' where user_id='94000000-0000-4000-8000-000000000003';
insert into public.workspace_memberships(workspace_id,user_id,role,status) values
 (current_setting('test.v2_workspace')::uuid,'94000000-0000-4000-8000-000000000003','admin','active');
insert into public.workspace_permissions(workspace_id,user_id,permission) values
 (current_setting('test.v2_workspace')::uuid,'94000000-0000-4000-8000-000000000003','history.read.workspace');
set local role service_role;
select set_config('test.v2_dataset', public.wi_generic_confirm('94000000-0000-4000-8000-000000000001',
 public.wi_generic_preview('94000000-0000-4000-8000-000000000001','Synthetic',
 '[{"name":"Category","type":"text","missing":0}]','[["A"],["B"]]',0,repeat('a',64)),gen_random_uuid())::text,true);
select set_config('test.v2_other_dataset', public.wi_generic_confirm('94000000-0000-4000-8000-000000000002',
 public.wi_generic_preview('94000000-0000-4000-8000-000000000002','Other',
 '[{"name":"Category","type":"text","missing":0}]','[["C"]]',0,repeat('b',64)),gen_random_uuid())::text,true);
set local statement_timeout = 0;
do $$ begin
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('0',64),'No timeout','2026-11-30','demo','{"version":2,"steps":[{"id":"s","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}',true,gen_random_uuid());
    raise exception 'missing timeout accepted';
  exception when raise_exception then if sqlerrm <> 'STATEMENT_TIMEOUT_REQUIRED' then raise; end if; end;
end $$;
set local statement_timeout = '10s';
do $$
declare result jsonb; detail jsonb; original uuid; legacy uuid;
  good jsonb := '{"version":2,"steps":[{"id":"all_rows","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}';
  invalid jsonb;
begin
  -- No implicit approval or SQL syntax from clients is accepted.
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('1',64),'Count','2026-11-30','demo',good,false,gen_random_uuid()); raise exception 'unapproved execution accepted';
  exception when raise_exception then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
  foreach invalid in array array[
    good || '{"sql":"select 1"}'::jsonb,
    jsonb_set(good,'{steps,0,where}','{"kind":"missing","column":0,"op":"is_null"}'::jsonb),
    jsonb_set(good,'{steps,0,groupBy}','[{"kind":"column","column":0,"equality":"source_text_exact"}]'::jsonb),
    jsonb_set(good,'{steps,0,metrics,0,op}','"sum"'::jsonb),
    jsonb_set(good,'{version}','1'::jsonb),
    jsonb_set(good,'{steps,0,metrics}','[{"id":"n","op":"count_rows","where":null},{"id":"n","op":"count_rows","where":null}]'::jsonb)
  ] loop
    begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
      repeat('2',64),'Invalid','2026-11-30','demo',invalid,true,gen_random_uuid()); raise exception 'invalid plan accepted';
    exception when raise_exception then if sqlerrm not in ('INVALID_INPUT','UNSUPPORTED_PLAN') then raise; end if; end;
  end loop;
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000002',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('3',64),'Wrong workspace','2026-11-30','demo',good,true,gen_random_uuid()); raise exception 'cross-workspace actor accepted';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_other_dataset')::uuid,
    repeat('3',64),'Wrong dataset','2026-11-30','demo',good,true,gen_random_uuid()); raise exception 'cross-workspace dataset accepted';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  result := public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('4',64),'Count','2026-11-30','demo',good,true,gen_random_uuid());
  if result->>'status' <> 'succeeded' then raise exception 'v2 execution did not succeed'; end if;
  original := (result->>'workflowId')::uuid;
  perform set_config('test.v2_workflow',original::text,true);
  detail := public.wi_generic_workflow_detail_v2('94000000-0000-4000-8000-000000000001',original,gen_random_uuid());
  if detail->>'planVersion' <> '2' or detail->'plan' <> good or detail#>>'{result,steps,0,rows,0,values,n}' <> '2'
    or detail->>'datasetId' <> current_setting('test.v2_dataset') then raise exception 'v2 persisted result invalid'; end if;
  detail := public.wi_generic_workflow_detail_v2('94000000-0000-4000-8000-000000000003',original,gen_random_uuid());
  if detail->'plan' <> 'null'::jsonb or detail->'result' <> 'null'::jsonb or detail->'datasetId' <> 'null'::jsonb then raise exception 'nonowner detail not redacted'; end if;
  if public.wi_generic_workflow_detail_v2('94000000-0000-4000-8000-000000000002',original,gen_random_uuid()) is not null then raise exception 'cross-workspace detail visible'; end if;
  result := public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('4',64),'Count','2026-11-30','demo',good,true,gen_random_uuid());
  if result->>'workflowId' <> original::text then raise exception 'v2 replay created another workflow'; end if;
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('4',64),'Changed','2026-11-30','demo',good,true,gen_random_uuid()); raise exception 'idempotency conflict accepted';
  exception when raise_exception then if sqlerrm <> 'IDEMPOTENCY_CONFLICT' then raise; end if; end;
  legacy := (public.wi_generic_run('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('5',64),'Legacy','2026-11-30','demo','[{"operation":"metric","metric":"row_count","columnIndex":null}]',gen_random_uuid())->>'workflowId')::uuid;
  if public.wi_generic_workflow_detail('94000000-0000-4000-8000-000000000001',legacy,gen_random_uuid())#>>'{results,0,value}' <> '2'
    or public.wi_generic_workflow_detail_v2('94000000-0000-4000-8000-000000000001',legacy,gen_random_uuid()) is not null then raise exception 'legacy history changed'; end if;
  begin
    perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
      repeat('6',64),'Rollback','2026-11-30','demo',good,true,gen_random_uuid());
    raise exception 'synthetic rollback';
  exception when raise_exception then if sqlerrm <> 'synthetic rollback' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if exists (select 1 from app_private.workflows where key_hash=repeat('6',64)) then raise exception 'rolled back workflow persisted'; end if;
  if (select count(*) from app_private.workflows where key_hash=repeat('4',64) and generic_plan_version=2) <> 1 then raise exception 'duplicate workflow persisted'; end if;
  if not exists (select 1 from app_private.audit_events where workflow_id=current_setting('test.v2_workflow')::uuid and event_type='generic.v2.workflow.approved')
    or not exists (select 1 from app_private.audit_events where workflow_id=current_setting('test.v2_workflow')::uuid and event_type='generic.v2.workflow.completed' and outcome='succeeded')
  then raise exception 'missing v2 audit'; end if;
  if has_function_privilege('anon','public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)','execute')
    or has_function_privilege('authenticated','public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)','execute')
    or not has_function_privilege('service_role','public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)','execute')
  then raise exception 'incorrect v2 RPC ACL'; end if;
  if has_function_privilege('anon','public.wi_generic_workflow_detail_v2(uuid,uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.wi_generic_workflow_detail_v2(uuid,uuid,uuid)','execute')
    or not has_function_privilege('service_role','public.wi_generic_workflow_detail_v2(uuid,uuid,uuid)','execute')
  then raise exception 'incorrect v2 detail ACL'; end if;
end $$;
update public.generic_datasets set row_count=3 where id=current_setting('test.v2_dataset')::uuid;
set local role service_role;
do $$ declare result jsonb; detail jsonb; begin
  result := public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('a',64),'Inconsistent dataset','2026-11-30','demo','{"version":2,"steps":[{"id":"s","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}',true,gen_random_uuid());
  if result->>'status' <> 'failed' then raise exception 'inconsistent dataset accepted'; end if;
  detail := public.wi_generic_workflow_detail_v2('94000000-0000-4000-8000-000000000001',(result->>'workflowId')::uuid,gen_random_uuid());
  if detail->'result' <> 'null'::jsonb then raise exception 'failed workflow has results'; end if;
end $$;
reset role;
update public.generic_datasets set row_count=2 where id=current_setting('test.v2_dataset')::uuid;
create function pg_temp.reject_v2_audit() returns trigger language plpgsql as $$ begin
  if new.event_type = current_setting('test.v2_audit_failure',true) then raise exception 'synthetic audit failure'; end if;
  return new;
end $$;
create trigger reject_v2_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_v2_audit();
set local role service_role;
do $$ declare mode text; marker text; good jsonb := '{"version":2,"steps":[{"id":"all_rows","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}'; begin
  foreach mode in array array['generic.v2.workflow.approved','generic.v2.workflow.completed'] loop
    marker := repeat(case when mode like '%.approved' then '7' else '8' end,64);
    perform set_config('test.v2_audit_failure',mode,true);
    begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
      marker,'Audit failure','2026-11-30','demo',good,true,gen_random_uuid()); raise exception 'audit failure accepted';
    exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
  end loop;
end $$;
reset role;
do $$ begin if exists (select 1 from app_private.workflows where key_hash in (repeat('7',64),repeat('8',64))) then raise exception 'audit failure left workflow'; end if; end $$;
delete from public.workspace_permissions where workspace_id=current_setting('test.v2_workspace')::uuid and user_id='94000000-0000-4000-8000-000000000001' and permission='intent.execute.read';
set local role service_role;
do $$ begin
  begin perform public.wi_generic_run_v2('94000000-0000-4000-8000-000000000001',current_setting('test.v2_workspace')::uuid,current_setting('test.v2_dataset')::uuid,
    repeat('9',64),'Revoked','2026-11-30','demo','{"version":2,"steps":[{"id":"s","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}',true,gen_random_uuid());
    raise exception 'revoked permission accepted';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
rollback;
