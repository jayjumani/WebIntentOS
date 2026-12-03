\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;

SELECT json_build_object('section', 'identity', 'rows', json_build_object(
  'read_only', current_setting('transaction_read_only'),
  'session_role_can_create_roles', (SELECT rolcreaterole OR rolsuper FROM pg_roles WHERE rolname = current_user),
  'session_role_is_superuser', (SELECT rolsuper FROM pg_roles WHERE rolname = current_user),
  'database_create', has_database_privilege(current_user, current_database(), 'CREATE'),
  'public_create', has_schema_privilege(current_user, 'public', 'CREATE'),
  'private_create', CASE WHEN to_regnamespace('app_private') IS NULL THEN NULL ELSE has_schema_privilege(current_user, 'app_private', 'CREATE') END
));

SELECT json_build_object('section', 'schemas', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT nspname AS name, pg_get_userbyid(nspowner) AS owner FROM pg_namespace
  WHERE nspname NOT LIKE 'pg\_%' ESCAPE '\' AND nspname <> 'information_schema' ORDER BY 1
) x;

SELECT json_build_object('section', 'relations', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, pg_get_userbyid(c.relowner) AS owner,
    c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','f') ORDER BY 1,2
) x;

SELECT json_build_object('section', 'columns', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, c.relname AS relation, a.attname AS name,
    format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable, a.atthasdef AS has_default
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema'
    AND c.relkind IN ('r','p','v','m','f') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1,2,a.attnum
) x;

SELECT json_build_object('section', 'constraints', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, c.relname AS relation, k.conname AS name, k.contype AS type,
    ARRAY(SELECT a.attname FROM unnest(k.conkey) WITH ORDINALITY AS keys(attnum, ord) JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = keys.attnum ORDER BY keys.ord) AS columns,
    rn.nspname AS referenced_schema, rc.relname AS referenced_relation,
    ARRAY(SELECT a.attname FROM unnest(k.confkey) WITH ORDINALITY AS keys(attnum, ord) JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = keys.attnum ORDER BY keys.ord) AS referenced_columns,
    k.convalidated AS validated
  FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_class rc ON rc.oid = k.confrelid LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' ORDER BY 1,2,3
) x;

SELECT json_build_object('section', 'indexes', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, t.relname AS relation, i.relname AS name, ix.indisunique AS "unique",
    ix.indisprimary AS "primary", ix.indisvalid AS valid, ix.indpred IS NOT NULL AS partial,
    ix.indexprs IS NOT NULL AS has_expressions,
    ARRAY(SELECT a.attname FROM unnest(ix.indkey) WITH ORDINALITY AS keys(attnum, ord) LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = keys.attnum ORDER BY keys.ord) AS columns
  FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' ORDER BY 1,2,3
) x;

SELECT json_build_object('section', 'functions', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, p.proname AS name, oidvectortypes(p.proargtypes) AS argument_types,
    pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' ORDER BY 1,2,3
) x;

SELECT json_build_object('section', 'triggers', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, c.relname AS relation, t.tgname AS name, t.tgenabled AS enabled,
    t.tgtype AS event_bits, fn.nspname AS function_schema, p.proname AS function_name
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace fn ON fn.oid = p.pronamespace
  WHERE NOT t.tgisinternal AND n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' ORDER BY 1,2,3
) x;

SELECT json_build_object('section', 'policies', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT n.nspname AS schema, c.relname AS relation, p.polname AS name, p.polcmd AS command,
    p.polpermissive AS permissive, ARRAY(SELECT CASE WHEN r = 0 THEN 'public' ELSE pg_get_userbyid(r) END FROM unnest(p.polroles) r) AS roles,
    p.polqual IS NOT NULL AS has_using, p.polwithcheck IS NOT NULL AS has_with_check
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' ORDER BY 1,2,3
) x;

SELECT json_build_object('section', 'roles', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT rolname AS name, rolcanlogin AS can_login, rolsuper AS superuser, rolcreaterole AS create_role,
    rolcreatedb AS create_database, rolbypassrls AS bypass_rls, rolinherit AS inherits FROM pg_roles ORDER BY 1
) x;

SELECT json_build_object('section', 'role_memberships', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT pg_get_userbyid(roleid) AS role, pg_get_userbyid(member) AS member, admin_option
  FROM pg_auth_members ORDER BY 1,2
) x;

SELECT json_build_object('section', 'grants', 'rows', coalesce(json_agg(x), '[]'::json)) FROM (
  SELECT 'schema' AS object_type, n.nspname AS schema, n.nspname AS object, NULL::text AS "column",
    CASE WHEN a.grantee = 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END AS grantee, a.privilege_type AS privilege, a.is_grantable
  FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema'
  UNION ALL
  SELECT 'relation', n.nspname, c.relname, NULL::text, CASE WHEN a.grantee = 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type, a.is_grantable
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','f')
  UNION ALL
  SELECT 'column', n.nspname, c.relname, col.attname, CASE WHEN a.grantee = 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type, a.is_grantable
  FROM pg_attribute col JOIN pg_class c ON c.oid = col.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(col.attacl) a
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema' AND col.attnum > 0 AND NOT col.attisdropped
  UNION ALL
  SELECT 'function', n.nspname, p.proname || '(' || oidvectortypes(p.proargtypes) || ')', NULL::text, CASE WHEN a.grantee = 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type, a.is_grantable
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  WHERE n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND n.nspname <> 'information_schema'
  ORDER BY 1,2,3,4,5,6
) x;

SELECT (to_regclass('supabase_migrations.schema_migrations') IS NOT NULL) AS history_exists \gset
\if :history_exists
SELECT json_build_object('section', 'migration_history', 'present', true,
  'versions', coalesce(json_agg(CASE WHEN version::text ~ '^[0-9]{1,20}$' THEN version::text ELSE '[nonstandard]' END ORDER BY version), '[]'::json))
FROM supabase_migrations.schema_migrations;
\else
SELECT json_build_object('section', 'migration_history', 'present', false, 'versions', '[]'::json);
\endif
ROLLBACK;
