-- Contract-v2 foundation: only an unfiltered scalar row count is executable.
-- Existing version-1 plans and the existing detail function are unchanged.
alter table app_private.workflows add column generic_plan_version smallint not null default 1
  check (generic_plan_version in (1, 2));

-- The application server verifies the actor-bound approval signature before calling this
-- service-only RPC. The service credential is privileged and is itself a trust boundary.
create function public.wi_generic_run_v2(actor uuid, expected_workspace uuid, target_dataset uuid,
  key_hash text, request_text text, business_date date, clock_mode text, plan jsonb,
  explicitly_approved boolean, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  workspace uuid; w app_private.workflows%rowtype; d public.generic_datasets%rowtype;
  step jsonb; item jsonb; metric_id text; metric_ids text[] := array[]::text[];
  value_map jsonb := '{}'::jsonb; diagnostics jsonb := '{}'::jsonb;
  output jsonb; actual_rows integer; timeout_ms integer;
begin
  -- This setting must already be active before this statement begins. A SET inside
  -- this function cannot establish a timeout for the statement already running.
  select setting::integer into timeout_ms from pg_catalog.pg_settings where name = 'statement_timeout';
  if timeout_ms is null or timeout_ms < 1 or timeout_ms > 15000 then
    raise exception 'STATEMENT_TIMEOUT_REQUIRED';
  end if;
  if actor is null or expected_workspace is null or target_dataset is null or correlation is null
    or explicitly_approved is distinct from true or key_hash is null or key_hash !~ '^[0-9a-f]{64}$'
    or request_text is null or length(btrim(request_text)) not between 1 and 500
    or business_date is null or clock_mode is null or clock_mode not in ('demo','real')
  then raise exception 'INVALID_INPUT'; end if;
  if jsonb_typeof(plan) is distinct from 'object' or pg_column_size(plan) > 8192 then raise exception 'INVALID_INPUT'; end if;
  if (select count(*) from jsonb_object_keys(plan)) <> 2 or not (plan ?& array['version','steps'])
    or plan->'version' is distinct from '2'::jsonb or jsonb_typeof(plan->'steps') is distinct from 'array'
  then raise exception 'INVALID_INPUT'; end if;
  if jsonb_array_length(plan->'steps') <> 1 then raise exception 'UNSUPPORTED_PLAN'; end if;
  step := plan->'steps'->0;
  if jsonb_typeof(step) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  if (select count(*) from jsonb_object_keys(step)) <> 5
    or not (step ?& array['id','kind','where','groupBy','metrics'])
    or jsonb_typeof(step->'id') is distinct from 'string' or step->>'id' !~ '^[a-z][a-z0-9_]{0,31}$'
    or step->>'kind' is distinct from 'aggregate' or jsonb_typeof(step->'where') is distinct from 'null'
    or jsonb_typeof(step->'groupBy') is distinct from 'array' or jsonb_typeof(step->'metrics') is distinct from 'array'
  then raise exception 'UNSUPPORTED_PLAN'; end if;
  if jsonb_array_length(step->'groupBy') <> 0 or jsonb_array_length(step->'metrics') not between 1 and 4
  then raise exception 'UNSUPPORTED_PLAN'; end if;
  for item in select value from jsonb_array_elements(step->'metrics') loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
    if (select count(*) from jsonb_object_keys(item)) <> 3 or not (item ?& array['id','op','where'])
      or jsonb_typeof(item->'id') is distinct from 'string' or item->>'id' !~ '^[a-z][a-z0-9_]{0,31}$'
      or item->>'op' is distinct from 'count_rows' or jsonb_typeof(item->'where') is distinct from 'null'
    then raise exception 'UNSUPPORTED_PLAN'; end if;
    metric_id := item->>'id';
    if metric_id = any(metric_ids) then raise exception 'INVALID_INPUT'; end if;
    metric_ids := array_append(metric_ids, metric_id);
  end loop;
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
  insert into app_private.workflows(workspace_id,actor_id,key_hash,request_text,status,action_id,business_date,clock_mode,
    generic_dataset_id,generic_dataset_name,generic_plan,generic_plan_version)
    values(workspace,actor,key_hash,btrim(request_text),'running','generic.analytics',business_date,clock_mode,d.id,d.name,plan,2)
    on conflict on constraint workflows_workspace_id_actor_id_key_hash_key do nothing returning * into w;
  if not found then
    select * into w from app_private.workflows f where f.workspace_id=workspace and f.actor_id=actor
      and f.key_hash=wi_generic_run_v2.key_hash for update;
    if w.action_id is distinct from 'generic.analytics' or w.generic_plan_version <> 2
      or w.generic_dataset_id is distinct from d.id or w.request_text <> btrim(request_text)
      or w.business_date <> business_date or w.clock_mode <> clock_mode or w.generic_plan is distinct from plan
    then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('workflowId',w.id,'status',w.status);
  end if;
  insert into app_private.workflow_steps(workflow_id,status,attempt_count) values(w.id,'running',1);
  insert into app_private.workflow_attempts(workflow_id,status) values(w.id,'running');
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'generic.v2.workflow.approved','allowed');
  begin
    select count(*)::integer into actual_rows from public.generic_dataset_rows
      where workspace_id=workspace and dataset_id=d.id;
    if actual_rows <> d.row_count then raise exception 'DATASET_INCONSISTENT'; end if;
    foreach metric_id in array metric_ids loop
      value_map := value_map || jsonb_build_object(metric_id,actual_rows::text);
      diagnostics := diagnostics || jsonb_build_object(metric_id,jsonb_build_object(
        'consideredRows',actual_rows,'missingRows',0,'invalidRows',0,'zeroDivisionRows',0));
    end loop;
    output := jsonb_build_object('version',2,'datasetId',d.id,'sourceRows',actual_rows,'steps',jsonb_build_array(
      jsonb_build_object('id',step->>'id','kind','aggregate','matchedRows',actual_rows,'truncated',false,
        'diagnostics',diagnostics,'rows',jsonb_build_array(jsonb_build_object('keys','[]'::jsonb,'values',value_map,'reason',null)))));
  exception when others then
    update app_private.workflows set status='failed',safe_error_code='ANALYTICS_FAILED',updated_at=clock_timestamp() where id=w.id;
    update app_private.workflow_steps set status='failed',updated_at=clock_timestamp() where workflow_id=w.id;
    update app_private.workflow_attempts set status='failed',finished_at=clock_timestamp(),safe_error_code='ANALYTICS_FAILED' where workflow_id=w.id;
    insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
      values(workspace,actor,w.id,correlation,'generic.v2.workflow.completed','failed');
    return jsonb_build_object('workflowId',w.id,'status','failed');
  end;
  update app_private.workflows set status='succeeded',verification='verified',generic_results=output,updated_at=clock_timestamp() where id=w.id;
  update app_private.workflow_steps set status='succeeded',updated_at=clock_timestamp() where workflow_id=w.id;
  update app_private.workflow_attempts set status='succeeded',finished_at=clock_timestamp() where workflow_id=w.id;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'generic.v2.workflow.completed','succeeded');
  return jsonb_build_object('workflowId',w.id,'status','succeeded');
