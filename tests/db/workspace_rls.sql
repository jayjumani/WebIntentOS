\set ON_ERROR_STOP on
insert into auth.users(id) values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003'),
  ('00000000-0000-0000-0000-000000000004');
insert into public.workspaces(id, name) values
  ('10000000-0000-0000-0000-000000000001', 'Synthetic A'),
  ('10000000-0000-0000-0000-000000000002', 'Synthetic B');
insert into public.workspace_memberships(workspace_id, user_id, role, status) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'analyst', 'active'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'viewer', 'active'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 'analyst', 'revoked'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'admin', 'active');
insert into public.workspace_permissions(workspace_id, user_id, permission) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'orders.read'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'payments.read'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'intent.execute.read'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'intent.execute.read'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 'orders.read'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'audit.read.workspace'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'audit.read.workspace');
insert into public.orders(workspace_id, order_id, order_date, status, total_amount, currency) values
  ('10000000-0000-0000-0000-000000000001', 'A', '2026-11-30', 'processing', 12.34, 'INR'),
  ('10000000-0000-0000-0000-000000000002', 'B', '2026-11-30', 'processing', 98.76, 'INR');
insert into public.payments values
  ('10000000-0000-0000-0000-000000000001', 'P1', 'A', 'pending', 12.34),
  ('10000000-0000-0000-0000-000000000002', 'P2', 'B', 'pending', 98.76);

set role authenticated;
do $$ begin
  begin
    perform count(*) from public.orders;
    raise exception 'direct browser business-data read unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role webintent_backend_reader;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
do $$ begin
  if (select count(*) from public.orders) <> 1 or (select min(order_id) from public.orders) <> 'A' then
    raise exception 'analyst workspace isolation failed';
  end if;
  if (select count(*) from public.payments) <> 1 then raise exception 'payment isolation failed'; end if;
  if not app_private.has_permission('10000000-0000-0000-0000-000000000001', 'intent.execute.read') then
    raise exception 'analyst execution grant denied';
  end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000001', 'audit.read.workspace') then
    raise exception 'non-admin gained administrative audit access';
  end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000002', 'orders.read') then
    raise exception 'cross-workspace permission allowed';
  end if;
  begin
    insert into public.orders(workspace_id, order_id, order_date, status, total_amount, currency) values ('10000000-0000-0000-0000-000000000001', 'X', '2026-11-30', 'processing', 1, 'INR');
    raise exception 'direct write unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$ begin
  if (select count(*) from public.orders) <> 0 then raise exception 'viewer data leaked without grant'; end if;
  if app_private.has_permission('10000000-0000-0000-0000-000000000001', 'intent.execute.read') then
    raise exception 'viewer was allowed to execute';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
do $$ begin
  if (select count(*) from public.orders) <> 0 then raise exception 'revoked membership retained access'; end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
do $$ begin
  if not app_private.has_permission('10000000-0000-0000-0000-000000000001', 'audit.read.workspace') then
    raise exception 'admin audit grant was denied';
  end if;
  if (select count(*) from public.orders) <> 0 then raise exception 'admin gained implicit data access'; end if;
end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform count(*) from public.orders;
    raise exception 'anonymous access unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
