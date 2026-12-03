# Supabase read-only inspection

Run these steps in the Mac's normal Terminal, from this project. They do not apply migrations, import records, or change the hosted database. They do make read-only HTTPS requests to the configured project's Auth health endpoint and read PostgreSQL system catalogs and migration versions. Confirm you are targeting the intended non-production project before running them.

```sh
cd /Users/jay/Desktop/WEBINTENTOS
export PATH="/Users/jay/.nvm/versions/node/v24.10.0/bin:$PATH"
node --version
node scripts/inspect-supabase.mjs
```

The version must be `v24.10.0`. The script reads `.env.local` directly, without changing it or sourcing it into your shell. It uses the application's `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` names; `SUPABASE_URL` and `SUPABASE_ANON_KEY` are accepted as fallbacks. It also reads `SUPABASE_SECRET_KEY` and `SUPABASE_DB_URL`. The database URL must explicitly contain one `sslmode=verify-full` and one absolute `sslrootcert` path to the existing readable CA. It uses `psql` and libpq, not a new dependency. The password is passed only in a temporary owner-only password file that is removed after the command; the URL and API keys are never command arguments or printed. TLS verification is not disabled. If a check fails, stop and share only the script's safe diagnostic; do not copy `.env.local`, connection URLs, raw errors or credentials.

The API check calls `/auth/v1/health` with each key in the `apikey` header and with an intentionally invalid control key. It reports acceptance only if a key receives a successful response and the control is rejected. Any other result is inconclusive or denied; a 403 is not proof of an invalid key. Requests do not follow redirects and response bodies are discarded. This verifies acceptance by the configured API gateway, not user authentication or privileges. Direct database-host reference matching is only a syntax check; pooler hosts cannot establish project identity this way.

Supabase documents the `apikey` header and recommends the Auth health endpoint for checking a publishable key in its [API key guide](https://supabase.com/docs/guides/getting-started/api-keys).

The catalog queries are in [supabase-inventory.sql](../scripts/supabase-inventory.sql). They run as one `BEGIN READ ONLY` transaction with a timeout and end with `ROLLBACK`. A missing migration-history table is reported as unknown, not as an empty history. A permission error stops the inspection rather than attempting elevation. The report compares numeric migration versions only: an equal version does not prove that migration SQL or the resulting schema matches. It checks expected named objects for possible conflicts; an object may already exist because its migration was applied. The complete catalog is needed to review other collisions and dependencies.

The named-object conflict analysis was written for migrations 001–003. Migration 004 adds an Auth trigger, readiness RPC and dataset/ownership tables; its conflicts and Auth-table trigger privileges require additional review. The version listing includes local files but does not prove compatibility for migration 004.

The script prints the location of a newly created `exports/supabase-inspection-<timestamp>.json` report, created with owner-only file permissions. `exports/` is Git-ignored. It excludes user rows, migration SQL, function bodies, policy predicates, default and check expressions, and index expressions. Configured secrets are redacted from the report, but arbitrary database object names and other metadata may still be sensitive. **Review the report before sharing it**, then share the report file or its contents without adding secrets. Do not share `.env.local` or the CA's private material. If the script fails before writing a report, share its safe terminal output instead.

## What to review in the report

- `api`: the HTTP statuses and invalid-key control distinguish accepted keys from inconclusive responses. The configured project URL must also be checked against the intended non-production project in the Supabase dashboard.
- `history`: local-only, remote-only and matching versions; absent/nonstandard history is unknown. Version comparison alone is not a checksum comparison.
- `potential_existing_objects`: named object collisions requiring review in light of the remote history. This list is a useful first pass, not a complete SQL compatibility proof.
- `inventory`: schemas, relations, columns, keys and constraints, indexes, function names and owners, triggers, policy metadata, role attributes/membership and schema/relation/column/function grants. Expression contents are intentionally omitted.
- `dependencies` and `inventory.identity`: existence and observable creation privileges. Role membership alone does not prove the session can grant roles, transfer ownership or alter an existing object; evaluate ownership and admin options explicitly.

## Migration-specific analysis

1. **202612010001_workspace_and_data.sql** creates public workspace/membership/permissions/orders/payments tables, indexes, permission helper and RLS policies. It creates the cluster-wide `webintent_backend_reader` role and grants it membership in `authenticated`. It requires `auth.users`, the Supabase roles, schema creation and role/grant privileges. If `app_private` already exists, `CREATE SCHEMA IF NOT EXISTS` does not protect its existing grants: the subsequent `REVOKE` changes them. Its unconditional table, role, function, index and policy creation can conflict with existing objects.
2. **202612010002_import_staging.sql** depends on 001 and creates two private import tables, including a workspace foreign key. Existing tables or names and insufficient schema privileges are potential conflicts. It does not itself import records.
3. **202612010003_read_workflows.sql** depends on both earlier migrations and their exact named constraints. It drops and recreates the workspace-permission and import-source check constraints, adds customers and `orders.customer_id`, and creates workflow/audit storage, indexes and RPCs. It temporarily grants schema creation and transfers RPC ownership to the reader role. The migration account must be able to alter the existing tables, grant the role, transfer function ownership and manage relevant schema privileges. Existing objects, columns, constraints or function signatures may conflict. The RPCs run as a non-bypass-RLS role and are intended to be executable only by `service_role`; catalog metadata alone cannot prove their authorization or RLS semantics.

No real dry run is included. This review does not validate remote SQL syntax, function bodies, policy predicates or runtime permissions. For a more detailed private review, the following read-only query displays policy predicates; inspect locally and redact any sensitive literals before sharing:

```sql
SELECT n.nspname AS schema_name, c.relname AS table_name, p.polname,
       pg_get_expr(p.polqual, p.polrelid) AS using_expression,
       pg_get_expr(p.polwithcheck, p.polrelid) AS with_check_expression
FROM pg_policy p
JOIN pg_class c ON c.oid = p.polrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'app_private')
ORDER BY 1, 2, 3;
```

Do not apply migrations until the remote report has been reviewed and the database modifications have received explicit approval.