end $$;
revoke all on function public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid) to service_role;

create function public.wi_generic_workflow_detail_v2(actor uuid, workflow uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; n integer; w app_private.workflows%rowtype; owner_view boolean;
begin
  if actor is null or workflow is null or correlation is null then raise exception 'INVALID_INPUT'; end if;
  select count(*),min(workspace_id::text)::uuid into n,workspace from public.workspace_memberships where user_id=actor and status='active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor::text,'role','authenticated')::text,true);
  select * into w from app_private.workflows where id=workflow and workspace_id=workspace
    and action_id='generic.analytics' and generic_plan_version=2;
  if not found then return null; end if;
  owner_view := w.actor_id=actor;
  if not owner_view and not (app_private.has_permission(workspace,'history.read.workspace') and exists
    (select 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor and status='active' and role='admin')) then raise exception 'NOT_FOUND'; end if;
  if owner_view and (not app_private.has_permission(workspace,'orders.read') or not app_private.has_permission(workspace,'customers.read')) then raise exception 'FORBIDDEN'; end if;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'execution.detail','allowed');
  return jsonb_build_object('kind','generic_v2','planVersion',2,'workflowId',w.id,'status',w.status,
    'createdAt',w.created_at,'updatedAt',w.updated_at,'requestText',case when owner_view then w.request_text else null end,
    'datasetId',case when owner_view then w.generic_dataset_id else null end,
    'datasetName',case when owner_view then w.generic_dataset_name else null end,
    'plan',case when owner_view then w.generic_plan else null end,
    'result',case when owner_view then w.generic_results else null end,'errorCode',w.safe_error_code);
end $$;
revoke all on function public.wi_generic_workflow_detail_v2(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_workflow_detail_v2(uuid,uuid,uuid) to service_role;
