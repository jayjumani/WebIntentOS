-- Resolve only the authenticated actor's previously approved commerce attempt.
create function public.wi_commerce_reconcile(actor uuid, expected_workspace uuid, key_hash text, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare workspace uuid; n integer; matched app_private.workflows%rowtype;
begin
  if actor is null or expected_workspace is null or key_hash is null or key_hash !~ '^[0-9a-f]{64}$' or correlation is null
  then raise exception 'INVALID_INPUT'; end if;
  select count(*), min(workspace_id::text)::uuid into n, workspace from public.workspace_memberships
    where user_id=actor and status='active';
  if n <> 1 or workspace <> expected_workspace then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_memberships where workspace_id=workspace and user_id=actor
    and status='active' and role in ('admin','analyst') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id=workspace and user_id=actor
    and permission in ('intent.execute.read','orders.read','customers.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id=actor and status='active') <> 1
    or (select count(*) from public.workspace_permissions where workspace_id=workspace and user_id=actor
      and permission in ('intent.execute.read','orders.read','customers.read')) <> 3 then raise exception 'FORBIDDEN'; end if;
  select * into matched from app_private.workflows w where w.workspace_id=workspace and w.actor_id=actor
    and w.key_hash=wi_commerce_reconcile.key_hash and w.action_id='commerce.analytics';
  insert into app_private.audit_events(workspace_id,actor_id,workflow_id,correlation_id,event_type,outcome)
    values(workspace,actor,matched.id,correlation,'commerce.workflow.reconciled','allowed');
  if matched.id is null then return jsonb_build_object('status','unknown'); end if;
  return jsonb_build_object('status',matched.status,'workflowId',matched.id);
end $$;
revoke all on function public.wi_commerce_reconcile(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.wi_commerce_reconcile(uuid,uuid,text,uuid) to service_role;
