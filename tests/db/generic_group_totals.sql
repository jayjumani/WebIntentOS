\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('92000000-0000-4000-8000-000000000001'), ('92000000-0000-4000-8000-000000000002');
set local role service_role;
select set_config('test.group_dataset', public.wi_generic_confirm('92000000-0000-4000-8000-000000000001', public.wi_generic_preview('92000000-0000-4000-8000-000000000001', 'Synthetic', '[{"name":"Customer","type":"text","missing":0},{"name":"Region","type":"text","missing":0},{"name":"Sales","type":"integer","missing":0},{"name":"Quantity","type":"integer","missing":0}]', '[["A","West","1000","2"],["B","East","2000","4"],["C","West","3000","6"],["D","North","4000","8"]]', 0, repeat('d',64)), gen_random_uuid())::text, true);
do $$ declare result jsonb; profile jsonb; begin
  profile := public.wi_generic_profile('92000000-0000-4000-8000-000000000001', current_setting('test.group_dataset')::uuid, gen_random_uuid());
  if (profile->>'rowCount')::int <> 4 or (profile->'columns'->2->>'sum')::numeric <> 10000 or (profile->'columns'->2->>'average')::numeric <> 2500 or (profile->'columns'->2->>'min')::numeric <> 1000 or (profile->'columns'->2->>'max')::numeric <> 4000 or (profile->'columns'->3->>'sum')::numeric <> 20 then raise exception 'incorrect four-row summary'; end if;
  result := public.wi_generic_group_totals('92000000-0000-4000-8000-000000000001', current_setting('test.group_dataset')::uuid, 1, 2, gen_random_uuid());
  if jsonb_array_length(result->'groups') <> 3 or not exists (select 1 from jsonb_array_elements(result->'groups') x where x->>'value'='West' and (x->>'total')::numeric=4000) or not exists (select 1 from jsonb_array_elements(result->'groups') x where x->>'value'='East' and (x->>'total')::numeric=2000) or not exists (select 1 from jsonb_array_elements(result->'groups') x where x->>'value'='North' and (x->>'total')::numeric=4000) then raise exception 'incorrect grouped totals'; end if;
  result := public.wi_generic_numeric_points('92000000-0000-4000-8000-000000000001', current_setting('test.group_dataset')::uuid, 2, 3, gen_random_uuid());
  if jsonb_array_length(result->'points') <> 4 or result->'points'->0->>'x' <> '1000' or result->'points'->0->>'y' <> '2' then raise exception 'incorrect numeric relationship'; end if;
  begin perform public.wi_generic_numeric_points('92000000-0000-4000-8000-000000000002', current_setting('test.group_dataset')::uuid, 2, 3, gen_random_uuid()); raise exception 'cross-workspace relationship allowed';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  begin perform public.wi_generic_group_totals('92000000-0000-4000-8000-000000000002', current_setting('test.group_dataset')::uuid, 1, 2, gen_random_uuid()); raise exception 'cross-workspace grouping allowed';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  begin perform public.wi_generic_group_totals('92000000-0000-4000-8000-000000000001', current_setting('test.group_dataset')::uuid, 2, 1, gen_random_uuid()); raise exception 'invalid column types allowed';
  exception when raise_exception then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
end $$;
reset role;
do $$ begin if has_function_privilege('authenticated', 'public.wi_generic_numeric_points(uuid,uuid,integer,integer,uuid)', 'execute') or has_function_privilege('anon', 'public.wi_generic_numeric_points(uuid,uuid,integer,integer,uuid)', 'execute') or not has_function_privilege('service_role', 'public.wi_generic_numeric_points(uuid,uuid,integer,integer,uuid)', 'execute') then raise exception 'incorrect relationship RPC privileges'; end if; end $$;
do $$ begin if has_function_privilege('authenticated', 'public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid)', 'execute') or has_function_privilege('anon', 'public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid)', 'execute') or not has_function_privilege('service_role', 'public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid)', 'execute') then raise exception 'incorrect group RPC privileges'; end if; end $$;
rollback;
