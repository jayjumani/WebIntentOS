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
    current = {path.name for path in (ROOT / 'supabase/migrations').glob('*.sql')}
    if current != set(MIGRATIONS):
        raise RehearsalError('The rehearsal does not cover the current migration set; update and review it before use.')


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
    for name, expected in MIGRATIONS.items():
        if digest(ROOT / 'supabase/migrations' / name) != expected:
            raise RehearsalError('A migration differs from the reviewed hash.')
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
            raw = sql_run(env, "begin read only; select coalesce(json_agg(json_build_object('version',version,'name',name,'injected',array_to_string(statements,' ') like '%select 1 / 0%') order by version),'[]'::json)::text from supabase_migrations.schema_migrations; rollback;", result=True)
            rows = json.loads(raw)
            info['versions'] = [row['version'] for row in rows]
            info['names'] = [row['name'] for row in rows]
            if any(row['injected'] for row in rows):
                raise RehearsalError('An injected statement was recorded in migration history.')
        else:
            info['versions'] = []
            info['names'] = []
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
                'reader_create': False, 'rpcs': 5 if applied >= 3 else 0}
    if (info.get('version') != '170012' or info.get('database') != 'postgres'
            or info.get('actor') != 'postgres' or info.get('versions') != versions or info.get('names') != names
            or any(info.get(k) != v for k, v in expected.items())):
        raise RehearsalError('Version, target role, catalog, or migration ledger differs from the expected stage.')


def with_users(text: str, users: list[str]) -> str:
    for original, replacement in zip(FIXTURE_IDS, users):
        text = text.replace(original, replacement)
    return text


def verify_users(env: dict[str, str], users: list[str]) -> None:
    ids = ','.join("'" + item + "'::uuid" for item in users)
    found = sql_run(env, f'begin read only; select count(*) from auth.users where id in ({ids}); rollback;', result=True)
    if found != '5':
        raise RehearsalError('The five approved synthetic Auth users were not found on the target.')


def run_behavior(env: dict[str, str], users: list[str]) -> None:
    original = (ROOT / 'tests/db/workspace_rls.sql').read_text()
    setup = original.split('set role authenticated;', 1)[0]
    setup = re.sub(r'insert into auth\.users\(id\) values.*?;\s*', '', setup, count=1, flags=re.S)
    sql_run(env, with_users(setup, users))
    reader_checks = original.split('set role webintent_backend_reader;', 1)[1].split('reset role;', 1)[0]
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
                if dry.returncode or state(env) != before:
                    raise RehearsalError('CLI dry run failed or changed the database.')
                print('PASS CLI wrong-CA rejection and unchanged dry run', flush=True)
            attempt = run_process(cli_args(host, ca.resolve(), root, dry_run=False), cli_env(passfile), cwd=root)
            if attempt.returncode == 0 or 'division by zero' not in (attempt.stdout + attempt.stderr).lower():
                raise RehearsalError('Injected migration did not fail as expected; outcome may be unknown.')
            after = state(env)
            verify_state(after, index)
            if any(after.get(k) != before.get(k) for k in ('reader_set', 'reader_create', 'permission_constraint', 'staging_constraint')):
                raise RehearsalError('A failed migration changed role grants or constraints.')
            print(f'PASS {name}: failure rolled back and ledger unchanged', flush=True)
            staged.write_bytes(clean)
            attempt = run_process(cli_args(host, ca.resolve(), root, dry_run=False), cli_env(passfile), cwd=root)
            if attempt.returncode:
                raise RehearsalError('Clean migration failed; outcome may be unknown. Stop and inspect.')
            verify_state(state(env), index + 1)
            print(f'PASS {name}: applied and recorded', flush=True)
        checks = (ROOT / 'tests/db/deployment_checks.sql').read_text().replace("'migration_owner'", "'postgres'")
        sql_run(env, checks + '\n' + (ROOT / 'tests/db/supabase_ownership.sql').read_text())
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
