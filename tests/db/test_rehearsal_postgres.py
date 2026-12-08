"""Exercise rehearsal SQL and fixture adapters on a new socket-only PostgreSQL 17.12 cluster.

This uses synthetic Auth objects and an imitation ledger. It never connects to Supabase.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
import re
import subprocess
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
BIN = Path('/Applications/Postgres.app/Contents/Versions/17/bin')
SPEC = importlib.util.spec_from_file_location('rehearsal', ROOT / 'scripts/rehearse-supabase.py')
rehearsal = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rehearsal)


def main() -> None:
    for name in ('postgres', 'initdb', 'pg_ctl', 'psql'):
        result = subprocess.run([str(BIN / name), '--version'], capture_output=True, text=True, check=True)
        if not re.search(r'\(PostgreSQL\) 17\.12\b', result.stdout):
            raise RuntimeError(f'{name} is not PostgreSQL 17.12')
    rehearsal.checked_migrations()
    with tempfile.TemporaryDirectory(prefix='wi-rehearsal-local-') as temporary:
        root = Path(temporary)
        data = root / 'data'
        env = {'PATH': f'{BIN}:/usr/bin:/bin', 'HOME': str(root), 'LC_ALL': 'C'}

        def command(args: list[str], *, sql: str | None = None, ok: bool = True) -> subprocess.CompletedProcess:
            result = subprocess.run(args, cwd=root, env=env, input=sql, text=True, capture_output=True)
            if (result.returncode == 0) != ok:
                raise RuntimeError(f'Synthetic command failed: {args[0]}\n{result.stderr}')
            return result

        def psql(user: str, sql: str, *, single: bool = False, ok: bool = True) -> subprocess.CompletedProcess:
            args = [str(BIN / 'psql'), '-X', '-qAt', '-h', str(root), '-p', '55440',
                    '-U', user, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
            if single:
                args.append('--single-transaction')
            return command(args, sql=sql, ok=ok)

        def local_sql(_env: dict, sql: str, *, result: bool = False) -> str:
            output = psql('postgres', sql).stdout.strip()
            return output if result else ''

        command([str(BIN / 'initdb'), '-D', str(data), '--no-locale', '--encoding=UTF8',
                 '--auth=trust', '-U', 'synthetic_superuser'])
        started = False
        try:
            command([str(BIN / 'pg_ctl'), '-D', str(data), '-l', str(root / 'server.log'),
                     '-o', f"-c listen_addresses='' -c unix_socket_directories='{root}' -p 55440", '-w', 'start'])
            started = True
            psql('synthetic_superuser', (ROOT / 'tests/db/auth_fixture.sql').read_text())
            psql('synthetic_superuser', """
              alter role service_role bypassrls;
              create role postgres login createrole bypassrls;
              grant authenticated to postgres with admin option;
              grant service_role to postgres;
              alter database postgres owner to postgres;
              grant usage on schema auth to postgres;
              grant select, references, trigger on auth.users to postgres;
              create schema supabase_migrations authorization postgres;
              create table supabase_migrations.schema_migrations(version text primary key, name text, statements text[]);
              alter table supabase_migrations.schema_migrations owner to postgres;
            """)
            users = [f'11111111-1111-1111-1111-{i:012d}' for i in range(1, 6)]
            psql('synthetic_superuser', 'insert into auth.users(id) values ' +
                 ','.join(f"('{user}')" for user in users) + ';')
            with patch.object(rehearsal, 'sql_run', side_effect=local_sql):
                rehearsal.verify_state(rehearsal.state({}), 0)
                for index, name in enumerate(rehearsal.MIGRATIONS):
                    source = (ROOT / 'supabase/migrations' / name).read_text()
                    before, snapshot = rehearsal.state({}), rehearsal.catalog_snapshot({})
                    failed = psql('postgres', source + '\nselect 1 / 0;', single=True, ok=False)
                    if 'division by zero' not in failed.stderr:
                        raise RuntimeError(f'{name} failed before the injected error: {failed.stderr}')
                    if rehearsal.state({}) != before or rehearsal.catalog_snapshot({}) != snapshot:
                        raise RuntimeError(f'{name} left an unexpected change after rollback')
                    version, title = name.removesuffix('.sql').split('_', 1)
                    ledger = f"\ninsert into supabase_migrations.schema_migrations values ('{version}','{title}',array[]::text[]);"
                    psql('postgres', source + ledger, single=True)
                    rehearsal.verify_state(rehearsal.state({}), index + 1)
                    print(f'PASS local rehearsal state and rollback: {name}', flush=True)
                checks = (ROOT / 'tests/db/deployment_checks.sql').read_text().replace("'migration_owner'", "'postgres'")
                for name in ('supabase_ownership.sql', 'supabase_commerce_checks.sql'):
                    checks += '\n' + (ROOT / 'tests/db' / name).read_text()
                psql('postgres', checks)
                print('PASS local rehearsal ownership, ACL and RLS checks', flush=True)
                rehearsal.run_behavior({}, users)
            print('PASS local rehearsal SQL and synthetic fixtures; Supabase remains unverified', flush=True)
        finally:
            if started:
                command([str(BIN / 'pg_ctl'), '-D', str(data), '-m', 'immediate', '-w', 'stop'])


if __name__ == '__main__':
    main()
