\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('93000000-0000-4000-8000-000000000001'),('93000000-0000-4000-8000-000000000002');
select set_config('test.workspace', (select workspace_id::text from public.workspace_owners where user_id='93000000-0000-4000-8000-000000000001'),true);
set local role service_role;
select set_config('test.dataset', public.wi_generic_confirm('93000000-0000-4000-8000-000000000001', public.wi_generic_preview('93000000-0000-4000-8000-000000000001','Sales','[{"name":"Region","type":"text","missing":0},{"name":"Sales","type":"integer","missing":0}]','[["West","1000"],["East","2000"],["West","3000"],["North","4000"]]',0,repeat('a',64)),gen_random_uuid())::text,true);
do $$ declare result jsonb; detail jsonb; id uuid; begin
  result := public.wi_generic_run('93000000-0000-4000-8000-000000000001',current_setting('test.workspace')::uuid,current_setting('test.dataset')::uuid,repeat('c',64),'Total sales','2026-11-30','demo','[{"operation":"metric","metric":"sum","columnIndex":1},{"operation":"group_sum","groupIndex":0,"valueIndex":1}]',gen_random_uuid());
  if result->>'status' <> 'succeeded' then raise exception 'generic execution did not succeed'; end if;
  id := (result->>'workflowId')::uuid;
  detail := public.wi_generic_workflow_detail('93000000-0000-4000-8000-000000000001',id,gen_random_uuid());
  if detail->>'datasetId' <> current_setting('test.dataset') or detail->>'datasetName' <> 'Sales' or detail->'results'->0->>'value' <> '10000' or jsonb_array_length(detail->'results'->1->'groups') <> 3 then raise exception 'generic persisted results incorrect'; end if;
  result := public.wi_generic_run('93000000-0000-4000-8000-000000000001',current_setting('test.workspace')::uuid,current_setting('test.dataset')::uuid,repeat('c',64),'Total sales','2026-11-30','demo','[{"operation":"metric","metric":"sum","columnIndex":1},{"operation":"group_sum","groupIndex":0,"valueIndex":1}]',gen_random_uuid());
  if result->>'workflowId' <> id::text then raise exception 'duplicate execution created another workflow'; end if;
  if public.wi_generic_workflow_detail('93000000-0000-4000-8000-000000000002',id,gen_random_uuid()) is not null then raise exception 'cross-workspace detail visible'; end if;
  begin perform public.wi_generic_run('93000000-0000-4000-8000-000000000002',current_setting('test.workspace')::uuid,current_setting('test.dataset')::uuid,repeat('d',64),'Other workspace','2026-11-30','demo','[{"operation":"metric","metric":"row_count","columnIndex":null}]',gen_random_uuid()); raise exception 'cross-workspace execution permitted';
  exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
  result := public.wi_generic_run('93000000-0000-4000-8000-000000000001',current_setting('test.workspace')::uuid,current_setting('test.dataset')::uuid,repeat('e',64),'Invalid column','2026-11-30','demo','[{"operation":"metric","metric":"sum","columnIndex":0}]',gen_random_uuid());
  if result->>'status' <> 'failed' then raise exception 'invalid plan did not fail'; end if;
  detail := public.wi_generic_workflow_detail('93000000-0000-4000-8000-000000000001',(result->>'workflowId')::uuid,gen_random_uuid());
  if detail->'results' <> 'null'::jsonb then raise exception 'failed workflow persisted partial results'; end if;
end $$;
reset role;
do $$ begin
  if has_function_privilege('anon', 'public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid)', 'execute')
    or not has_function_privilege('service_role', 'public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid)', 'execute')
  then raise exception 'incorrect generic execution RPC privileges'; end if;
end $$;
rollback;
