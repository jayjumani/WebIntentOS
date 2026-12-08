-- Server-only, fixed analytics over one authorized active flat-commerce dataset.
create function public.wi_commerce_analytics(
  actor uuid, operation text, start_date date, end_date date, bucket text, correlation uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w uuid; n integer; d public.datasets%rowtype; result jsonb;
begin
  if actor is null or correlation is null or operation is null
    or operation not in ('revenue_summary', 'revenue_by_region', 'top_products', 'revenue_trends')
    or (start_date is not null and end_date is not null and start_date > end_date)
    or (operation = 'revenue_trends' and (bucket is null or bucket not in ('day', 'week', 'month')))
    or (operation <> 'revenue_trends' and bucket is not null)
  then raise exception 'INVALID_INPUT'; end if;

  select count(*), min(workspace_id::text)::uuid into n, w
    from public.workspace_memberships where user_id = actor and status = 'active';
  if n <> 1 then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_memberships where workspace_id = w and user_id = actor
    and status = 'active' and role in ('admin', 'analyst') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.workspace_permissions where workspace_id = w and user_id = actor
    and permission in ('intent.execute.read', 'orders.read', 'customers.read') order by permission for share;
  if (select count(*) from public.workspace_memberships where user_id = actor and status = 'active') <> 1
    or (select count(*) from public.workspace_permissions where workspace_id = w and user_id = actor
      and permission in ('intent.execute.read', 'orders.read', 'customers.read')) <> 3
  then raise exception 'FORBIDDEN'; end if;

  select * into d from public.datasets where workspace_id = w and status = 'active'
    and schema_metadata->>'format' = 'flat-commerce-v1';
  if not found then raise exception 'NOT_FOUND'; end if;
  if coalesce(d.schema_metadata->>'currency', '') !~ '^[A-Z]{3}$' then raise exception 'INVALID_DATASET'; end if;

  if operation = 'revenue_summary' then
    select jsonb_build_object('totalRevenue', coalesce(sum(quantity * unit_price), 0)::text,
      'orderCount', count(distinct order_id), 'unitsSold', coalesce(sum(quantity), 0)::text,
      'averageOrderValue', case when count(distinct order_id) = 0 then null
        else round(sum(quantity * unit_price) / count(distinct order_id), 6)::text end)
    into result from public.commerce_items
    where workspace_id = w and dataset_id = d.id
      and (start_date is null or order_date >= start_date) and (end_date is null or order_date <= end_date);
  elsif operation = 'revenue_by_region' then
    with filtered as (
      select * from public.commerce_items where workspace_id = w and dataset_id = d.id
        and (start_date is null or order_date >= start_date) and (end_date is null or order_date <= end_date)
    ), groups as (
      select nullif(btrim(region), '') as region, sum(quantity * unit_price) as revenue,
        count(distinct order_id) as orders from filtered group by nullif(btrim(region), '')
    ), ranked as (
      select *, sum(revenue) over () as total, count(*) over () as total_groups from groups
      order by revenue desc, region collate "C" asc nulls last limit 100
    )
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('region', region,
      'revenue', revenue::text, 'orderCount', orders, 'revenuePercentage',
      case when total = 0 then '0' else round(revenue * 100 / total, 4)::text end)
      order by revenue desc, region collate "C" asc nulls last), '[]'::jsonb),
      'truncated', coalesce(bool_or(total_groups > 100), false)) into result from ranked;
  elsif operation = 'top_products' then
    with groups as (
      select product_name, sum(quantity) as units, sum(quantity * unit_price) as revenue
      from public.commerce_items where workspace_id = w and dataset_id = d.id
        and (start_date is null or order_date >= start_date) and (end_date is null or order_date <= end_date)
      group by product_name
    ), ranked as (
      select *, row_number() over (order by revenue desc, product_name collate "C" asc) as rank
      from groups order by revenue desc, product_name collate "C" asc limit 5
    )
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('productName', product_name,
      'unitsSold', units::text, 'revenue', revenue::text, 'rank', rank) order by rank), '[]'::jsonb))
    into result from ranked;
  else
    with groups as (
      select date_trunc(bucket, order_date::timestamp)::date as period,
        sum(quantity * unit_price) as revenue, count(distinct order_id) as orders
      from public.commerce_items where workspace_id = w and dataset_id = d.id
        and (start_date is null or order_date >= start_date) and (end_date is null or order_date <= end_date)
      group by 1
    ), bounded as (select *, count(*) over () as total_groups from groups order by period limit 366)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('period', period,
      'revenue', revenue::text, 'orderCount', orders) order by period), '[]'::jsonb),
      'truncated', coalesce(bool_or(total_groups > 366), false)) into result from bounded;
  end if;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'commerce.analytics', 'allowed');
  return jsonb_build_object('operation', operation, 'currency', d.schema_metadata->>'currency',
    'startDate', start_date, 'endDate', end_date, 'grouping', bucket, 'result', result);
end $$;
revoke all on function public.wi_commerce_analytics(uuid,text,date,date,text,uuid) from public, anon, authenticated;
grant execute on function public.wi_commerce_analytics(uuid,text,date,date,text,uuid) to service_role;
