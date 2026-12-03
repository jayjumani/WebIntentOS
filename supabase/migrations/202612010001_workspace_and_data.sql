-- First-slice foundation. Only trusted administrative sessions may populate these tables.
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;

create table public.workspaces (
  id uuid primary key,
  name text not null check (length(trim(name)) between 1 and 200),
  created_at timestamptz not null default now()
);

create table public.workspace_memberships (
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('admin', 'analyst', 'viewer')),
  status text not null check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Explicit grants are server-managed, never read from user-editable auth metadata.
create table public.workspace_permissions (
  workspace_id uuid not null,
  user_id uuid not null,
  permission text not null check (permission in (
    'intent.execute.read', 'orders.read', 'payments.read', 'history.read.shared',
    'history.read.workspace', 'audit.read.workspace', 'workspace.manage', 'members.manage'
  )),
  primary key (workspace_id, user_id, permission),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id)
);

create table public.orders (
  workspace_id uuid not null references public.workspaces(id),
  order_id text not null check (length(order_id) > 0),
  order_date date not null,
  status text not null check (length(status) > 0),
  total_amount numeric not null check (total_amount >= 0 and total_amount not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)),
  currency text not null check (length(currency) > 0),
  primary key (workspace_id, order_id)
);

create table public.payments (
  workspace_id uuid not null references public.workspaces(id),
  payment_id text not null check (length(payment_id) > 0),
  order_id text not null,
  status text not null check (length(status) > 0),
  amount numeric not null check (amount >= 0 and amount not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)),
  primary key (workspace_id, payment_id),
  foreign key (workspace_id, order_id) references public.orders(workspace_id, order_id)
);

create index orders_workspace_date_id_idx on public.orders (workspace_id, order_date desc, order_id desc);
create index payments_workspace_order_status_idx on public.payments (workspace_id, order_id, status);

-- The function grants nothing itself: it checks the current verified JWT subject against
-- trusted membership and explicit permission records. Its owner must remain trusted.
create function app_private.has_permission(target_workspace uuid, required_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_memberships m
    join public.workspace_permissions p
      on p.workspace_id = m.workspace_id and p.user_id = m.user_id
    where m.workspace_id = target_workspace and m.user_id = auth.uid()
      and m.status = 'active' and p.permission = required_permission
      and (required_permission <> 'intent.execute.read' or m.role <> 'viewer')
      and (required_permission not in ('history.read.workspace', 'audit.read.workspace', 'workspace.manage', 'members.manage') or m.role = 'admin')
  )
$$;
revoke all on function app_private.has_permission(uuid, text) from public, anon, authenticated;
grant execute on function app_private.has_permission(uuid, text) to authenticated;

alter table public.workspaces enable row level security;
alter table public.workspace_memberships enable row level security;
alter table public.workspace_permissions enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;

revoke all on public.workspaces, public.workspace_memberships, public.workspace_permissions, public.orders, public.payments from public, anon, authenticated;
grant select on public.workspaces, public.workspace_memberships, public.workspace_permissions to authenticated;

-- A future controlled backend handler can execute as this non-login, RLS-bound role.
-- An authenticated browser cannot assume it or read business tables directly.
create role webintent_backend_reader nologin inherit nobypassrls;
grant authenticated to webintent_backend_reader;
grant select on public.orders, public.payments to webintent_backend_reader;

create policy workspace_read on public.workspaces for select to authenticated using (
  exists (select 1 from public.workspace_memberships m where m.workspace_id = id and m.user_id = auth.uid() and m.status = 'active')
);
create policy membership_read_own on public.workspace_memberships for select to authenticated using (user_id = auth.uid() and status = 'active');
create policy permission_read_own on public.workspace_permissions for select to authenticated using (
  user_id = auth.uid() and exists (
    select 1 from public.workspace_memberships m
    where m.workspace_id = workspace_permissions.workspace_id and m.user_id = auth.uid() and m.status = 'active'
  )
);
create policy orders_read on public.orders for select to authenticated using (app_private.has_permission(workspace_id, 'orders.read'));
create policy payments_read on public.payments for select to authenticated using (app_private.has_permission(workspace_id, 'payments.read'));
