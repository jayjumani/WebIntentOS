\set ON_ERROR_STOP on
do $$
declare item record;
begin
  for item in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('wi_begin','wi_start','wi_execute','wi_detail','wi_history')
  loop
    if pg_get_userbyid((select proowner from pg_proc where oid = item.oid)) <> 'webintent_backend_reader' then
      raise exception 'incorrect RPC owner: %', item.proname;
    end if;
    if has_function_privilege('anon', item.oid, 'execute') or has_function_privilege('authenticated', item.oid, 'execute')
       or not has_function_privilege('service_role', item.oid, 'execute') then
      raise exception 'incorrect RPC ACL: %', item.proname;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('wi_begin','wi_start','wi_execute','wi_detail','wi_history')) <> 5 then
    raise exception 'missing RPC';
  end if;
  if has_function_privilege('service_role', 'app_private.prune_demo_history(uuid,text)', 'execute')
     or has_function_privilege('anon', 'app_private.prune_demo_history(uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'app_private.prune_demo_history(uuid,text)', 'execute') then
    raise exception 'cleanup is callable by an application role';
  end if;
  if (select rolbypassrls from pg_roles where rolname = 'webintent_backend_reader') then
    raise exception 'reader bypasses RLS';
  end if;
  -- PostgreSQL 17 introduced MAINTAIN as a separate table privilege.
  if current_setting('server_version_num')::integer >= 170000 then
    for item in select role_name, table_name
      from (values ('anon'), ('authenticated')) r(role_name)
      cross join (values ('public.orders'), ('public.payments'), ('public.customers')) t(table_name)
    loop
      if has_table_privilege(item.role_name, item.table_name, 'MAINTAIN') then
        raise exception 'unexpected MAINTAIN privilege: % on %', item.role_name, item.table_name;
      end if;
    end loop;
  end if;
  if current_setting('server_version_num')::integer >= 160000
     and pg_has_role('migration_owner', 'webintent_backend_reader', 'SET') then
    raise exception 'temporary migration role SET privilege retained';
  end if;
  if not exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = 'app_private.prune_demo_history(uuid,text)'::regprocedure and lower(cfg) = 'timezone=utc') then
    raise exception 'demo retention does not use UTC';
  end if;
end $$;
set role anon;
do $$ begin
  begin perform public.wi_history(gen_random_uuid(),'mine',10,null,null,gen_random_uuid()); raise exception 'anon RPC unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
do $$ begin
  begin perform public.wi_history(gen_random_uuid(),'mine',10,null,null,gen_random_uuid()); raise exception 'authenticated RPC unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
