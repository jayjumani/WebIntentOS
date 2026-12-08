-- Generic datasets are separate from the existing single active commerce dataset.
create table public.generic_datasets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  owner_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  columns jsonb not null check (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) between 1 and 100),
  row_count integer not null check (row_count between 1 and 10000),
  duplicate_rows integer not null check (duplicate_rows between 0 and row_count),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, id),
  unique (workspace_id, content_hash),
  foreign key (workspace_id, owner_id) references public.workspace_memberships(workspace_id, user_id)
);
create index generic_datasets_workspace_created on public.generic_datasets(workspace_id, created_at desc, id);
create table public.generic_dataset_rows (
  workspace_id uuid not null,
  dataset_id uuid not null,
  row_number integer not null check (row_number between 1 and 10000),
  cells jsonb not null check (jsonb_typeof(cells) = 'array'),
  primary key (workspace_id, dataset_id, row_number),
  foreign key (workspace_id, dataset_id) references public.generic_datasets(workspace_id, id) on delete cascade
);
create table app_private.generic_previews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  actor_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  columns jsonb not null check (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) between 1 and 100),
  rows jsonb check (rows is null or (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 10000 and pg_column_size(rows) <= 4194304)),
  duplicate_rows integer not null check (duplicate_rows >= 0),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  dataset_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '24 hours'),
  foreign key (workspace_id, actor_id) references public.workspace_memberships(workspace_id, user_id),
  foreign key (workspace_id, dataset_id) references public.generic_datasets(workspace_id, id),
  check ((rows is null) = (dataset_id is not null))
);
create index generic_previews_workspace_actor on app_private.generic_previews(workspace_id, actor_id, expires_at);
alter table public.generic_datasets enable row level security;
alter table public.generic_dataset_rows enable row level security;
revoke all on public.generic_datasets, public.generic_dataset_rows from public, anon, authenticated, service_role;
revoke all on app_private.generic_previews from public, anon, authenticated, service_role;
grant select on public.generic_datasets, public.generic_dataset_rows to authenticated;
create policy generic_datasets_read on public.generic_datasets for select to authenticated using (
  app_private.has_permission(workspace_id, 'orders.read') or app_private.has_permission(workspace_id, 'workspace.manage')
);
create policy generic_dataset_rows_read on public.generic_dataset_rows for select to authenticated using (
  app_private.has_permission(workspace_id, 'orders.read') or app_private.has_permission(workspace_id, 'workspace.manage')
);

create function app_private.generic_authorize(actor uuid, writing boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w uuid; n integer; role_name text;
begin
  select count(*), min(workspace_id::text)::uuid into n, w from public.workspace_memberships where user_id = actor and status = 'active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended('webintentos-import:' || w::text, 0));
  select role into role_name from public.workspace_memberships where workspace_id = w and user_id = actor and status = 'active' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id = w and user_id = actor
    and permission in ('workspace.manage', 'orders.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id = actor and status = 'active') <> 1 then raise exception 'FORBIDDEN'; end if;
  if writing then
    if role_name <> 'admin' or not exists (select 1 from public.workspace_permissions where workspace_id = w and user_id = actor and permission = 'workspace.manage') then raise exception 'FORBIDDEN'; end if;
  elsif not exists (select 1 from public.workspace_permissions where workspace_id = w and user_id = actor and permission in ('workspace.manage', 'orders.read')) then raise exception 'FORBIDDEN';
  end if;
  return w;
end $$;
revoke all on function app_private.generic_authorize(uuid, boolean) from public, anon, authenticated, service_role;

create function public.wi_generic_preview(actor uuid, dataset_name text, dataset_columns jsonb, item_rows jsonb, duplicates integer, content_digest text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare w uuid; preview_id uuid;
begin
  w := app_private.generic_authorize(actor, true);
  delete from app_private.generic_previews where workspace_id = w and expires_at < clock_timestamp();
  if (select count(*) from app_private.generic_previews where workspace_id = w and actor_id = actor and rows is not null) >= 10 then raise exception 'TOO_MANY_PREVIEWS'; end if;
  insert into app_private.generic_previews(workspace_id, actor_id, name, columns, rows, duplicate_rows, content_hash)
    values (w, actor, dataset_name, dataset_columns, item_rows, duplicates, content_digest) returning id into preview_id;
  return preview_id;
end $$;

create function public.wi_generic_confirm(actor uuid, target_import uuid, correlation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare w uuid; p app_private.generic_previews%rowtype; result_id uuid;
begin
  w := app_private.generic_authorize(actor, true);
  select * into p from app_private.generic_previews where id = target_import and workspace_id = w and actor_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p.dataset_id is not null then return p.dataset_id; end if;
  if p.expires_at <= clock_timestamp() then raise exception 'EXPIRED'; end if;
  select id into result_id from public.generic_datasets where workspace_id = w and content_hash = p.content_hash;
  if result_id is not null and (
    (select columns from public.generic_datasets where workspace_id = w and id = result_id) <> p.columns or
    (select coalesce(jsonb_agg(cells order by row_number), '[]'::jsonb) from public.generic_dataset_rows where workspace_id = w and dataset_id = result_id) <> p.rows
  ) then raise exception 'CONTENT_CONFLICT'; end if;
  if result_id is null then
    insert into public.generic_datasets(workspace_id, owner_id, name, columns, row_count, duplicate_rows, content_hash)
      values (w, actor, p.name, p.columns, jsonb_array_length(p.rows), p.duplicate_rows, p.content_hash) returning id into result_id;
    insert into public.generic_dataset_rows(workspace_id, dataset_id, row_number, cells)
      select w, result_id, ordinality::integer, value from jsonb_array_elements(p.rows) with ordinality;
    insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
      values (w, actor, correlation, 'dataset.import', 'completed');
  end if;
  update app_private.generic_previews set rows = null, dataset_id = result_id where id = p.id;
  return result_id;
end $$;

create function public.wi_generic_datasets(actor uuid, target_dataset uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w uuid; result jsonb;
begin
  w := app_private.generic_authorize(actor, false);
  if target_dataset is not null and not exists (select 1 from public.generic_datasets where workspace_id = w and id = target_dataset) then raise exception 'NOT_FOUND'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'createdAt', d.created_at,
    'columns', d.columns, 'rowCount', d.row_count, 'duplicateRows', d.duplicate_rows,
    'rows', coalesce((select jsonb_agg(r.cells order by r.row_number) from
      (select cells, row_number from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id order by row_number limit 20) r), '[]'::jsonb)) order by d.created_at desc, d.id), '[]'::jsonb)
    into result from (select * from public.generic_datasets where workspace_id = w and (target_dataset is null or id = target_dataset) order by created_at desc, id limit 50) d;
  return result;
end $$;
revoke all on function public.wi_generic_preview(uuid,text,jsonb,jsonb,integer,text) from public, anon, authenticated;
revoke all on function public.wi_generic_confirm(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.wi_generic_datasets(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_generic_preview(uuid,text,jsonb,jsonb,integer,text) to service_role;
grant execute on function public.wi_generic_confirm(uuid,uuid,uuid) to service_role;
grant execute on function public.wi_generic_datasets(uuid,uuid) to service_role;
