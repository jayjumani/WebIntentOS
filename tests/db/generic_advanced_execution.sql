\set ON_ERROR_STOP on
begin;
set local statement_timeout = '10s';
do $$ begin
  if '{"a":"x,y:z","b":[1,2]}'::jsonb::text <> '{"a": "x,y:z", "b": [1, 2]}' then
    raise exception 'unexpected jsonb storage text formatting';
  end if;
end $$;
insert into auth.users(id) values ('95000000-0000-4000-8000-000000000001'),('95000000-0000-4000-8000-000000000002');
select set_config('test.advanced_workspace',(select workspace_id::text from public.workspace_owners where user_id='95000000-0000-4000-8000-000000000001'),true);
select set_config('test.advanced_other_workspace',(select workspace_id::text from public.workspace_owners where user_id='95000000-0000-4000-8000-000000000002'),true);
set local role service_role;
select set_config('test.advanced_dataset',public.wi_generic_confirm('95000000-0000-4000-8000-000000000001',
  public.wi_generic_preview('95000000-0000-4000-8000-000000000001','Synthetic',
  '[{"name":"Value","type":"integer","missing":0}]','[["10"],["20"]]',0,repeat('a',64)),gen_random_uuid())::text,true);
select set_config('test.advanced_snapshot',public.wi_generic_snapshot_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,gen_random_uuid())::text,true);
set local statement_timeout = 0;
do $$ begin
  begin perform public.wi_generic_snapshot_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,gen_random_uuid());
    raise exception 'missing timeout accepted'; exception when raise_exception then if sqlerrm <> 'STATEMENT_TIMEOUT_REQUIRED' then raise; end if; end;
end $$;
set local statement_timeout = '10s';
do $$
declare snap jsonb := current_setting('test.advanced_snapshot')::jsonb; outcome jsonb; replay jsonb; detail jsonb; compact_outcome jsonb;
  p jsonb := '{"version":2,"steps":[{"id":"s","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"total","op":"sum","where":null,"expression":{"kind":"column","column":0}}]}]}';
  result jsonb; compact_result jsonb;
begin
  if snap->'rows' <> '[["10"],["20"]]'::jsonb or snap->>'rowCount' <> '2' then raise exception 'wrong snapshot'; end if;
  result := jsonb_build_object('version',2,'datasetId',snap->>'datasetId','sourceRows',2,'steps',jsonb_build_array(jsonb_build_object(
    'id','s','kind','aggregate','matchedRows',2,'truncated',false,'diagnostics',jsonb_build_object('total',jsonb_build_object('consideredRows',2,'missingRows',0,'invalidRows',0,'zeroDivisionRows',0)),
    'rows',jsonb_build_array(jsonb_build_object('keys','[]'::jsonb,'values',jsonb_build_object('total','30'),'reason',null)))));
  begin perform public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('3',64),'Unapproved','2026-11-30','demo',p,snap->>'snapshotHash',result,false,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
    raise exception 'unapproved plan accepted'; exception when raise_exception then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
  begin perform public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('5',64),'Expired','2026-11-30','demo',p,snap->>'snapshotHash',result,true,0,gen_random_uuid());
    raise exception 'expired plan accepted'; exception when raise_exception then if sqlerrm <> 'INVALID_APPROVAL' then raise; end if; end;
  begin perform public.wi_generic_snapshot_v2('95000000-0000-4000-8000-000000000002',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,gen_random_uuid());
    raise exception 'other workspace accepted'; exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
  outcome := public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('1',64),'Sum','2026-11-30','demo',p,snap->>'snapshotHash',result,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
  replay := public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('1',64),'Sum','2026-11-30','demo',p,snap->>'snapshotHash',result,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
  if outcome->>'status' <> 'succeeded' or replay->>'workflowId' <> outcome->>'workflowId' then raise exception 'replay failed'; end if;
  detail := public.wi_generic_workflow_detail_v2('95000000-0000-4000-8000-000000000001',(outcome->>'workflowId')::uuid,gen_random_uuid());
  if detail->'result' <> result or detail->'plan' <> p then raise exception 'persisted result incorrect'; end if;
  compact_result := jsonb_build_object('version',2,'datasetId',snap->>'datasetId','sourceRows',2,'encoding','compact-v1',
    'steps',jsonb_build_array(jsonb_build_object('id','s','kind','aggregate','matchedRows',2,'truncated',false,
      'diagnostics',jsonb_build_object('total',jsonb_build_object('consideredRows',2,'missingRows',0,'invalidRows',0,'zeroDivisionRows',0)),
      'columns','[]'::jsonb,'metrics','["total"]'::jsonb,'rows','[["30"]]'::jsonb)));
  compact_outcome := public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('6',64),'Compact','2026-11-30','demo',p,snap->>'snapshotHash',compact_result,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
  replay := public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('6',64),'Compact','2026-11-30','demo',p,snap->>'snapshotHash',compact_result,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
  detail := public.wi_generic_workflow_detail_v2('95000000-0000-4000-8000-000000000001',(compact_outcome->>'workflowId')::uuid,gen_random_uuid());
  if compact_outcome->>'status' <> 'succeeded' or replay->>'workflowId' <> compact_outcome->>'workflowId'
    or detail->'result' <> compact_result then raise exception 'compact result persistence or replay failed'; end if;
  begin perform public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('1',64),'Changed','2026-11-30','demo',p,snap->>'snapshotHash',result,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
    raise exception 'changed replay accepted'; exception when raise_exception then if sqlerrm <> 'IDEMPOTENCY_CONFLICT' then raise; end if; end;
  perform set_config('test.advanced_result',result::text,true);
  perform set_config('test.advanced_plan',p::text,true);
  perform set_config('test.advanced_workflow',outcome->>'workflowId',true);
