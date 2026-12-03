-- Apply as a single transaction. Creating the Auth trigger requires table-owner privileges.
create table public.workspace_owners (
  workspace_id uuid primary key references public.workspaces(id),
  user_id uuid not null unique references auth.users(id),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id)
);
alter table public.workspace_owners enable row level security;
revoke all on public.workspace_owners from public, anon, authenticated;
grant select on public.workspace_owners to authenticated;
create policy workspace_owners_read on public.workspace_owners for select to authenticated
  using (exists (
    select 1 from public.workspace_memberships m
    where m.workspace_id = workspace_owners.workspace_id and m.user_id = auth.uid() and m.status = 'active'
  ));

create table public.datasets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  owner_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 120),
  status text not null default 'active' check (status in ('active', 'archived')),
  schema_metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(schema_metadata) = 'object' and pg_column_size(schema_metadata) <= 16384),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, owner_id) references public.workspace_memberships(workspace_id, user_id)
);
create unique index datasets_one_active_per_workspace on public.datasets(workspace_id) where status = 'active';
alter table public.datasets enable row level security;
revoke all on public.datasets from public, anon, authenticated;
grant select on public.datasets to authenticated;
create policy datasets_read on public.datasets for select to authenticated
  using (app_private.has_permission(workspace_id, 'orders.read')
    or app_private.has_permission(workspace_id, 'workspace.manage'));

create table public.dataset_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  dataset_id uuid,
  actor_id uuid not null,
  status text not null check (status in ('pending', 'validating', 'completed', 'failed')),
  rows_accepted integer not null default 0 check (rows_accepted >= 0),
  rows_rejected integer not null default 0 check (rows_rejected >= 0),
  safe_error_code text check (safe_error_code is null or safe_error_code ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status in ('completed', 'failed')) = (finished_at is not null)),
  check (status <> 'completed' or dataset_id is not null),
  foreign key (workspace_id, actor_id) references public.workspace_memberships(workspace_id, user_id),
  foreign key (workspace_id, dataset_id) references public.datasets(workspace_id, id)
);
create index dataset_imports_workspace_created_idx on public.dataset_imports(workspace_id, created_at desc, id desc);
alter table public.dataset_imports enable row level security;
revoke all on public.dataset_imports from public, anon, authenticated;
grant select on public.dataset_imports to authenticated;
create policy dataset_imports_read on public.dataset_imports for select to authenticated
  using (app_private.has_permission(workspace_id, 'workspace.manage'));

-- Auth inserts and all workspace writes commit or roll back together.
create function app_private.provision_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare new_workspace uuid := gen_random_uuid();
begin
  insert into public.workspaces(id, name) values (new_workspace, 'My workspace');
  insert into public.workspace_memberships(workspace_id, user_id, role, status)
    values (new_workspace, new.id, 'admin', 'active');
  insert into public.workspace_owners(workspace_id, user_id) values (new_workspace, new.id);
  insert into public.workspace_permissions(workspace_id, user_id, permission)
    select new_workspace, new.id, permission from unnest(array[
      'intent.execute.read', 'orders.read', 'payments.read', 'customers.read',
      'history.read.shared', 'history.read.workspace', 'audit.read.workspace',
      'workspace.manage', 'members.manage'
    ]) as permission;
  return new;
end $$;
revoke all on function app_private.provision_new_user() from public, anon, authenticated, service_role;
create trigger webintent_provision_user after insert on auth.users
  for each row execute function app_private.provision_new_user();

-- Registration fails closed when the migration or its enabled trigger is missing.
create function public.wi_registration_ready() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'auth.users'::regclass and t.tgname = 'webintent_provision_user'
      and not t.tgisinternal and t.tgenabled in ('O', 'A')
      and p.oid = pg_catalog.to_regprocedure('app_private.provision_new_user()') and p.prosecdef
  )
$$;
revoke all on function public.wi_registration_ready() from public, anon, authenticated;
grant execute on function public.wi_registration_ready() to service_role;
