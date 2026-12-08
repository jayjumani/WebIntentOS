-- Commerce runs share existing workflow history and demo retention storage.
alter table app_private.workflows add column commerce_plan jsonb;
alter table app_private.workflows add column commerce_results jsonb;

-- Called only by the application server after it validates and authenticates approval.
create function public.wi_commerce_run(actor uuid, expected_workspace uuid, key_hash text, request_text text,
  business_date date, clock_mode text, actions jsonb, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; n integer; w app_private.workflows%rowtype; a jsonb; output jsonb := '[]'::jsonb;
  names text[] := array[]::text[]; op text; start_date date; end_date date; bucket text; value jsonb;
begin
  if actor is null or expected_workspace is null or correlation is null or key_hash is null or key_hash !~ '^[0-9a-f]{64}$'
    or request_text is null or length(trim(request_text)) not between 1 and 500
    or business_date is null or clock_mode is null or clock_mode not in ('demo','real')
    or jsonb_typeof(actions) is distinct from 'array' or jsonb_array_length(actions) not between 1 and 4
  then raise exception 'INVALID_INPUT'; end if;
  select count(*), min(workspace_id::text)::uuid into n, workspace from public.workspace_memberships
    where user_id = actor and status = 'active';
  if n <> 1 or workspace <> expected_workspace then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_memberships where workspace_id = workspace and user_id = actor
    and status = 'active' and role in ('admin', 'analyst') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id = workspace and user_id = actor
    and permission in ('intent.execute.read', 'orders.read', 'customers.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id = actor and status = 'active') <> 1
    or (select count(*) from public.workspace_permissions where workspace_id = workspace and user_id = actor
      and permission in ('intent.execute.read', 'orders.read', 'customers.read')) <> 3 then raise exception 'FORBIDDEN'; end if;
  -- Reject unexpected JSON fields and operation duplication before creating a workflow.
  for a in select * from jsonb_array_elements(actions) loop
    if jsonb_typeof(a) <> 'object' or exists (select 1 from jsonb_object_keys(a) k where k not in ('operation','startDate','endDate','grouping'))
      or jsonb_typeof(a->'operation') is distinct from 'string'
      or (a ? 'startDate' and jsonb_typeof(a->'startDate') is distinct from 'string')
      or (a ? 'endDate' and jsonb_typeof(a->'endDate') is distinct from 'string')
      or (a ? 'grouping' and jsonb_typeof(a->'grouping') is distinct from 'string')
    then raise exception 'INVALID_INPUT'; end if;
    op := a->>'operation';
    if op not in ('revenue_summary','revenue_by_region','top_products','revenue_trends') or op = any(names)
      or (op = 'revenue_trends' and coalesce(a->>'grouping','') not in ('day','week','month'))
      or (op <> 'revenue_trends' and a ? 'grouping')
      or (a ? 'startDate' and a->>'startDate' !~ '^\d{4}-\d{2}-\d{2}$')
      or (a ? 'endDate' and a->>'endDate' !~ '^\d{4}-\d{2}-\d{2}$') then raise exception 'INVALID_INPUT'; end if;
    begin
      start_date := (a->>'startDate')::date; end_date := (a->>'endDate')::date;
      if start_date is not null and end_date is not null and start_date > end_date then raise exception 'INVALID_INPUT'; end if;
    exception when datetime_field_overflow or invalid_datetime_format then raise exception 'INVALID_INPUT'; end;
    names := array_append(names, op);
  end loop;
  insert into app_private.workflows(workspace_id,actor_id,key_hash,request_text,status,action_id,business_date,clock_mode,commerce_plan)
    values (workspace,actor,key_hash,trim(request_text),'running','commerce.analytics',business_date,clock_mode,actions)
    on conflict on constraint workflows_workspace_id_actor_id_key_hash_key do nothing returning * into w;
  if not found then
    select * into w from app_private.workflows f where f.workspace_id=workspace and f.actor_id=actor and f.key_hash=wi_commerce_run.key_hash for update;
    if w.action_id is distinct from 'commerce.analytics' or w.request_text <> trim(request_text)
      or w.business_date <> business_date or w.clock_mode <> clock_mode or w.commerce_plan is distinct from actions
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('workflowId',w.id,'status',w.status);
  end if;
  insert into app_private.workflow_steps(workflow_id,status,attempt_count) values(w.id,'running',1);
  insert into app_private.workflow_attempts(workflow_id,status) values(w.id,'running');
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'commerce.workflow.approved','allowed');
  -- All operations succeed together, or their results and inner audit writes roll back.
  begin
    for a in select * from jsonb_array_elements(actions) loop
      value := public.wi_commerce_analytics(actor,a->>'operation',(a->>'startDate')::date,(a->>'endDate')::date,a->>'grouping',correlation);
      output := output || jsonb_build_array(value);
    end loop;
  exception when others then
    update app_private.workflows set status='failed',safe_error_code='ANALYTICS_FAILED',updated_at=clock_timestamp() where id=w.id;
    update app_private.workflow_steps set status='failed',updated_at=clock_timestamp() where workflow_id=w.id;
    update app_private.workflow_attempts set status='failed',finished_at=clock_timestamp(),safe_error_code='ANALYTICS_FAILED' where workflow_id=w.id;
    insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
      values(workspace,actor,w.id,correlation,'commerce.workflow.completed','failed');
    return jsonb_build_object('workflowId',w.id,'status','failed');
  end;
  update app_private.workflows set status='succeeded',verification='verified',commerce_results=output,updated_at=clock_timestamp() where id=w.id;
  update app_private.workflow_steps set status='succeeded',updated_at=clock_timestamp() where workflow_id=w.id;
  update app_private.workflow_attempts set status='succeeded',finished_at=clock_timestamp() where workflow_id=w.id;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'commerce.workflow.completed','succeeded');
  return jsonb_build_object('workflowId',w.id,'status','succeeded');
