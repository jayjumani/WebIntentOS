-- The server computes an approved plan from a bounded snapshot. These service-only
-- functions recheck authorization and snapshot identity before atomic persistence.
create function app_private.generic_v2_execution_access(actor uuid, expected_workspace uuid, target_dataset uuid)
returns public.generic_datasets language plpgsql security definer set search_path = '' as $$
declare workspace uuid; d public.generic_datasets%rowtype;
begin
  if actor is null or expected_workspace is null or target_dataset is null then raise exception 'INVALID_INPUT'; end if;
  workspace := app_private.generic_authorize(actor, false);
  if workspace <> expected_workspace then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor
    and status='active' and role in ('admin','analyst') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id=workspace and user_id=actor
    and permission in ('customers.read','intent.execute.read','orders.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id=actor and status='active') <> 1
    or (select count(*) from public.workspace_permissions where workspace_id=workspace and user_id=actor
      and permission in ('customers.read','intent.execute.read','orders.read')) <> 3 then raise exception 'FORBIDDEN'; end if;
  select * into d from public.generic_datasets where workspace_id=workspace and id=target_dataset for share;
  if not found then raise exception 'NOT_FOUND'; end if;
  return d;
end $$;
revoke all on function app_private.generic_v2_execution_access(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function app_private.generic_v2_snapshot(d public.generic_datasets) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare dataset_rows jsonb; actual_count integer; min_row integer; max_row integer; snapshot jsonb;
begin
  -- Prevent concurrent inserts, updates or deletes between snapshot verification and commit.
  lock table public.generic_dataset_rows in share mode;
  select count(*)::integer, min(row_number), max(row_number), coalesce(jsonb_agg(cells order by row_number),'[]'::jsonb)
    into actual_count,min_row,max_row,dataset_rows from public.generic_dataset_rows
    where workspace_id=d.workspace_id and dataset_id=d.id;
  if actual_count <> d.row_count or min_row <> 1 or max_row <> d.row_count then raise exception 'DATASET_INCONSISTENT'; end if;
  snapshot := jsonb_build_object('datasetId',d.id,'columns',d.columns,'rowCount',d.row_count,
    'duplicateRows',d.duplicate_rows,'rows',dataset_rows);
  if octet_length(snapshot::text) > 8388608 then raise exception 'DATASET_TOO_LARGE'; end if;
  return snapshot;
end $$;
revoke all on function app_private.generic_v2_snapshot(public.generic_datasets) from public,anon,authenticated,service_role;

create function public.wi_generic_snapshot_v2(actor uuid, expected_workspace uuid, target_dataset uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.generic_datasets%rowtype; snapshot jsonb; timeout_ms integer;
begin
  select setting::integer into timeout_ms from pg_catalog.pg_settings where name='statement_timeout';
  if timeout_ms is null or timeout_ms < 1 or timeout_ms > 15000 then raise exception 'STATEMENT_TIMEOUT_REQUIRED'; end if;
  if correlation is null then raise exception 'INVALID_INPUT'; end if;
  d := app_private.generic_v2_execution_access(actor,expected_workspace,target_dataset);
  snapshot := app_private.generic_v2_snapshot(d);
  insert into app_private.audit_events(workspace_id,actor_id,correlation_id,event_type,outcome)
    values(d.workspace_id,actor,correlation,'generic.v2.dataset.snapshot','allowed');
  return snapshot || jsonb_build_object('snapshotHash',encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'));
end $$;
revoke all on function public.wi_generic_snapshot_v2(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_snapshot_v2(uuid,uuid,uuid,uuid) to service_role;

create function public.wi_generic_commit_v2(actor uuid, expected_workspace uuid, target_dataset uuid,
  key_hash text, request_text text, business_date date, clock_mode text, plan jsonb,
  snapshot_hash text, calculated_result jsonb, explicitly_approved boolean, approval_expires bigint, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare d public.generic_datasets%rowtype; snapshot jsonb; w app_private.workflows%rowtype; timeout_ms integer;
begin
  select setting::integer into timeout_ms from pg_catalog.pg_settings where name='statement_timeout';
  if timeout_ms is null or timeout_ms < 1 or timeout_ms > 15000 then raise exception 'STATEMENT_TIMEOUT_REQUIRED'; end if;
  if approval_expires is null or approval_expires <= floor(extract(epoch from clock_timestamp()) * 1000)
    or approval_expires > floor(extract(epoch from clock_timestamp()) * 1000) + 1860000 then raise exception 'INVALID_APPROVAL'; end if;
  if actor is null or expected_workspace is null or target_dataset is null or correlation is null or explicitly_approved is distinct from true
    or key_hash is null or key_hash !~ '^[0-9a-f]{64}$' or snapshot_hash is null or snapshot_hash !~ '^[0-9a-f]{64}$'
    or request_text is null or length(btrim(request_text)) not between 1 and 500
    or business_date is null or clock_mode not in ('demo','real') or clock_mode is null
    or jsonb_typeof(plan) is distinct from 'object' or plan->'version' is distinct from '2'::jsonb
    or jsonb_typeof(plan->'steps') is distinct from 'array' or jsonb_array_length(plan->'steps') not between 1 and 4
    or octet_length(plan::text) > 8192 or jsonb_typeof(calculated_result) is distinct from 'object'
    or octet_length(calculated_result::text) > 262144 or calculated_result->'version' is distinct from '2'::jsonb
    or calculated_result->>'datasetId' is distinct from target_dataset::text
    or jsonb_typeof(calculated_result->'steps') is distinct from 'array'
    or jsonb_array_length(calculated_result->'steps') <> jsonb_array_length(plan->'steps')
  then raise exception 'INVALID_INPUT'; end if;
  d := app_private.generic_v2_execution_access(actor,expected_workspace,target_dataset);
  snapshot := app_private.generic_v2_snapshot(d);
  if encode(sha256(convert_to(snapshot::text,'UTF8')),'hex') <> snapshot_hash then raise exception 'DATASET_CHANGED'; end if;
  if calculated_result->'sourceRows' is distinct from to_jsonb(d.row_count) then raise exception 'INVALID_INPUT'; end if;
  insert into app_private.workflows(workspace_id,actor_id,key_hash,request_text,status,action_id,business_date,clock_mode,
    generic_dataset_id,generic_dataset_name,generic_plan,generic_plan_version)
    values(d.workspace_id,actor,key_hash,btrim(request_text),'running','generic.analytics',business_date,clock_mode,d.id,d.name,plan,2)
    on conflict on constraint workflows_workspace_id_actor_id_key_hash_key do nothing returning * into w;
  if not found then
    select * into w from app_private.workflows f where f.workspace_id=d.workspace_id and f.actor_id=actor
      and f.key_hash=wi_generic_commit_v2.key_hash for update;
    if w.action_id is distinct from 'generic.analytics' or w.generic_plan_version <> 2
      or w.generic_dataset_id is distinct from d.id or w.request_text <> btrim(request_text)
      or w.business_date <> business_date or w.clock_mode <> clock_mode or w.generic_plan is distinct from plan
      or w.generic_results is distinct from calculated_result then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('workflowId',w.id,'status',w.status);
  end if;
  insert into app_private.workflow_steps(workflow_id,status,attempt_count) values(w.id,'running',1);
  insert into app_private.workflow_attempts(workflow_id,status) values(w.id,'running');
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(d.workspace_id,actor,w.id,correlation,'generic.v2.workflow.approved','allowed');
  update app_private.workflows set status='succeeded',verification='verified',generic_results=calculated_result,updated_at=clock_timestamp() where id=w.id;
  update app_private.workflow_steps set status='succeeded',updated_at=clock_timestamp() where workflow_id=w.id;
  update app_private.workflow_attempts set status='succeeded',finished_at=clock_timestamp() where workflow_id=w.id;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(d.workspace_id,actor,w.id,correlation,'generic.v2.workflow.completed','succeeded');
  return jsonb_build_object('workflowId',w.id,'status','succeeded');
end $$;
revoke all on function public.wi_generic_commit_v2(uuid,uuid,uuid,text,text,date,text,jsonb,text,jsonb,boolean,bigint,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_commit_v2(uuid,uuid,uuid,text,text,date,text,jsonb,text,jsonb,boolean,bigint,uuid) to service_role;
