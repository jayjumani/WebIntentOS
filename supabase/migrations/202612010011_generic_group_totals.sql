-- Fixed grouped numeric totals for user-selected columns in an authorized dataset.
create function public.wi_generic_group_totals(actor uuid, target_dataset uuid, group_index integer, value_index integer, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w uuid; d public.generic_datasets%rowtype; group_column jsonb; value_column jsonb; invalid_values integer; result jsonb; group_count integer; excluded integer;
begin
  w := app_private.generic_authorize(actor, false);
  select * into d from public.generic_datasets where workspace_id = w and id = target_dataset;
  if not found then raise exception 'NOT_FOUND'; end if;
  if group_index is null or value_index is null or group_index < 0 or value_index < 0
    or group_index >= jsonb_array_length(d.columns) or value_index >= jsonb_array_length(d.columns) then raise exception 'INVALID_INPUT'; end if;
  group_column := d.columns->group_index;
  value_column := d.columns->value_index;
  if coalesce(group_column->>'type', '') not in ('text', 'boolean') or coalesce(value_column->>'type', '') not in ('integer', 'decimal') then raise exception 'INVALID_INPUT'; end if;
  select count(*) filter (where cells->>value_index is not null and (length(cells->>value_index) > 128 or cells->>value_index !~ '^[+-]?[0-9]+([.][0-9]+)?$')),
    count(*) filter (where cells->>group_index is null or cells->>value_index is null)
    into invalid_values, excluded from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id;
  if invalid_values > 0 then raise exception 'INVALID_NUMERIC_DATA'; end if;
  select count(distinct cells->>group_index) into group_count from public.generic_dataset_rows
    where workspace_id = w and dataset_id = d.id and cells->>group_index is not null and cells->>value_index is not null;
  select coalesce(jsonb_agg(jsonb_build_object('value', value, 'total', total::text, 'count', n) order by total desc, value), '[]'::jsonb)
    into result from (select cells->>group_index as value, sum((cells->>value_index)::numeric) as total, count(*) as n
      from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id
      and cells->>group_index is not null and cells->>value_index is not null
      group by cells->>group_index order by total desc, value limit 100) x;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'dataset.analytics.group', 'allowed');
  return jsonb_build_object('datasetId', d.id, 'groupIndex', group_index, 'valueIndex', value_index,
    'groupName', group_column->>'name', 'valueName', value_column->>'name', 'excludedRows', excluded,
    'truncated', group_count > 100, 'groups', result);
end $$;
revoke all on function public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid) from public, anon, authenticated;
grant execute on function public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid) to service_role;

-- Return a bounded, deterministic prefix of numeric pairs for visualization.
create function public.wi_generic_numeric_points(actor uuid, target_dataset uuid, x_index integer, y_index integer, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w uuid; d public.generic_datasets%rowtype; x_column jsonb; y_column jsonb; invalid_values integer; excluded integer; valid_count integer; points jsonb;
begin
  w := app_private.generic_authorize(actor, false);
  select * into d from public.generic_datasets where workspace_id = w and id = target_dataset;
  if not found then raise exception 'NOT_FOUND'; end if;
  if x_index is null or y_index is null or x_index < 0 or y_index < 0 or x_index = y_index
    or x_index >= jsonb_array_length(d.columns) or y_index >= jsonb_array_length(d.columns) then raise exception 'INVALID_INPUT'; end if;
  x_column := d.columns->x_index;
  y_column := d.columns->y_index;
  if coalesce(x_column->>'type', '') not in ('integer', 'decimal') or coalesce(y_column->>'type', '') not in ('integer', 'decimal') then raise exception 'INVALID_INPUT'; end if;
  select count(*) filter (where (cells->>x_index is not null and (length(cells->>x_index) > 128 or cells->>x_index !~ '^[+-]?[0-9]+([.][0-9]+)?$')) or (cells->>y_index is not null and (length(cells->>y_index) > 128 or cells->>y_index !~ '^[+-]?[0-9]+([.][0-9]+)?$'))),
    count(*) filter (where cells->>x_index is null or cells->>y_index is null),
    count(*) filter (where cells->>x_index is not null and cells->>y_index is not null)
    into invalid_values, excluded, valid_count from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id;
  if invalid_values > 0 then raise exception 'INVALID_NUMERIC_DATA'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('x', x, 'y', y) order by row_number), '[]'::jsonb)
    into points from (select row_number, cells->>x_index as x, cells->>y_index as y from public.generic_dataset_rows
      where workspace_id = w and dataset_id = d.id and cells->>x_index is not null and cells->>y_index is not null order by row_number limit 200) sample;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'dataset.analytics.relationship', 'allowed');
  return jsonb_build_object('datasetId', d.id, 'xIndex', x_index, 'yIndex', y_index, 'xName', x_column->>'name', 'yName', y_column->>'name',
    'excludedRows', excluded, 'validCount', valid_count, 'truncated', valid_count > 200, 'points', points);
end $$;
revoke all on function public.wi_generic_numeric_points(uuid,uuid,integer,integer,uuid) from public, anon, authenticated;
grant execute on function public.wi_generic_numeric_points(uuid,uuid,integer,integer,uuid) to service_role;
