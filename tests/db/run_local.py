"""Run synthetic migration tests on a new socket-only local PostgreSQL cluster.

This runner never reads project environment variables or connects to an existing database.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pg-bin', type=Path, help='Directory containing the local PostgreSQL binaries')
    parser.add_argument('--expected-version', default='17.12', help='Exact server version to test (default: 17.12)')
    args = parser.parse_args()
    match = re.fullmatch(r'(\d+)\.(\d+)', args.expected_version)
    if not match or int(match.group(1)) < 10 or int(match.group(2)) > 99:
        raise SystemExit('Expected version must have the form 17.12 (PostgreSQL 10 or newer).')
    expected_num = int(match.group(1)) * 10000 + int(match.group(2))
    default_bin = Path('/opt/homebrew/opt/postgresql@17/bin')
    if args.pg_bin:
        bin_dir = args.pg_bin.resolve()
    elif (default_bin / 'postgres').exists():
        bin_dir = default_bin
    elif pg_config := shutil.which('pg_config'):
        bin_dir = Path(subprocess.check_output([pg_config, '--bindir'], text=True).strip())
    else:
        raise SystemExit('PostgreSQL server tools are unavailable; supply --pg-bin for PostgreSQL 17.12.')
    for name in ('postgres', 'initdb', 'pg_ctl', 'psql'):
        result = subprocess.run([str(bin_dir / name), '--version'], text=True, capture_output=True)
        found = re.search(r'\(PostgreSQL\)\s+(\d+\.\d+)\b', result.stdout)
        if result.returncode or not found or found.group(1) != args.expected_version:
            actual = found.group(1) if found else 'unavailable'
            raise SystemExit(f'{name} is {actual}, not {args.expected_version}; supply matching binaries with --pg-bin.')
    print(f'Local PostgreSQL binaries: {args.expected_version}', flush=True)
    with tempfile.TemporaryDirectory(prefix='wi-pg-') as temporary:
        root = Path(temporary)
        data = root / 'data'
        environment = {'PATH': str(bin_dir) + ':/usr/bin:/bin', 'HOME': str(root), 'LC_ALL': 'C'}

        def run(args: list[str], *, success: bool = True) -> subprocess.CompletedProcess[str]:
            result = subprocess.run(args, cwd=ROOT, env=environment, text=True, capture_output=True)
            if (result.returncode == 0) != success:
                raise RuntimeError('Local synthetic command failed:\n' + result.stdout + result.stderr)
            return result

        def psql(role: str, *args: str, success: bool = True) -> subprocess.CompletedProcess[str]:
            return run([str(bin_dir / 'psql'), '-X', '-h', str(root), '-p', '55439', '-U', role,
                        '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', *args], success=success)

        run([str(bin_dir / 'initdb'), '-D', str(data), '--no-locale', '--encoding=UTF8',
             '--auth=trust', '-U', 'synthetic_superuser'])
        started = False
        try:
            run([str(bin_dir / 'pg_ctl'), '-D', str(data), '-l', str(root / 'server.log'),
                 '-o', f"-c listen_addresses='' -c unix_socket_directories='{root}' -p 55439", '-w', 'start'])
            started = True
            version = psql('synthetic_superuser', '-A', '-t', '-c', 'show server_version_num').stdout.strip()
            if version != str(expected_num):
                raise RuntimeError(f'Local server version number {version} does not match {expected_num}.')
            print(f'Verified disposable server_version_num: {version}', flush=True)
            psql('synthetic_superuser', '-f', 'tests/db/auth_fixture.sql')
            psql('synthetic_superuser', '-c', """
              alter role service_role bypassrls;
              create role migration_owner login createrole bypassrls;
              grant authenticated to migration_owner with admin option;
              alter database postgres owner to migration_owner;
              grant usage on schema auth to migration_owner;
              grant references on auth.users to migration_owner;
              grant trigger on auth.users to migration_owner;
            """)
            migrations = sorted((ROOT / 'supabase/migrations').glob('*.sql'))
            if len(migrations) != 4:
                raise RuntimeError('Expected exactly four local migrations.')
            for migration in migrations[:2]:
                psql('migration_owner', '--single-transaction', '-f', str(migration))
            # An unwrapped runner must fail before changing the schema.
            psql('migration_owner', '-f', str(migrations[2]), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regclass('public.customers') is not null then raise exception 'unguarded migration changed schema'; end if;
            end $$;""")
            broken = root / 'intentional-failure.sql'
            broken.write_text(migrations[2].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regclass('public.customers') is not null or to_regclass('app_private.workflows') is not null
                 or exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'wi_%')
              then raise exception 'failed migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[2]))
            for test in ['deployment_checks.sql', 'workspace_rls.sql', 'workflow_slice.sql',
                         'workflow_security.sql', 'history_visibility.sql', 'workflow_recovery.sql',
                         'workflow_audit_failure.sql', 'demo_retention.sql']:
                psql('synthetic_superuser', '-f', str(ROOT / 'tests/db' / test))
                print('PASS', test, flush=True)
            # Force every assertion branch to fail and check that psql propagates the SQL error.
            expected_assertions = {
                'workflow_slice.sql': {'expected_count', 'exact_total', 'no_duplicate', 'reconnected'},
                'workflow_recovery.sql': {'customer_visible', 'customer_revoked', 'stale_failed'},
            }
            for test, expected in expected_assertions.items():
                source = (ROOT / 'tests/db' / test).read_text()
                assertions = re.findall(r'^\\if :(\w+)\s*\n\\else\s*\ndo \$\$ begin raise exception \'assertion failed: \1\'; end \$\$;', source, re.M)
                if len(assertions) != len(expected) or set(assertions) != expected:
                    raise RuntimeError(f'Unexpected fail-closed assertions in {test}.')
                for assertion in assertions:
                    broken.write_text(source.replace(f'\\if :{assertion}\n', '\\if false\n', 1))
                    failed = psql('synthetic_superuser', '-f', str(broken), success=False)
                    if f'assertion failed: {assertion}' not in failed.stderr:
                        raise RuntimeError(f'{test}: {assertion} failed for an unexpected reason.')
                print(f'PASS {test}: {len(assertions)} forced assertion failures', flush=True)
            print('PASS transaction guard and injected migration rollback')
            broken.write_text(migrations[3].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regclass('public.datasets') is not null or exists
                (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'webintent_provision_user')
              then raise exception 'failed onboarding migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[3]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/onboarding_and_datasets.sql'))
            print('PASS onboarding_and_datasets.sql: atomic signup, ownership, RLS, duplicate and failure cases')
            print('PASS all four migrations under a non-superuser migration role')
        finally:
            if started:
                run([str(bin_dir / 'pg_ctl'), '-D', str(data), '-m', 'immediate', '-w', 'stop'])


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError) as error:
        raise SystemExit(str(error))
