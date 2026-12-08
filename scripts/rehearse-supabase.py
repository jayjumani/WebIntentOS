"""Rehearse migrations only on an explicitly approved, separate Supabase project.

This program writes to its target. It never loads .env.local or accepts a URL.
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote
import uuid

ROOT = Path(__file__).resolve().parents[1]
PRODUCTION_REF = 'ecmbbiaqykqxfbwknbck'
CLI = ROOT / 'node_modules/@supabase/cli-darwin-arm64/bin/supabase'
CLI_SHA256 = '124d96159873a5f64d060cee3bb0bce054af513e0ef568a37fe717b1a6ec7232'
MIGRATIONS = {
    '202612010001_workspace_and_data.sql': '9a9fbde9e5b0f3e3d1fd1745de47cd89ac1b99cde3bcb2bb1fc16ebf805cded3',
    '202612010002_import_staging.sql': 'c2d3740201852407ae955228acc13d813a999e644c2fcd918d94da2cfdca301e',
    '202612010003_read_workflows.sql': '8d8b0064fa9dfd2591b2caf7f2a48413e6d75ade4f6036c3ce86521dca291fb1',
    '202612010004_workspace_onboarding_and_datasets.sql': 'e5eb743145bd3b24ec2c99b7c39805a6bc1261b7b4bde5e9abb8ee221ced1de9',
    '202612010005_flat_commerce_import.sql': 'b9abcc26deab1ece23e458019f3a93deae5550ae558e353b6fe6802fbf3b7415',
    '202612010006_commerce_analytics.sql': '96169169e2bac260fd75e400da4462ee7fc249abab246e4e249d47da18d5bd25',
    '202612010007_commerce_workflows.sql': 'f75d89d00f460f907eb23b5b4359cbe6289e4e60592be35d1e77ba54caa1d443',
    '202612010008_commerce_reconciliation.sql': '6b16a21e7a192fa0ef776cae41a6931386a9d60ce8c7cd864d6eabe5bc8ac899',
}
STAGED_OBJECTS = {
    'public.workspace_owners': 4, 'public.datasets': 4, 'public.dataset_imports': 4,
    'app_private.commerce_previews': 5, 'public.commerce_items': 5,
}
STAGED_FUNCTIONS = {
    'public.wi_registration_ready()': 4,
    'app_private.provision_new_user()': 4,
    'app_private.guard_flat_dataset()': 5,
    'app_private.commerce_authorize(uuid)': 5,
    'public.wi_commerce_preview(uuid,text,text,jsonb,jsonb)': 5,
    'public.wi_commerce_confirm(uuid,uuid,uuid)': 5,
    'public.wi_commerce_dataset(uuid,uuid)': 5,
    'public.wi_commerce_analytics(uuid,text,date,date,text,uuid)': 6,
    'public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid)': 7,
    'public.wi_commerce_history(uuid,text,integer,timestamp with time zone,uuid,uuid)': 7,
    'public.wi_commerce_detail(uuid,uuid,uuid)': 7,
    'public.wi_commerce_reconcile(uuid,uuid,text,uuid)': 8,
}
FIXTURE_IDS = [f'00000000-0000-0000-0000-{n:012d}' for n in range(1, 6)]


class RehearsalError(Exception):
    pass


def target_host(ref: str, confirmed: str) -> str:
    if not re.fullmatch(r'[a-z]{20}', ref) or ref != confirmed or ref == PRODUCTION_REF:
        raise RehearsalError('Target reference is invalid, mismatched, or is the existing project.')
    return f'db.{ref}.supabase.co'


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def checked_migrations() -> None:
    approved = list(MIGRATIONS)
    current = sorted(path.name for path in (ROOT / 'supabase/migrations').glob('*.sql'))
    versions = [name.split('_', 1)[0] for name in approved]
    if (approved != sorted(approved) or current != approved or len(set(versions)) != len(versions)
            or any(not re.fullmatch(r'\d{12}_[a-z0-9_]+\.sql', name) for name in approved)):
        raise RehearsalError('The rehearsal does not cover the current migration set; update and review it before use.')
    for name, expected in MIGRATIONS.items():
        if digest(ROOT / 'supabase/migrations' / name) != expected:
            raise RehearsalError('A migration differs from the reviewed hash.')


def checked_inputs(ref: str, confirmed: str, ca: Path, users: list[str]) -> tuple[str, list[str]]:
    host = target_host(ref, confirmed)
    if not ca.is_file() or not os.access(ca, os.R_OK):
        raise RehearsalError('The rehearsal CA certificate must be a readable file.')
    try:
        ids = [str(uuid.UUID(value)) for value in users]
    except ValueError:
        raise RehearsalError('Exactly five valid synthetic Auth user UUIDs are required.') from None
    if len(ids) != 5 or len(set(ids)) != 5:
        raise RehearsalError('Exactly five distinct synthetic Auth user UUIDs are required.')
    checked_migrations()
    if digest(CLI) != CLI_SHA256:
        raise RehearsalError('Installed Supabase CLI differs from the reviewed 3.5.0 binary.')
    return host, ids


def private_env() -> dict[str, str]:
    # Do not inherit project credentials, proxy, CLI link, libpq options, or TLS overrides.
    return {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LC_ALL': 'C',
            'SUPABASE_TELEMETRY_DISABLED': '1'}


def escaped_pgpass(value: str) -> str:
    if '\n' in value or '\r' in value or '\x00' in value:
        raise RehearsalError('Password contains unsupported control characters.')
    return value.replace('\\', '\\\\').replace(':', '\\:')


def run_process(args: list[str], env: dict[str, str], *, sql: str | None = None,
                timeout: int = 120, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(args, env=env, input=sql, capture_output=True, cwd=cwd,
                              text=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise RehearsalError('A local command failed or timed out; outcome may be unknown. Stop and inspect.') from None


def cli_env(passfile: Path) -> dict[str, str]:
    return {**private_env(), 'PGPASSFILE': str(passfile)}


def cli_args(host: str, ca: Path, workdir: Path, *, dry_run: bool) -> list[str]:
    url = f'postgresql://postgres@{host}:5432/postgres?sslmode=verify-full&sslrootcert={quote(str(ca), safe="")}'
    args = [str(CLI), 'db', 'push', f'--remote={url}', '--workdir', str(workdir), '--skip-vault']
    return args + (['--dry-run'] if dry_run else ['--yes'])


def psql_env(host: str, ca: Path, passfile: Path) -> dict[str, str]:
    return {**private_env(), 'PGHOST': host, 'PGPORT': '5432', 'PGDATABASE': 'postgres',
            'PGUSER': 'postgres', 'PGSSLMODE': 'verify-full', 'PGSSLROOTCERT': str(ca),
            'PGPASSFILE': str(passfile), 'PGCONNECT_TIMEOUT': '10'}


def sql_run(env: dict[str, str], sql: str, *, result: bool = False) -> str:
    psql = shutil.which('psql', path='/usr/bin:/bin:/opt/homebrew/bin:/opt/homebrew/opt/postgresql@16/bin') or 'psql'
    proc = run_process([psql, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], env,
                       sql=sql, cwd=Path(env['PGPASSFILE']).parent)
    if proc.returncode:
        code = re.search(r'\b(?:ERROR|FATAL|PANIC):\s+([0-9A-Z]{5}):', proc.stderr)
        detail = f' SQLSTATE {code.group(1)}.' if code else ''
        raise RehearsalError('Database verification failed.' + detail + ' Stop; do not retry automatically.')
    return proc.stdout.strip() if result else ''


def state(env: dict[str, str]) -> dict:
    query = """select json_build_object(
      'version', current_setting('server_version_num'), 'database', current_database(), 'actor', current_user,
      'private', to_regnamespace('app_private') is not null,
      'role', exists(select from pg_roles where rolname='webintent_backend_reader'),
      'workspaces', to_regclass('public.workspaces') is not null,
      'orders', to_regclass('public.orders') is not null,
      'payments', to_regclass('public.payments') is not null,
      'imports', to_regclass('app_private.import_runs') is not null,
      'staging', to_regclass('app_private.import_staging_rows') is not null,
      'customers', to_regclass('public.customers') is not null,
      'workflows', to_regclass('app_private.workflows') is not null,
      'rpcs', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
               where n.nspname='public' and p.proname like 'wi\\_%' escape '\\'),
      'retention_column', exists(select from information_schema.columns where table_schema='public'
                                 and table_name='workspaces' and column_name='retention_profile'),
      'reader_set', case when exists(select from pg_roles where rolname='webintent_backend_reader')
                         then pg_has_role('postgres', 'webintent_backend_reader', 'SET') else false end,
      'reader_create', case when exists(select from pg_roles where rolname='webintent_backend_reader')
                            then has_schema_privilege('webintent_backend_reader', 'public', 'CREATE') else false end,
      'permission_constraint', (select pg_get_constraintdef(oid) from pg_constraint
                                where conrelid=to_regclass('public.workspace_permissions')
                                and conname='workspace_permissions_permission_check'),
      'staging_constraint', (select pg_get_constraintdef(oid) from pg_constraint
                             where conrelid=to_regclass('app_private.import_staging_rows')
                             and conname='import_staging_rows_source_file_check'),
      'ledger', to_regclass('supabase_migrations.schema_migrations') is not null);"""
    try:
        info = json.loads(sql_run(env, 'begin read only; ' + query + ' rollback;', result=True))
        if info['ledger']:
            raw = sql_run(env, "begin read only; select coalesce(json_agg(json_build_object('version',version,'name',name,'statements',statements,'injected',array_to_string(statements,' ') like '%select 1 / 0%') order by version),'[]'::json)::text from supabase_migrations.schema_migrations; rollback;", result=True)
            rows = json.loads(raw)
            info['ledger_rows'] = rows
            info['versions'] = [row['version'] for row in rows]
            info['names'] = [row['name'] for row in rows]
            if any(row['injected'] for row in rows):
                raise RehearsalError('An injected statement was recorded in migration history.')
        else:
            info['versions'] = []
            info['names'] = []
            info['ledger_rows'] = []
        expressions = [f"'{name}', to_regclass('{name}') is not null" for name in STAGED_OBJECTS]
        expressions += [f"'{name}', to_regprocedure('{name}') is not null" for name in STAGED_FUNCTIONS]
        expressions += ["'auth_trigger', exists(select from pg_trigger where tgrelid=to_regclass('auth.users') and tgname='webintent_provision_user' and not tgisinternal and tgenabled in ('O','A'))",
                        "'commerce_plan', exists(select from information_schema.columns where table_schema='app_private' and table_name='workflows' and column_name='commerce_plan')",
                        "'commerce_results', exists(select from information_schema.columns where table_schema='app_private' and table_name='workflows' and column_name='commerce_results')"]
        info['staged'] = json.loads(sql_run(env, 'begin read only; select json_build_object(' + ','.join(expressions) + '); rollback;', result=True))
        return info
    except (ValueError, KeyError):
        raise RehearsalError('Could not interpret the remote catalog safely.') from None


def verify_state(info: dict, applied: int) -> None:
    versions = [name.split('_', 1)[0] for name in MIGRATIONS][:applied]
    names = [name.split('_', 1)[1].removesuffix('.sql') for name in MIGRATIONS][:applied]
    expected = {'private': applied >= 1, 'role': applied >= 1, 'workspaces': applied >= 1,
                'orders': applied >= 1, 'payments': applied >= 1, 'imports': applied >= 2,
                'staging': applied >= 2, 'customers': applied >= 3,
                'workflows': applied >= 3, 'retention_column': applied >= 3,
                'reader_create': False, 'rpcs': (5 if applied >= 3 else 0) + (1 if applied >= 4 else 0)
                + (3 if applied >= 5 else 0) + (1 if applied >= 6 else 0)
                + (3 if applied >= 7 else 0) + (1 if applied >= 8 else 0)}
    expected_staged = {name: applied >= stage for name, stage in {**STAGED_OBJECTS, **STAGED_FUNCTIONS}.items()}
    expected_staged.update({'auth_trigger': applied >= 4, 'commerce_plan': applied >= 7,
                            'commerce_results': applied >= 7})
    if (info.get('version') != '170012' or info.get('database') != 'postgres'
            or info.get('actor') != 'postgres' or info.get('versions') != versions or info.get('names') != names
            or any(info.get(k) != v for k, v in expected.items()) or info.get('staged') != expected_staged):
        raise RehearsalError('Version, target role, catalog, or migration ledger differs from the expected stage.')


def catalog_snapshot(env: dict[str, str]) -> list:
    # Relevant definitions and ACLs are compared around the deliberate failure. The
    # platform-owned migration ledger is checked separately by state().
    query = """begin read only;
    select coalesce(jsonb_agg(entry order by entry::text), '[]'::jsonb)::text from (
      select jsonb_build_array('schema', n.nspname, n.nspowner, n.nspacl) entry
        from pg_namespace n where n.nspname in ('public','app_private')
      union all select jsonb_build_array('relation', n.nspname, c.relname, c.relkind, c.relowner,
        c.relacl, c.relrowsecurity, c.relforcerowsecurity)
        from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','app_private')
      union all select jsonb_build_array('column', n.nspname, c.relname, a.attname, a.atttypid,
        a.atttypmod, a.attnotnull, pg_get_expr(d.adbin,d.adrelid))
        from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
        left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
        where n.nspname in ('public','app_private') and a.attnum>0 and not a.attisdropped
      union all select jsonb_build_array('constraint', n.nspname, c.relname, k.conname, pg_get_constraintdef(k.oid))
        from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','app_private')
      union all select jsonb_build_array('index', n.nspname, c.relname, pg_get_indexdef(c.oid))
        from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','app_private') and c.relkind in ('i','I')
      union all select jsonb_build_array('function', n.nspname, p.proname, p.proowner, p.proacl,
        pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname in ('public','app_private') and p.prokind in ('f','p','w')
      union all select jsonb_build_array('trigger', n.nspname, c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid))
        from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
        where not t.tgisinternal and (n.nspname in ('public','app_private')
          or (n.nspname='auth' and c.relname='users' and t.tgname='webintent_provision_user'))
      union all select jsonb_build_array('policy', n.nspname, c.relname, p.polname, p.polcmd, p.polroles,
        pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
        from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','app_private')
      union all select jsonb_build_array('reader', r.rolname, r.rolcanlogin, r.rolbypassrls, r.rolsuper,
        r.rolcreaterole, r.rolcreatedb, r.rolinherit) from pg_roles r where r.rolname='webintent_backend_reader'
      union all select jsonb_build_array('reader-membership', m.roleid, m.member, m.grantor, m.admin_option,
        m.inherit_option, m.set_option) from pg_auth_members m join pg_roles r on r.oid=m.roleid
        where r.rolname='webintent_backend_reader'
    ) catalog; rollback;"""
    try:
        return json.loads(sql_run(env, query, result=True))
    except ValueError:
        raise RehearsalError('Could not interpret the rollback catalog snapshot safely.') from None


def with_users(text: str, users: list[str]) -> str:
    for original, replacement in zip(FIXTURE_IDS, users):
        text = text.replace(original, replacement)
    return text


def verify_users(env: dict[str, str], users: list[str]) -> None:
    ids = ','.join("'" + item + "'::uuid" for item in users)
    found = sql_run(env, f'begin read only; select count(*) from auth.users where id in ({ids}); rollback;', result=True)
    if found != '5':
        raise RehearsalError('The five approved synthetic Auth users were not found on the target.')


def adapt_commerce_test(text: str, users: list[str]) -> str:
    """Reuse local assertions without inserting into the platform-owned Auth table."""
    pattern = r'insert into auth\.users\(id\) values\s*((?:\s*\(\s*\x27[0-9a-f-]{36}\x27\s*\)\s*,?)+)\s*;'
    matches = list(re.finditer(pattern, text, flags=re.I))
    try:
        valid_users = len(users) == 5 and len(set(users)) == 5 and all(str(uuid.UUID(u)) == u for u in users)
    except ValueError:
        valid_users = False
    meta = re.findall(r'^\s*(\\[^\n]+)', text, re.M)
    if (len(matches) != 1 or not valid_users or len(re.findall(r'^begin;\s*$', text, re.M | re.I)) != 1
            or len(re.findall(r'^rollback;\s*$', text, re.M | re.I)) != 1
            or re.search(r'^\s*(commit|end transaction|rollback to|start transaction)\b', text, re.M | re.I)
            or meta != [r'\set ON_ERROR_STOP on']):
        raise RehearsalError('Commerce fixture shape changed; review the test before rehearsal.')
    original_ids = re.findall(r"'([0-9a-f-]{36})'", matches[0].group(1))
    if not 1 <= len(original_ids) <= len(users) or len(set(original_ids)) != len(original_ids):
        raise RehearsalError('Commerce fixture users changed; review the test before rehearsal.')
    # Every fixture write is inside the test's transaction and rolled back.
    fixture = """do $$ declare u uuid; w uuid; begin
      foreach u in array array[""" + ','.join("'" + user + "'::uuid" for user in users[:len(original_ids)]) + """] loop
        update public.workspace_memberships set status='revoked' where user_id=u and status='active';
        w := gen_random_uuid();
        insert into public.workspaces(id,name) values(w,'Rehearsal fixture');
        insert into public.workspace_memberships(workspace_id,user_id,role,status) values(w,u,'admin','active');
        insert into public.workspace_owners(workspace_id,user_id) values(w,u);
        insert into public.workspace_permissions(workspace_id,user_id,permission)
          select w,u,permission from unnest(array['intent.execute.read','orders.read','payments.read',
            'customers.read','history.read.shared','history.read.workspace','audit.read.workspace',
            'workspace.manage','members.manage']) permission;
      end loop; end $$;"""
    adapted = text[:matches[0].start()] + fixture + text[matches[0].end():]
    if re.search(r'\bauth\.users\b', adapted, re.I):
        raise RehearsalError('Unexpected Auth table use in commerce fixture; review before rehearsal.')
    for original, replacement in zip(original_ids, users):
        adapted = adapted.replace(original, replacement)
    return adapted.replace('migration_owner', 'postgres')


def run_behavior(env: dict[str, str], users: list[str]) -> None:
    original = (ROOT / 'tests/db/workspace_rls.sql').read_text()
    setup = original.split('set role authenticated;', 1)[0]
    setup = re.sub(r'insert into auth\.users\(id\) values.*?;\s*', '', setup, count=1, flags=re.S)
    sql_run(env, with_users(setup, users))
    reader_checks = original.split('set role webintent_backend_reader;', 1)[1].split('reset role;', 1)[0]
    def both_claims(match: re.Match) -> str:
        user = match.group(1)
        return (match.group(0) + f"\nselect set_config('request.jwt.claims', json_build_object('sub','{user}')::text, false);"
                + f"\ndo $$ begin if auth.uid() is distinct from '{user}'::uuid then raise exception 'auth.uid mismatch'; end if; end $$;")
    reader_checks = re.sub(r"select set_config\('request\.jwt\.claim\.sub', '([0-9a-f-]{36})', false\);",
                           both_claims, reader_checks)
    # The grant and SET ROLE are rolled back even if a test fails or psql disconnects.
    reader_test = ('begin; grant webintent_backend_reader to current_user with set true, inherit false; '
                   'set role webintent_backend_reader;\n' + reader_checks + '\nreset role; rollback;')
    sql_run(env, with_users(reader_test, users))
    if state(env)['reader_set']:
        raise RehearsalError('Temporary reader SET privilege was not removed.')
    print('PASS direct reader RLS and workspace isolation', flush=True)
    files = ['workflow_slice.sql', 'workflow_security.sql', 'history_visibility.sql',
             'workflow_recovery.sql', 'workflow_audit_failure.sql', 'demo_retention.sql']
    for name in files:
        text = (ROOT / 'tests/db' / name).read_text()
        if name == 'history_visibility.sql':
            text = re.sub(r'insert into auth\.users\(id\) values.*?;\s*', '', text, count=1, flags=re.S)
        sql_run(env, with_users(text, users))
        print(f'PASS {name}', flush=True)
    sql_run(env, with_users((ROOT / 'tests/db/supabase_permissions.sql').read_text(), users))
    print('PASS Supabase permissions and workspace checks', flush=True)
    for name in ('commerce_import.sql', 'commerce_analytics.sql', 'commerce_workflows.sql',
                 'commerce_security.sql', 'commerce_reconciliation.sql'):
        sql_run(env, adapt_commerce_test((ROOT / 'tests/db' / name).read_text(), users))
        print(f'PASS adapted {name} (transaction rolled back)', flush=True)


def verify_cli_tls() -> None:
    # Never reach a hosted target until the installed binary passes all local TLS cases.
    with tempfile.TemporaryDirectory(prefix='webintent-tls-gate-') as directory:
        check = run_process([sys.executable, str(ROOT / 'tests/db/test_cli_tls.py')],
                            private_env(), cwd=Path(directory), timeout=120)
    if check.returncode:
        raise RehearsalError('Local CLI certificate and hostname verification failed; no connection was attempted.')


def run(ref: str, ca: Path, users: list[str], password: str) -> None:
    host = target_host(ref, ref)
    checked_migrations()
    verify_cli_tls()
    with tempfile.TemporaryDirectory(prefix='webintent-rehearsal-') as directory:
        root = Path(directory)
        migration_dir = root / 'supabase/migrations'
        migration_dir.mkdir(parents=True)
        (root / 'supabase/config.toml').write_text('project_id = "isolated-rehearsal"\n')
        passfile = root / 'pgpass'
        descriptor = os.open(passfile, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, 'w') as stream:
            stream.write(':'.join(map(escaped_pgpass, [host, '5432', 'postgres', 'postgres', password])) + '\n')
        env = psql_env(host, ca.resolve(), passfile)
        verify_state(state(env), 0)
        verify_users(env, users)
        for index, (name, expected) in enumerate(MIGRATIONS.items()):
            clean = (ROOT / 'supabase/migrations' / name).read_bytes()
            if hashlib.sha256(clean).hexdigest() != expected:
                raise RehearsalError('Migration changed after preflight.')
            staged = migration_dir / name
            staged.write_bytes(clean + b'\nselect 1 / 0;\n')
            before = state(env)
            before_catalog = catalog_snapshot(env)
            if index == 0:
                bad_key, bad_ca = root / 'wrong-ca.key', root / 'wrong-ca.crt'
                generated = run_process(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                                         '-keyout', str(bad_key), '-out', str(bad_ca), '-days', '1',
                                         '-subj', '/CN=WebIntentOS invalid test CA'], private_env(), cwd=root)
                if generated.returncode:
                    raise RehearsalError('Could not generate the local negative-test CA.')
                negative = run_process(cli_args(host, bad_ca, root, dry_run=True), cli_env(passfile), cwd=root)
                details = (negative.stdout + negative.stderr).lower()
                if negative.returncode == 0 or not re.search(
                        r'self.signed|unable to verify|unable to get local issuer|certificate verify failed|certificate signature failure', details):
                    raise RehearsalError('CLI did not prove rejection of an incorrect CA.')
                dry = run_process(cli_args(host, ca.resolve(), root, dry_run=True), cli_env(passfile), cwd=root)
                if dry.returncode or state(env) != before or catalog_snapshot(env) != before_catalog:
                    raise RehearsalError('CLI dry run failed or changed the database.')
                print('PASS CLI wrong-CA rejection and unchanged dry run', flush=True)
            attempt = run_process(cli_args(host, ca.resolve(), root, dry_run=False), cli_env(passfile), cwd=root)
            if attempt.returncode == 0 or 'division by zero' not in (attempt.stdout + attempt.stderr).lower():
                raise RehearsalError('Injected migration did not fail as expected; outcome may be unknown.')
            after = state(env)
            verify_state(after, index)
            # The CLI may create the empty platform ledger table; its rows and all
            # relevant application catalog definitions must nevertheless match.
            if ({k: v for k, v in after.items() if k != 'ledger'} !=
                    {k: v for k, v in before.items() if k != 'ledger'}
                    or catalog_snapshot(env) != before_catalog):
                raise RehearsalError('A failed migration changed catalog definitions, privileges, or ledger rows.')
            print(f'PASS {name}: failure rolled back and ledger unchanged', flush=True)
            staged.write_bytes(clean)
            attempt = run_process(cli_args(host, ca.resolve(), root, dry_run=False), cli_env(passfile), cwd=root)
            if attempt.returncode:
                raise RehearsalError('Clean migration failed; outcome may be unknown. Stop and inspect.')
            verify_state(state(env), index + 1)
            print(f'PASS {name}: applied and recorded', flush=True)
        checks = (ROOT / 'tests/db/deployment_checks.sql').read_text().replace("'migration_owner'", "'postgres'")
        sql_run(env, checks + '\n' + (ROOT / 'tests/db/supabase_ownership.sql').read_text()
                + '\n' + (ROOT / 'tests/db/supabase_commerce_checks.sql').read_text())
        print('PASS ownership, function ACLs, RLS and MAINTAIN checks', flush=True)
        run_behavior(env, users)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project-ref', required=True)
    parser.add_argument('--confirm-ref', required=True)
    parser.add_argument('--ca', type=Path, required=True)
    parser.add_argument('--user', action='append', required=True, help='Synthetic Auth user UUID; repeat five times')
    args = parser.parse_args()
    _, users = checked_inputs(args.project_ref, args.confirm_ref, args.ca, args.user)
    if not os.isatty(0):
        raise RehearsalError('An interactive terminal is required.')
    confirmation = input('Type REHEARSE followed by the disposable project reference: ')
    if confirmation != f'REHEARSE {args.project_ref}':
        raise RehearsalError('Rehearsal confirmation did not match.')
    password = getpass.getpass('Disposable project database password: ')
    if not password:
        raise RehearsalError('A database password is required.')
    run(args.project_ref, args.ca, users, password)


if __name__ == '__main__':
    try:
        main()
    except (RehearsalError, OSError) as error:
        print(f'Rehearsal stopped: {error}' if isinstance(error, RehearsalError)
              else 'Rehearsal stopped: local file access failed.')
        raise SystemExit(1)