end $$;
reset role;
create function pg_temp.reject_advanced_audit() returns trigger language plpgsql as $$ begin
  if new.event_type = current_setting('test.advanced_audit_failure',true) then raise exception 'synthetic audit failure'; end if;
  return new;
end $$;
create trigger reject_advanced_audit before insert on app_private.audit_events for each row execute function pg_temp.reject_advanced_audit();
set local role service_role;
do $$ begin
  perform set_config('test.advanced_audit_failure','generic.v2.dataset.snapshot',true);
  begin perform public.wi_generic_snapshot_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,gen_random_uuid());
    raise exception 'snapshot audit failure accepted'; exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
  perform set_config('test.advanced_audit_failure','generic.v2.workflow.completed',true);
  begin perform public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('4',64),'Audit failure','2026-11-30','demo',current_setting('test.advanced_plan')::jsonb,current_setting('test.advanced_snapshot')::jsonb->>'snapshotHash',current_setting('test.advanced_result')::jsonb,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
    raise exception 'audit failure accepted'; exception when raise_exception then if sqlerrm <> 'synthetic audit failure' then raise; end if; end;
end $$;
reset role;
drop trigger reject_advanced_audit on app_private.audit_events;
do $$ begin if exists(select 1 from app_private.workflows where key_hash=repeat('4',64)) then raise exception 'audit failure left workflow'; end if; end $$;
delete from public.workspace_permissions where workspace_id=current_setting('test.advanced_workspace')::uuid and user_id='95000000-0000-4000-8000-000000000001' and permission='intent.execute.read';
set local role service_role;
do $$ begin
  begin perform public.wi_generic_snapshot_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,gen_random_uuid());
    raise exception 'revoked permission accepted'; exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;
insert into public.workspace_permissions(workspace_id,user_id,permission) values (current_setting('test.advanced_workspace')::uuid,'95000000-0000-4000-8000-000000000001','intent.execute.read');
do $$ begin
  if (select count(*) from app_private.workflows where key_hash=repeat('1',64)) <> 1 then raise exception 'duplicate workflow'; end if;
  if (select count(*) from app_private.audit_events where workflow_id=current_setting('test.advanced_workflow')::uuid and event_type in ('generic.v2.workflow.approved','generic.v2.workflow.completed')) <> 2 then raise exception 'missing audit'; end if;
  if has_function_privilege('anon','public.wi_generic_snapshot_v2(uuid,uuid,uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.wi_generic_commit_v2(uuid,uuid,uuid,text,text,date,text,jsonb,text,jsonb,boolean,bigint,uuid)','execute')
    or not has_function_privilege('service_role','public.wi_generic_commit_v2(uuid,uuid,uuid,text,text,date,text,jsonb,text,jsonb,boolean,bigint,uuid)','execute') then raise exception 'wrong ACL'; end if;
end $$;
update public.generic_dataset_rows set cells='["11"]' where dataset_id=current_setting('test.advanced_dataset')::uuid and row_number=1;
set local role service_role;
do $$ begin
  begin perform public.wi_generic_commit_v2('95000000-0000-4000-8000-000000000001',current_setting('test.advanced_workspace')::uuid,current_setting('test.advanced_dataset')::uuid,
    repeat('2',64),'Changed dataset','2026-11-30','demo',current_setting('test.advanced_plan')::jsonb,current_setting('test.advanced_snapshot')::jsonb->>'snapshotHash',current_setting('test.advanced_result')::jsonb,true,(extract(epoch from clock_timestamp())*1000)::bigint+60000,gen_random_uuid());
    raise exception 'changed snapshot accepted'; exception when raise_exception then if sqlerrm <> 'DATASET_CHANGED' then raise; end if; end;
end $$;
reset role;
do $$ begin if exists(select 1 from app_private.workflows where key_hash=repeat('2',64)) then raise exception 'changed dataset left workflow'; end if; end $$;
rollback;