end $$;

-- Reuse the original history API, correcting the commerce action label.
create function public.wi_commerce_history(actor uuid, scope text, page_limit integer,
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
    'actionLabel',case when action_id='commerce.analytics' then 'Commerce analytics' when action_id is null then null else 'Orders with pending payments' end)
    order by created_at desc,id desc),'[]'::jsonb) into result
    from (select * from app_private.workflows where workspace_id=workspace
      and (scope <> 'mine' or actor_id=actor) and (scope <> 'shared' or shared_with_workspace)
      and (before_time is null or (created_at,id)<(before_time,before_id)) order by created_at desc,id desc limit page_limit) entries;
  insert into app_private.audit_events(workspace_id,actor_id,correlation_id,event_type,outcome)
    values(workspace,actor,correlation,'execution.history','allowed');
  return jsonb_build_object('items',result);
end $$;

-- Return null for non-commerce IDs, allowing the unchanged legacy detail RPC to handle them.
create function public.wi_commerce_detail(actor uuid, workflow uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare workspace uuid; n integer; w app_private.workflows%rowtype; owner_view boolean;
begin
  select count(*),min(workspace_id::text)::uuid into n,workspace from public.workspace_memberships where user_id=actor and status='active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',actor::text,'role','authenticated')::text, true);
  select * into w from app_private.workflows where id=workflow and workspace_id=workspace and action_id='commerce.analytics';
  if not found then return null; end if;
  owner_view := w.actor_id=actor;
  if not owner_view and not (app_private.has_permission(workspace,'history.read.workspace') and exists
    (select 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor and status='active' and role='admin')) then raise exception 'NOT_FOUND'; end if;
  if owner_view and (not app_private.has_permission(workspace,'orders.read') or not app_private.has_permission(workspace,'customers.read')) then raise exception 'FORBIDDEN'; end if;
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,w.id,correlation,'execution.detail','allowed');
  return jsonb_build_object('kind','commerce','workflowId',w.id,'status',w.status,'createdAt',w.created_at,'updatedAt',w.updated_at,
    'requestText',case when owner_view then w.request_text else null end,'businessDate',w.business_date,'clockMode',w.clock_mode,
    'plan',case when owner_view then w.commerce_plan else null end,'results',case when owner_view then w.commerce_results else null end,
    'errorCode',w.safe_error_code);
end $$;
revoke all on function public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.wi_commerce_history(uuid,text,integer,timestamptz,uuid,uuid) from public,anon,authenticated;
revoke all on function public.wi_commerce_detail(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid) to service_role;
grant execute on function public.wi_commerce_history(uuid,text,integer,timestamptz,uuid,uuid) to service_role;
grant execute on function public.wi_commerce_detail(uuid,uuid,uuid) to service_role;
