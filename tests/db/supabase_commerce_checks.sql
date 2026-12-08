\set ON_ERROR_STOP on
-- Catalog assertions for the real Supabase roles. No Auth users are inserted here.
do $$
declare item record;
begin
  for item in
    select p.oid, p.proname, p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner_name
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in (
      'wi_registration_ready','wi_commerce_preview','wi_commerce_confirm','wi_commerce_dataset',
      'wi_commerce_analytics','wi_commerce_run','wi_commerce_history','wi_commerce_detail','wi_commerce_reconcile')
  loop
    if item.owner_name <> 'postgres' or not item.prosecdef or not exists (
      select from unnest(item.proconfig) setting where setting = 'search_path=""'
    ) then raise exception 'unsafe commerce RPC owner or configuration: %', item.proname; end if;
    if has_function_privilege('anon',item.oid,'execute')
      or has_function_privilege('authenticated',item.oid,'execute')
      or not has_function_privilege('service_role',item.oid,'execute') then
      raise exception 'unexpected commerce RPC ACL: %', item.proname;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in (
        'wi_registration_ready','wi_commerce_preview','wi_commerce_confirm','wi_commerce_dataset',
        'wi_commerce_analytics','wi_commerce_run','wi_commerce_history','wi_commerce_detail','wi_commerce_reconcile')) <> 9
    then raise exception 'missing or overloaded commerce RPC'; end if;
  for item in
    select p.oid, p.proname, p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner_name
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_private' and p.proname in ('provision_new_user','guard_flat_dataset','commerce_authorize')
  loop
    if item.owner_name <> 'postgres' or not item.prosecdef or not exists (
      select from unnest(item.proconfig) setting where setting = 'search_path=""'
    ) or has_function_privilege('anon',item.oid,'execute')
      or has_function_privilege('authenticated',item.oid,'execute')
      or has_function_privilege('service_role',item.oid,'execute') then
      raise exception 'unsafe private function: %', item.proname;
    end if;
  end loop;
  if not public.wi_registration_ready() then raise exception 'Auth provisioning trigger is not ready'; end if;
  for item in select unnest(array['public.workspace_owners','public.datasets','public.dataset_imports',
                                  'public.commerce_items']) as name loop
    if not (select relrowsecurity from pg_class where oid=to_regclass(item.name)) then
      raise exception 'RLS disabled: %', item.name;
    end if;
    if has_table_privilege('anon',item.name,'select,insert,update,delete,maintain')
      or has_table_privilege('authenticated',item.name,'insert,update,delete,maintain') then
      raise exception 'unexpected browser table privileges: %', item.name;
    end if;
  end loop;
  if has_table_privilege('authenticated','public.commerce_items','select')
    or has_table_privilege('service_role','app_private.commerce_previews','select,insert,update,delete') then
    raise exception 'unexpected commerce table privilege';
  end if;
end $$;
