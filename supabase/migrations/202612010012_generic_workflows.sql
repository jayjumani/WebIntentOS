-- Generic analyses bind the existing workflow to an immutable, workspace-scoped dataset.
alter table app_private.workflows add column generic_dataset_id uuid;
alter table app_private.workflows add column generic_dataset_name text;
alter table app_private.workflows add column generic_plan jsonb;
alter table app_private.workflows add column generic_results jsonb;
alter table app_private.workflows add constraint workflows_generic_dataset_fk
  foreign key (workspace_id, generic_dataset_id) references public.generic_datasets(workspace_id, id);

-- Server-only: validated actions, audit and results commit in one transaction.
create function public.wi_generic_run(actor uuid, expected_workspace uuid, target_dataset uuid, key_hash text,
  request_text text, business_date date, clock_mode text, actions jsonb, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; w app_private.workflows%rowtype; d public.generic_datasets%rowtype;
  profile jsonb; item jsonb; col jsonb; op text; metric text; idx integer; value jsonb;
  output jsonb := '[]'::jsonb; seen jsonb := '[]'::jsonb;
begin
  if actor is null or expected_workspace is null or target_dataset is null or correlation is null
    or key_hash is null or key_hash !~ '^[0-9a-f]{64}$' or request_text is null
    or length(trim(request_text)) not between 1 and 500 or business_date is null
    or clock_mode is null or clock_mode not in ('demo','real')
    or jsonb_typeof(actions) is distinct from 'array' or jsonb_array_length(actions) not between 1 and 4
  then raise exception 'INVALID_INPUT'; end if;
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
  -- Validate JSON structure before reserving the idempotency key; revalidate types below using the stored profile.
  for item in select x.entry from jsonb_array_elements(actions) as x(entry) loop
    if jsonb_typeof(item) is distinct from 'object' or seen @> jsonb_build_array(item) then raise exception 'INVALID_INPUT'; end if;
    seen := seen || jsonb_build_array(item);
    op := item->>'operation';
    if op = 'metric' then
      if (select count(*) from jsonb_object_keys(item)) <> 3 or not (item ?& array['operation','metric','columnIndex'])
        or item->>'metric' not in ('row_count','non_null_count','sum','average','min','max','distinct_count')
        or (item->>'metric' = 'row_count' and jsonb_typeof(item->'columnIndex') is distinct from 'null')
        or (item->>'metric' <> 'row_count' and (jsonb_typeof(item->'columnIndex') is distinct from 'number' or item->>'columnIndex' !~ '^(0|[1-9][0-9]?)$'))
      then raise exception 'INVALID_INPUT'; end if;
    elsif op = 'group_sum' then
      if (select count(*) from jsonb_object_keys(item)) <> 3 or not (item ?& array['operation','groupIndex','valueIndex'])
        or jsonb_typeof(item->'groupIndex') is distinct from 'number' or item->>'groupIndex' !~ '^(0|[1-9][0-9]?)$'
        or jsonb_typeof(item->'valueIndex') is distinct from 'number' or item->>'valueIndex' !~ '^(0|[1-9][0-9]?)$'
      then raise exception 'INVALID_INPUT'; end if;
    else raise exception 'INVALID_INPUT'; end if;
  end loop;
  insert into app_private.workflows(workspace_id,actor_id,key_hash,request_text,status,action_id,business_date,clock_mode,
    generic_dataset_id,generic_dataset_name,generic_plan)
    values(workspace,actor,key_hash,trim(request_text),'running','generic.analytics',business_date,clock_mode,d.id,d.name,actions)
    on conflict on constraint workflows_workspace_id_actor_id_key_hash_key do nothing returning * into w;
  if not found then
    select * into w from app_private.workflows f where f.workspace_id=workspace and f.actor_id=actor and f.key_hash=wi_generic_run.key_hash for update;
    if w.action_id is distinct from 'generic.analytics' or w.generic_dataset_id is distinct from d.id
      or w.request_text <> trim(request_text) or w.business_date <> business_date or w.clock_mode <> clock_mode
      or w.generic_plan is distinct from actions then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('workflowId',w.id,'status',w.status);
  end if;
  insert into app_private.workflow_steps(workflow_id,status,attempt_count) values(w.id,'running',1);
  insert into app_private.workflow_attempts(workflow_id,status) values(w.id,'running');
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'generic.workflow.approved','allowed');
  begin
    profile := public.wi_generic_profile(actor,d.id,correlation);
    for item in select x.entry from jsonb_array_elements(actions) as x(entry) loop
      op := item->>'operation';
      if op = 'metric' then
        metric := item->>'metric';
        if metric = 'row_count' then
          value := jsonb_build_object('operation',op,'metric',metric,'columnIndex',null,'columnName',null,'value',profile->'rowCount','missing',0);
        else
          idx := (item->>'columnIndex')::integer;
          col := profile->'columns'->idx;
          if col is null then raise exception 'INVALID_INPUT'; end if;
          if metric = 'non_null_count' then
            value := to_jsonb((profile->>'rowCount')::integer - (col->>'missing')::integer);
          elsif metric = 'distinct_count' then
            if coalesce(col->>'type','') not in ('text','boolean') or not (col ? 'uniqueValues') then raise exception 'INVALID_INPUT'; end if;
            value := col->'uniqueValues';
          else
            if coalesce(col->>'type','') not in ('integer','decimal') or coalesce((col->>'unavailable')::boolean,false) or not (col ? metric) then raise exception 'INVALID_INPUT'; end if;
            value := col->metric;
          end if;
          value := jsonb_build_object('operation',op,'metric',metric,'columnIndex',idx,'columnName',col->>'name','value',value,'missing',col->'missing');
        end if;
      else
        value := public.wi_generic_group_totals(actor,d.id,(item->>'groupIndex')::integer,(item->>'valueIndex')::integer,correlation)
          || jsonb_build_object('operation','group_sum');
      end if;
      output := output || jsonb_build_array(value);
    end loop;
  exception when others then
    update app_private.workflows set status='failed',safe_error_code='ANALYTICS_FAILED',updated_at=clock_timestamp() where id=w.id;
    update app_private.workflow_steps set status='failed',updated_at=clock_timestamp() where workflow_id=w.id;
    update app_private.workflow_attempts set status='failed',finished_at=clock_timestamp(),safe_error_code='ANALYTICS_FAILED' where workflow_id=w.id;
    insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
      values(workspace,actor,w.id,correlation,'generic.workflow.completed','failed');
    return jsonb_build_object('workflowId',w.id,'status','failed');
  end;
  update app_private.workflows set status='succeeded',verification='verified',generic_results=output,updated_at=clock_timestamp() where id=w.id;
  update app_private.workflow_steps set status='succeeded',updated_at=clock_timestamp() where workflow_id=w.id;
  update app_private.workflow_attempts set status='succeeded',finished_at=clock_timestamp() where workflow_id=w.id;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'generic.workflow.completed','succeeded');
  return jsonb_build_object('workflowId',w.id,'status','succeeded');
