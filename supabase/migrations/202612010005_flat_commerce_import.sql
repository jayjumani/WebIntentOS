-- Flat-commerce initial import. Apply in one transaction; no existing importer is changed.
create table app_private.commerce_previews (
  import_id uuid primary key references public.dataset_imports(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid not null references auth.users(id),
  name text not null check (length(name) between 1 and 120),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object'),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 10000 and pg_column_size(rows) <= 4194304),
  expires_at timestamptz not null default (clock_timestamp() + interval '24 hours')
);
revoke all on app_private.commerce_previews from public, anon, authenticated, service_role;

create table public.commerce_items (
  workspace_id uuid not null,
  dataset_id uuid not null,
  row_number integer not null check (row_number between 1 and 10000),
  order_id text not null check (octet_length(order_id) between 1 and 512),
  order_date date not null,
  customer_id text check (customer_id is null or octet_length(customer_id) between 1 and 512),
  customer_name text not null check (octet_length(customer_name) between 1 and 512),
  product_id text check (product_id is null or octet_length(product_id) between 1 and 512),
  product_name text not null check (octet_length(product_name) between 1 and 512),
  region text not null check (octet_length(region) between 1 and 512),
  quantity numeric(18,3) not null check (quantity > 0 and quantity <> 'NaN'::numeric),
  unit_price numeric(24,6) not null check (unit_price >= 0 and unit_price <> 'NaN'::numeric),
  primary key (workspace_id, dataset_id, row_number),
  foreign key (workspace_id, dataset_id) references public.datasets(workspace_id, id)
);
alter table public.commerce_items enable row level security;
revoke all on public.commerce_items from public, anon, authenticated;
grant select on public.commerce_items to webintent_backend_reader;
create policy commerce_items_read on public.commerce_items for select to authenticated using (
  app_private.has_permission(workspace_id, 'orders.read') and
  app_private.has_permission(workspace_id, 'customers.read')
);

-- Both import paths use the same lock; an administrative import cannot race
-- an already confirmed flat dataset into the same initially empty workspace.
create function app_private.guard_flat_dataset() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('webintentos-import:' || new.workspace_id::text, 0));
  if exists (select 1 from public.datasets where workspace_id = new.workspace_id and status = 'active'
      and schema_metadata->>'format' = 'flat-commerce-v1') then raise exception 'WORKSPACE_NOT_EMPTY'; end if;
  return new;
end $$;
revoke all on function app_private.guard_flat_dataset() from public, anon, authenticated, service_role;
create trigger guard_flat_customers before insert on public.customers for each row execute function app_private.guard_flat_dataset();
create trigger guard_flat_orders before insert on public.orders for each row execute function app_private.guard_flat_dataset();
create trigger guard_flat_payments before insert on public.payments for each row execute function app_private.guard_flat_dataset();

