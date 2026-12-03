\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
do $$ begin
  if auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid then raise exception 'real auth.uid context differs'; end if;
  if not app_private.has_permission('10000000-0000-0000-0000-000000000001','intent.execute.read') then raise exception 'analyst denied'; end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000002','orders.read') then raise exception 'cross workspace allowed'; end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000001','audit.read.workspace') then raise exception 'analyst audit allowed'; end if;
  begin perform count(*) from public.orders; raise exception 'browser data access allowed';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
do $$ begin
  if app_private.has_permission('10000000-0000-0000-0000-000000000001','intent.execute.read') then raise exception 'viewer execution allowed'; end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
do $$ begin
  if app_private.has_permission('10000000-0000-0000-0000-000000000002','orders.read') then raise exception 'revoked membership allowed'; end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
do $$ begin
  if not app_private.has_permission('10000000-0000-0000-0000-000000000001','audit.read.workspace') then raise exception 'admin audit denied'; end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000001','orders.read') then raise exception 'admin data allowed without grant'; end if;
end $$;
rollback;