end $$;
revoke all on function public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid) to service_role;

create function public.wi_generic_workflow_detail(actor uuid, workflow uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; n integer; w app_private.workflows%rowtype; owner_view boolean;
begin
  select count(*),min(workspace_id::text)::uuid into n,workspace from public.workspace_memberships where user_id=actor and status='active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor::text,'role','authenticated')::text,true);
  select * into w from app_private.workflows where id=workflow and workspace_id=workspace and action_id='generic.analytics';
  if not found then return null; end if;
  owner_view := w.actor_id=actor;
  if not owner_view and not (app_private.has_permission(workspace,'history.read.workspace') and exists
    (select 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor and status='active' and role='admin')) then raise exception 'NOT_FOUND'; end if;
  if owner_view and (not app_private.has_permission(workspace,'orders.read') or not app_private.has_permission(workspace,'customers.read')) then raise exception 'FORBIDDEN'; end if;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'execution.detail','allowed');
  return jsonb_build_object('kind','generic','workflowId',w.id,'status',w.status,'createdAt',w.created_at,'updatedAt',w.updated_at,
    'requestText',case when owner_view then w.request_text else null end,
    'datasetId',case when owner_view then w.generic_dataset_id else null end,'datasetName',case when owner_view then w.generic_dataset_name else null end,
    'plan',case when owner_view then w.generic_plan else null end,'results',case when owner_view then w.generic_results else null end,'errorCode',w.safe_error_code);
end $$;
revoke all on function public.wi_generic_workflow_detail(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.wi_generic_workflow_detail(uuid,uuid,uuid) to service_role;

create or replace function public.wi_commerce_history(actor uuid, scope text, page_limit integer,
  before_time timestamptz, before_id uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; n integer; result jsonb;
begin
  select count(*), min(workspace_id::text)::uuid into n,workspace from public.workspace_memberships where user_id=actor and status='active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',actor::text,'role','authenticated')::text, true);
  if page_limit is null or page_limit not between 1 and 101 or scope is null or scope not in ('mine','shared','workspace')
    or correlation is null or ((before_time is null) <> (before_id is null)) then raise exception 'INVALID_INPUT'; end if;
  if scope='shared' and not app_private.has_permission(workspace,'history.read.shared') then raise exception 'FORBIDDEN'; end if;
  if scope='workspace' and (not app_private.has_permission(workspace,'history.read.workspace') or not exists
    (select 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor and status='active' and role='admin')) then raise exception 'FORBIDDEN'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('workflowId',id,'status',status,'createdAt',created_at,'updatedAt',updated_at,
    'requestText',case when actor_id=actor then request_text else null end,
    'actionLabel',case when action_id='commerce.analytics' then 'Commerce analytics' when action_id='generic.analytics' then 'Dataset analytics' when action_id is null then null else 'Orders with pending payments' end)
    order by created_at desc,id desc),'[]'::jsonb) into result
    from (select * from app_private.workflows where workspace_id=workspace
      and (scope <> 'mine' or actor_id=actor) and (scope <> 'shared' or shared_with_workspace)
      and (before_time is null or (created_at,id)<(before_time,before_id)) order by created_at desc,id desc limit page_limit) entries;
  insert into app_private.audit_events(workspace_id,actor_id,correlation_id,event_type,outcome)
    values(workspace,actor,correlation,'execution.history','allowed');
  return jsonb_build_object('items',result);
end $$;
