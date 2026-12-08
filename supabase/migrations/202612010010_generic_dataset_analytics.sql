-- Fixed, workspace-authorized aggregates over persisted generic rows; no dynamic SQL.
create function public.wi_generic_profile(actor uuid, target_dataset uuid, correlation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w uuid; d public.generic_datasets%rowtype; c jsonb; idx integer := 0; profiles jsonb := '[]'::jsonb; entry jsonb; bad_count integer; nums integer; total numeric; average numeric; minimum numeric; maximum numeric; median numeric; groups jsonb; distinct_count bigint; first_date text; last_date text;
begin
  w := app_private.generic_authorize(actor, false);
  select * into d from public.generic_datasets where workspace_id = w and id = target_dataset;
  if not found then raise exception 'NOT_FOUND'; end if;
  for c in select value from jsonb_array_elements(d.columns) loop
    entry := jsonb_build_object('name', c->>'name', 'type', c->>'type', 'missing', c->'missing');
    if c->>'type' in ('integer', 'decimal') then
      select count(*) filter (where cells->>idx is not null and (length(cells->>idx) > 128 or cells->>idx !~ '^[+-]?[0-9]+([.][0-9]+)?$')),
        count(*) filter (where cells->>idx is not null)
        into bad_count, nums from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id;
      if bad_count = 0 and nums > 0 then
        select sum(v), avg(v), min(v), max(v)
          into total, average, minimum, maximum
          from (select (cells->>idx)::numeric as v from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id and cells->>idx is not null) x;
        select avg(v) into median from (select (cells->>idx)::numeric as v from public.generic_dataset_rows
          where workspace_id = w and dataset_id = d.id and cells->>idx is not null
          order by (cells->>idx)::numeric offset ((nums - 1) / 2) limit (2 - nums % 2)) x;
        entry := entry || jsonb_build_object('count', nums, 'sum', total::text, 'average', average::text, 'min', minimum::text, 'max', maximum::text, 'median', median::text);
      else entry := entry || jsonb_build_object('count', nums, 'unavailable', true); end if;
    elsif c->>'type' in ('text', 'boolean') then
      select count(distinct cells->>idx) into distinct_count from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id;
      select coalesce(jsonb_agg(jsonb_build_object('value', value, 'count', n) order by n desc, value), '[]'::jsonb)
        into groups from (select cells->>idx as value, count(*) as n from public.generic_dataset_rows
          where workspace_id = w and dataset_id = d.id and cells->>idx is not null
          group by cells->>idx order by n desc, value limit 10) x;
      entry := entry || jsonb_build_object('categories', groups, 'uniqueValues', distinct_count);
    elsif c->>'type' = 'date' then
      select min(cells->>idx), max(cells->>idx) into first_date, last_date from public.generic_dataset_rows where workspace_id = w and dataset_id = d.id;
      select coalesce(jsonb_agg(jsonb_build_object('period', period, 'count', n) order by period), '[]'::jsonb)
        into groups from (select left(cells->>idx, 7) as period, count(*) as n from public.generic_dataset_rows
          where workspace_id = w and dataset_id = d.id and cells->>idx is not null
          group by left(cells->>idx, 7) order by period limit 120) x;
      entry := entry || jsonb_build_object('months', groups, 'firstDate', first_date, 'lastDate', last_date);
    end if;
    profiles := profiles || jsonb_build_array(entry);
    idx := idx + 1;
  end loop;
  insert into app_private.audit_events(workspace_id, actor_id, correlation_id, event_type, outcome)
    values (w, actor, correlation, 'dataset.analytics', 'allowed');
  return jsonb_build_object('id', d.id, 'name', d.name, 'rowCount', d.row_count, 'duplicateRows', d.duplicate_rows, 'columns', profiles);
end $$;
revoke all on function public.wi_generic_profile(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.wi_generic_profile(uuid,uuid,uuid) to service_role;
