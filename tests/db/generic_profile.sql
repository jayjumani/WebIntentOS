\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('91000000-0000-4000-8000-000000000001'), ('91000000-0000-4000-8000-000000000002');
set local role service_role;
select set_config('test.profile_dataset', public.wi_generic_confirm('91000000-0000-4000-8000-000000000001', public.wi_generic_preview('91000000-0000-4000-8000-000000000001', 'Synthetic', '[{"name":"sales","type":"decimal","missing":0},{"name":"region","type":"text","missing":0},{"name":"day","type":"date","missing":0}]', '[["0.10","West","2026-11-01"],["0.20","East","2026-11-02"],["0.30","West","2026-12-01"]]', 0, repeat('c',64)), gen_random_uuid())::text, true);
do $$ declare result jsonb; begin
  result := public.wi_generic_profile('91000000-0000-4000-8000-000000000001', current_setting('test.profile_dataset')::uuid, gen_random_uuid());
  if (result->'columns'->0->>'sum')::numeric <> 0.6 or (result->'columns'->0->>'median')::numeric <> 0.2 or (result->'columns'->0->>'average')::numeric <> 0.2 or (result->'columns'->1->'categories'->0->>'count')::int <> 2 or (result->'columns'->2->'months'->0->>'count')::int <> 2 then raise exception 'incorrect generic calculations'; end if;
  begin perform public.wi_generic_profile('91000000-0000-4000-8000-000000000002', current_setting('test.profile_dataset')::uuid, gen_random_uuid()); raise exception 'cross-workspace profile allowed';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
end $$;
reset role;
do $$ begin if has_function_privilege('authenticated', 'public.wi_generic_profile(uuid,uuid,uuid)', 'execute') or not has_function_privilege('service_role', 'public.wi_generic_profile(uuid,uuid,uuid)', 'execute') then raise exception 'incorrect profile RPC privileges'; end if; end $$;
rollback;
