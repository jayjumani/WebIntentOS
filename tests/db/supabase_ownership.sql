\set ON_ERROR_STOP on
do $$
declare item record;
begin
  for item in
    select p.oid, p.proname, p.prosecdef, p.proconfig
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('wi_begin','wi_start','wi_execute','wi_detail','wi_history')
  loop
    if not item.prosecdef or not exists (
      select 1 from unnest(item.proconfig) setting where setting = 'search_path=""'
    ) then raise exception 'unsafe RPC definition: %', item.proname; end if;
  end loop;
  if exists(select from pg_roles where rolname='webintent_backend_reader' and (rolcanlogin or rolbypassrls)) then
    raise exception 'reader has unsafe role attributes';
  end if;
  if has_schema_privilege('webintent_backend_reader', 'public', 'CREATE') then
    raise exception 'temporary schema CREATE retained';
  end if;
  if exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname in
              ('workspaces','workspace_memberships','workspace_permissions','orders','payments','customers')
              and not c.relrowsecurity) then
    raise exception 'public table missing RLS';
  end if;
end $$;