-- A service-role caller must supply an actor from a verified server session.
-- The function owner is trusted; callers cannot execute these as browser roles.
create function app_private.commerce_authorize(actor uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w uuid; n integer;
begin
  select count(*), min(workspace_id::text)::uuid into n, w from public.workspace_memberships
    where user_id = actor and status = 'active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended('webintentos-import:' || w::text, 0));
  perform 1 from public.workspace_memberships where workspace_id = w and user_id = actor
    and status = 'active' and role = 'admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id = w and user_id = actor
    and permission in ('workspace.manage', 'orders.read', 'customers.read') order by permission for share;
  if (select count(*) from public.workspace_permissions where workspace_id = w and user_id = actor
      and permission in ('workspace.manage', 'orders.read', 'customers.read')) <> 3 then
    raise exception 'FORBIDDEN';
  end if;
  if (select count(*) from public.workspace_memberships where user_id = actor and status = 'active') <> 1 then
    raise exception 'FORBIDDEN';
  end if;
  return w;
end $$;
revoke all on function app_private.commerce_authorize(uuid) from public, anon, authenticated, service_role;

create function public.wi_commerce_preview(actor uuid, dataset_name text, currency_code text, column_mapping jsonb, item_rows jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare w uuid; import_id uuid;
begin
  w := app_private.commerce_authorize(actor);
  if exists (select 1 from public.datasets where workspace_id = w and status = 'active')
    or exists (select 1 from public.orders where workspace_id = w)
    or exists (select 1 from public.payments where workspace_id = w)
    or exists (select 1 from public.customers where workspace_id = w) then raise exception 'WORKSPACE_NOT_EMPTY'; end if;
  -- shortcut: expired previews are cleaned on the next upload; add scheduled cleanup before production.
  update public.dataset_imports set status = 'failed', safe_error_code = 'EXPIRED', finished_at = clock_timestamp()
    where id in (select p.import_id from app_private.commerce_previews p where p.workspace_id = w and p.expires_at <= clock_timestamp());
  delete from app_private.commerce_previews where workspace_id = w and expires_at <= clock_timestamp();
  update public.dataset_imports set status = 'failed', safe_error_code = 'SUPERSEDED', finished_at = clock_timestamp()
    where id in (select p.import_id from app_private.commerce_previews p where p.workspace_id = w and p.actor_id = actor);
  delete from app_private.commerce_previews where workspace_id = w and actor_id = actor;
  insert into public.dataset_imports(workspace_id, actor_id, status) values (w, actor, 'pending') returning id into import_id;
  insert into app_private.commerce_previews(import_id, workspace_id, actor_id, name, currency, mapping, rows)
    values (import_id, w, actor, dataset_name, currency_code, column_mapping, item_rows);
  return import_id;
end $$;

create function public.wi_commerce_confirm(actor uuid, target_import uuid, correlation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare w uuid; i public.dataset_imports%rowtype; p app_private.commerce_previews%rowtype; dataset uuid;
begin
  w := app_private.commerce_authorize(actor);
  select * into i from public.dataset_imports where id = target_import and workspace_id = w and actor_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if i.status = 'completed' then return i.dataset_id; end if;
  select * into p from app_private.commerce_previews where import_id = i.id and workspace_id = w and actor_id = actor for update;
  if not found or p.expires_at <= clock_timestamp() then raise exception 'EXPIRED'; end if;
  if i.status <> 'pending' then raise exception 'INVALID_STATE'; end if;
  if exists (select 1 from public.datasets where workspace_id = w and status = 'active')
    or exists (select 1 from public.orders where workspace_id = w)
    or exists (select 1 from public.payments where workspace_id = w)
    or exists (select 1 from public.customers where workspace_id = w) then raise exception 'WORKSPACE_NOT_EMPTY'; end if;
  insert into public.datasets(workspace_id, owner_id, name, schema_metadata)
    values (w, actor, p.name, jsonb_build_object('format', 'flat-commerce-v1', 'currency', p.currency, 'mapping', p.mapping)) returning id into dataset;
  insert into public.commerce_items(workspace_id, dataset_id, row_number, order_id, order_date, customer_id, customer_name,
                                    product_id, product_name, region, quantity, unit_price)
    select w, dataset, ordinality::integer, r->>'order_id', (r->>'order_date')::date, nullif(r->>'customer_id',''), r->>'customer_name',
      nullif(r->>'product_id',''), r->>'product_name', r->>'region', (r->>'quantity')::numeric, (r->>'unit_price')::numeric
    from jsonb_array_elements(p.rows) with ordinality as item(r, ordinality);
  update public.dataset_imports set dataset_id = dataset, status = 'completed', rows_accepted = jsonb_array_length(p.rows),
    finished_at = clock_timestamp() where id = i.id;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'dataset.import', 'completed');
  delete from app_private.commerce_previews where import_id = i.id;
  return dataset;
end $$;
revoke all on function public.wi_commerce_preview(uuid,text,text,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.wi_commerce_confirm(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_commerce_preview(uuid,text,text,jsonb,jsonb) to service_role;
grant execute on function public.wi_commerce_confirm(uuid,uuid,uuid) to service_role;

create function public.wi_commerce_dataset(actor uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w uuid; n integer; d public.datasets%rowtype; result jsonb;
begin
  select count(*), min(workspace_id::text)::uuid into n, w from public.workspace_memberships
    where user_id = actor and status = 'active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_memberships where workspace_id = w and user_id = actor and status = 'active' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id = w and user_id = actor
    and permission in ('orders.read', 'customers.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id = actor and status = 'active') <> 1
    or (select count(*) from public.workspace_permissions where workspace_id = w and user_id = actor
    and permission in ('orders.read', 'customers.read')) <> 2 then raise exception 'FORBIDDEN'; end if;
  select * into d from public.datasets where workspace_id = w and status = 'active'
    and schema_metadata->>'format' = 'flat-commerce-v1';
  if not found then return null; end if;
  select jsonb_build_object('id', d.id, 'name', d.name, 'createdAt', d.created_at,
    'metadata', d.schema_metadata, 'status', 'completed',
    'rowCount', (select count(*) from public.commerce_items where workspace_id = w and dataset_id = d.id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('order_id', x.order_id, 'order_date', x.order_date,
      'customer_id', x.customer_id, 'customer_name', x.customer_name, 'product_id', x.product_id,
      'product_name', x.product_name, 'region', x.region, 'quantity', x.quantity::text,
      'unit_price', x.unit_price::text) order by x.row_number)
      from (select * from public.commerce_items where workspace_id = w and dataset_id = d.id order by row_number limit 20) x), '[]'::jsonb)) into result;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'dataset.read', 'allowed');
  return result;
end $$;
revoke all on function public.wi_commerce_dataset(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_commerce_dataset(uuid,uuid) to service_role;
