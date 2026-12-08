"""Run synthetic migration tests on a new socket-only local PostgreSQL cluster.

This runner never reads project environment variables or connects to an existing database.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import re
import select
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
EXPECTED_MIGRATIONS = (
    '202612010001_workspace_and_data.sql',
    '202612010002_import_staging.sql',
    '202612010003_read_workflows.sql',
    '202612010004_workspace_onboarding_and_datasets.sql',
    '202612010005_flat_commerce_import.sql',
    '202612010006_commerce_analytics.sql',
    '202612010007_commerce_workflows.sql',
    '202612010008_commerce_reconciliation.sql',
    '202612010009_generic_datasets.sql',
    '202612010010_generic_dataset_analytics.sql',
    '202612010011_generic_group_totals.sql',
    '202612010012_generic_workflows.sql',
    '202612010013_generic_advanced_analytics.sql',
    '202612010014_generic_advanced_execution.sql',
)
_LEADER_OUTPUT = re.compile(r'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\|([1-9][0-9]*)')


def checked_migrations(directory: Path) -> list[Path]:
    migrations = sorted(directory.glob('*.sql'))
    if tuple(path.name for path in migrations) != EXPECTED_MIGRATIONS:
        raise RuntimeError('Local migration files do not match the complete ordered test manifest.')
    return migrations


def service_role_sql(statement: str) -> str:
    """Connect as the fixture login, then execute with the actual service-role privileges."""
    return ("set role service_role;\n"
            "do $$ begin if current_user <> 'service_role' then "
            "raise exception 'service role not active'; end if; end $$;\n" + statement)


def concurrent_psql_base(bin_dir: Path, socket_dir: Path) -> list[str]:
    return [str(bin_dir / 'psql'), '-X', '-h', str(socket_dir), '-p', '55439',
            '-U', 'synthetic_superuser', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt']


def read_concurrent_leader(leader: subprocess.Popen[str], timeout: float = 15) -> tuple[str, int]:
    """Read the workflow and backend IDs or surface the local synthetic psql error."""
    if leader.stdout is None:
        raise RuntimeError('Concurrent test leader stdout is unavailable.')
    line = leader.stdout.readline().strip() if select.select([leader.stdout], [], [], timeout)[0] else ''
    match = _LEADER_OUTPUT.fullmatch(line)
    if match:
        return match.group(1), int(match.group(2))
    if leader.poll() is None:
        leader.terminate()
    try:
        remaining, stderr = leader.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        leader.kill()
        remaining, stderr = leader.communicate()
    raise RuntimeError(
        'Concurrent test leader did not return a workflow ID and backend PID.\n'
        f'Leader exit status: {leader.returncode}; first stdout line: {line!r}\n'
        f'Additional stdout: {remaining.strip() or "(empty)"}\n'
        f'Leader stderr: {stderr.strip() or "(empty)"}'
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pg-bin', type=Path, help='Directory containing the local PostgreSQL binaries')
    parser.add_argument('--expected-version', default='17.12', help='Exact server version to test (default: 17.12)')
    parser.add_argument('--postgrest-bin', type=Path, help='Optional native PostgREST binary for a disposable HTTP timeout probe')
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
    migrations = checked_migrations(ROOT / 'supabase/migrations')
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
            broken.write_text(migrations[4].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regclass('public.commerce_items') is not null then raise exception 'failed commerce migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[4]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/commerce_import.sql'))
            print('PASS commerce_import.sql: atomic import, authorization, isolation and rollback')
            broken.write_text(migrations[5].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_commerce_analytics(uuid,text,date,date,text,uuid)') is not null
              then raise exception 'failed analytics migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[5]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/commerce_analytics.sql'))
            print('PASS commerce_analytics.sql: calculations, audit and isolation')
            broken.write_text(migrations[6].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_commerce_run(uuid,uuid,text,text,date,text,jsonb,uuid)') is not null
              then raise exception 'failed commerce workflow migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[6]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/commerce_workflows.sql'))
            print('PASS commerce_workflows.sql: approval execution, replay, failure and isolation')
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/commerce_security.sql'))
            print('PASS commerce_security.sql: same-workspace redaction and audit failure rollback')
            broken.write_text(migrations[7].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_commerce_reconcile(uuid,uuid,text,uuid)') is not null
              then raise exception 'failed reconciliation migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[7]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/commerce_reconciliation.sql'))
            print('PASS commerce_reconciliation.sql: actor, workspace, permission and opaque-key isolation')
            broken.write_text(migrations[8].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regclass('public.generic_datasets') is not null
              then raise exception 'failed generic migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[8]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_datasets.sql'))
            print('PASS generic_datasets.sql: persistence, replay and isolation')
            broken.write_text(migrations[9].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_generic_profile(uuid,uuid,uuid)') is not null
              then raise exception 'failed profile migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[9]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_profile.sql'))
            print('PASS generic_profile.sql: numeric aggregates and workspace isolation')
            broken.write_text(migrations[10].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_generic_group_totals(uuid,uuid,integer,integer,uuid)') is not null
              then raise exception 'failed grouped totals migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[10]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_group_totals.sql'))
            print('PASS generic_group_totals.sql: grouped amounts and workspace isolation')
            broken.write_text(migrations[11].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_generic_run(uuid,uuid,uuid,text,text,date,text,jsonb,uuid)') is not null
                 or exists (select 1 from information_schema.columns where table_schema='app_private'
                   and table_name='workflows' and column_name='generic_dataset_id')
              then raise exception 'failed generic workflow migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[11]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_workflows.sql'))
            print('PASS generic_workflows.sql: persistence, replay, failure and isolation')
            broken.write_text(migrations[12].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)') is not null
                 or exists (select 1 from information_schema.columns where table_schema='app_private'
                   and table_name='workflows' and column_name='generic_plan_version')
              then raise exception 'failed generic v2 migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[12]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_workflows_v2.sql'))
            print('PASS generic_workflows_v2.sql: timeout guard, approval flag, persistence, audit and isolation')
            broken.write_text(migrations[13].read_text() + '\nselect 1 / 0;\n')
            psql('migration_owner', '--single-transaction', '-f', str(broken), success=False)
            psql('synthetic_superuser', '-c', """do $$ begin
              if to_regprocedure('public.wi_generic_snapshot_v2(uuid,uuid,uuid,uuid)') is not null
              then raise exception 'failed advanced execution migration was not rolled back'; end if;
            end $$;""")
            psql('migration_owner', '--single-transaction', '-f', str(migrations[13]))
            psql('synthetic_superuser', '-f', str(ROOT / 'tests/db/generic_advanced_execution.sql'))
            print('PASS generic_advanced_execution.sql: snapshot, transactional persistence and isolation')
            for test in ('commerce_analytics.sql', 'commerce_workflows.sql'):
                psql('synthetic_superuser', '-f', str(ROOT / 'tests/db' / test))
                print(f'PASS {test} after migration 013', flush=True)
            timeout = psql('synthetic_superuser', '-c', "set statement_timeout='25ms'",
                           '-c', 'select pg_sleep(0.5)', success=False)
            if 'statement timeout' not in timeout.stderr:
                raise RuntimeError('Database statement timeout did not cancel the synthetic query: ' + timeout.stderr)
            print('PASS database statement timeout cancels a separately submitted statement')
            # A guard that reads a timeout cannot prove that the running statement was armed.
            psql('synthetic_superuser', '-c', "select set_config('statement_timeout','100ms',true), pg_sleep(0.3)")
            print('PASS timeout caveat: setting it inside a running statement does not cancel that statement')
            psql('synthetic_superuser', '-c', """
              insert into auth.users(id) values ('71000000-0000-4000-8000-000000000001');
              set role service_role;
              select public.wi_commerce_confirm('71000000-0000-4000-8000-000000000001',
                public.wi_commerce_preview('71000000-0000-4000-8000-000000000001', 'Concurrency', 'USD', '{}',
                  '[{"order_id":"A","order_date":"2026-11-30","customer_name":"Ava","product_name":"Widget","region":"West","quantity":"1","unit_price":"5"}]'),
                gen_random_uuid());
            """)
            concurrent_workspace = psql('synthetic_superuser', '-qAt', '-c', "select workspace_id from public.workspace_owners where user_id='71000000-0000-4000-8000-000000000001'").stdout.strip()
            if not re.fullmatch(r'[0-9a-f-]{36}', concurrent_workspace):
                raise RuntimeError('Concurrent fixture workspace is invalid.')
            base = concurrent_psql_base(bin_dir, root)
            statement = """select (public.wi_commerce_run('71000000-0000-4000-8000-000000000001',
              '""" + concurrent_workspace + """'::uuid,repeat('f',64),'Concurrent','2026-11-30','demo','[{"operation":"revenue_summary"}]',gen_random_uuid())->>'workflowId') || '|' || pg_backend_pid()::text;"""
            leader = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
            follower = None
            try:
                assert leader.stdin is not None and leader.stdout is not None
                leader.stdin.write(service_role_sql('begin;\n' + statement + '\n'))
                leader.stdin.flush()
                first_id, leader_pid = read_concurrent_leader(leader)
                follower = subprocess.Popen(base + ['-c', service_role_sql(statement)], cwd=ROOT,
                    env={**environment, 'PGAPPNAME': 'wi_concurrent_follower'}, text=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    waiting = psql('synthetic_superuser', '-qAt', '-c', """select exists (
                      select 1 from pg_stat_activity where application_name='wi_concurrent_follower'
                      and wait_event_type='Lock' and """ + str(leader_pid) + """ = any(pg_blocking_pids(pid)))""").stdout.strip()
                    if waiting == 't':
                        break
                    if follower.poll() is not None:
                        follower_out, follower_err = follower.communicate()
                        raise RuntimeError('Concurrent test follower completed before blocking.\n'
                                           f'Follower exit status: {follower.returncode}\n'
                                           f'Follower stdout: {follower_out.strip() or "(empty)"}\n'
                                           f'Follower stderr: {follower_err.strip() or "(empty)"}')
                    time.sleep(0.05)
                else:
                    raise RuntimeError('Concurrent test follower did not wait for the first transaction.')
                leader.stdin.write('commit;\n\\q\n')
                leader.stdin.flush()
                leader_out, leader_err = leader.communicate(timeout=15)
                follower_out, follower_err = follower.communicate(timeout=15)
                follower_match = _LEADER_OUTPUT.fullmatch(follower_out.strip())
                if (leader.returncode or follower.returncode or not follower_match
                    or follower_match.group(1) != first_id or int(follower_match.group(2)) == leader_pid):
                    raise RuntimeError('Concurrent replay failed:\n' + leader_out + leader_err + follower_out + follower_err)
                counts = psql('synthetic_superuser', '-qAt', '-c', """select count(*) from app_private.workflows
                  where actor_id='71000000-0000-4000-8000-000000000001' and action_id='commerce.analytics' and status='succeeded'""").stdout.strip()
                if counts != '1':
                    raise RuntimeError('Concurrent requests did not produce exactly one successful workflow.')
                print('PASS concurrent identical approvals: blocked replay and one successful workflow', flush=True)
            finally:
                for process in (leader, follower):
                    if process is not None and process.poll() is None:
                        process.kill()
                        process.wait()
            generic_dataset = psql('synthetic_superuser', '-qAt', '-c', service_role_sql("""
              select public.wi_generic_confirm('71000000-0000-4000-8000-000000000001',
                public.wi_generic_preview('71000000-0000-4000-8000-000000000001', 'Concurrent generic',
                  '[{"name":"Sales","type":"integer","missing":0}]', '[["10"],["20"]]', 0, repeat('b',64)),
                gen_random_uuid());
            """)).stdout.strip()
            if not re.fullmatch(r'[0-9a-f-]{36}', generic_dataset):
                raise RuntimeError('Generic concurrency fixture dataset is invalid.')
            generic_statement = """select (r->>'workflowId') || '|' || pg_backend_pid()::text from
              (select public.wi_generic_run('71000000-0000-4000-8000-000000000001',
                '""" + concurrent_workspace + """'::uuid,'""" + generic_dataset + """'::uuid,
                repeat('a',64),'Concurrent generic','2026-11-30','demo',
                '[{"operation":"metric","metric":"sum","columnIndex":0}]',gen_random_uuid()) r) q
              where r->>'status'='succeeded';"""
            leader = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
            follower = None
            try:
                assert leader.stdin is not None
                leader.stdin.write(service_role_sql('begin;\n' + generic_statement + '\n'))
                leader.stdin.flush()
                first_id, leader_pid = read_concurrent_leader(leader)
                follower = subprocess.Popen(base + ['-c', service_role_sql(generic_statement)], cwd=ROOT,
                    env={**environment, 'PGAPPNAME': 'wi_generic_concurrent_follower'}, text=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    waiting = psql('synthetic_superuser', '-qAt', '-c', """select exists (
                      select 1 from pg_stat_activity where application_name='wi_generic_concurrent_follower'
                      and wait_event_type='Lock' and """ + str(leader_pid) + """ = any(pg_blocking_pids(pid)))""").stdout.strip()
                    if waiting == 't':
                        break
                    if follower.poll() is not None:
                        out, err = follower.communicate()
                        raise RuntimeError(f'Generic follower completed before blocking: {out}\n{err}')
                    time.sleep(0.05)
                else:
                    raise RuntimeError('Generic follower did not wait for the first transaction.')
                leader.stdin.write('commit;\n\\q\n')
                leader.stdin.flush()
                leader_out, leader_err = leader.communicate(timeout=15)
                follower_out, follower_err = follower.communicate(timeout=15)
                replay = _LEADER_OUTPUT.fullmatch(follower_out.strip())
                if leader.returncode or follower.returncode or not replay or replay.group(1) != first_id or int(replay.group(2)) == leader_pid:
                    raise RuntimeError('Concurrent generic replay failed:\n' + leader_out + leader_err + follower_out + follower_err)
                counts = psql('synthetic_superuser', '-qAt', '-c', f"""select count(*) from app_private.workflows
                  where actor_id='71000000-0000-4000-8000-000000000001' and generic_dataset_id='{generic_dataset}'
                    and action_id='generic.analytics' and status='succeeded' and generic_results->0->>'value'='30'""").stdout.strip()
                if counts != '1':
                    raise RuntimeError('Generic concurrent requests did not produce one correct successful workflow.')
                print('PASS concurrent generic approvals: blocked replay and one correct workflow', flush=True)
            finally:
                for process in (leader, follower):
                    if process is not None and process.poll() is None:
                        process.kill()
                        process.wait()
            v2_statement = """select (r->>'workflowId') || '|' || pg_backend_pid()::text from
              (select public.wi_generic_run_v2('71000000-0000-4000-8000-000000000001',
                '""" + concurrent_workspace + """'::uuid,'""" + generic_dataset + """'::uuid,
                repeat('c',64),'Concurrent v2','2026-11-30','demo',
                '{"version":2,"steps":[{"id":"s","kind":"aggregate","where":null,"groupBy":[],"metrics":[{"id":"n","op":"count_rows","where":null}]}]}',true,gen_random_uuid()) r) q
              where r->>'status'='succeeded';"""
            if args.postgrest_bin:
                from postgrest_timeout_probe import run_postgrest_timeout_probe
                run_postgrest_timeout_probe(args.postgrest_bin, root, environment, psql, concurrent_workspace, generic_dataset)
            else:
                print('NOT RUN PostgREST HTTP timeout probe: supply --postgrest-bin', flush=True)
            # A test-only audit trigger makes the RPC wait after creating its workflow.
            # A separately configured statement timeout must roll the whole call back.
            psql('synthetic_superuser', '-c', """
              create function app_private.test_v2_timeout() returns trigger language plpgsql as $$
              begin
                if new.event_type='generic.v2.workflow.approved'
                   and current_setting('test.v2_timeout',true)='on' then perform pg_sleep(2); end if;
                return new;
              end $$;
              create trigger test_v2_timeout before insert on app_private.audit_events
                for each row execute function app_private.test_v2_timeout();
            """)
            cancelled = psql('synthetic_superuser', '-v', 'VERBOSITY=verbose',
                '-c', 'set role service_role', '-c', "set statement_timeout='100ms'",
                '-c', "set test.v2_timeout='on'",
                '-c', v2_statement.replace("repeat('c',64)", "repeat('e',64)").replace(
                    'true,gen_random_uuid()', "true,'95000000-0000-4000-8000-000000000001'::uuid"), success=False)
            if '57014' not in cancelled.stderr or 'statement timeout' not in cancelled.stderr:
                raise RuntimeError('V2 RPC did not fail with statement timeout SQLSTATE 57014: ' + cancelled.stderr)
            psql('synthetic_superuser', '-c', """do $$ begin
              if exists (select 1 from app_private.workflows where key_hash=repeat('e',64))
                 or exists (select 1 from app_private.audit_events
                   where correlation_id='95000000-0000-4000-8000-000000000001')
              then raise exception 'timed-out v2 call left persisted records'; end if;
            end $$;
            drop trigger test_v2_timeout on app_private.audit_events;
            drop function app_private.test_v2_timeout();""")
            print('PASS v2 statement timeout: SQLSTATE 57014 and transactional rollback', flush=True)
            leader = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
            follower = None
            try:
                assert leader.stdin is not None
                leader.stdin.write(service_role_sql("set statement_timeout='15s';\nbegin;\n" + v2_statement + '\n'))
                leader.stdin.flush()
                first_id, leader_pid = read_concurrent_leader(leader)
                follower = subprocess.Popen(base, cwd=ROOT, env={**environment, 'PGAPPNAME': 'wi_v2_follower'},
                    text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
                assert follower.stdin is not None
                follower.stdin.write(service_role_sql("set statement_timeout='15s';\n" + v2_statement + '\n\\q\n'))
                follower.stdin.flush()
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    waiting = psql('synthetic_superuser', '-qAt', '-c', """select exists (
                      select 1 from pg_stat_activity where application_name='wi_v2_follower'
                      and wait_event_type='Lock' and """ + str(leader_pid) + """ = any(pg_blocking_pids(pid)))""").stdout.strip()
                    if waiting == 't':
                        break
                    if follower.poll() is not None:
                        out, err = follower.communicate()
                        raise RuntimeError(f'V2 follower completed before blocking: {out}\n{err}')
                    time.sleep(0.05)
                else:
                    raise RuntimeError('V2 follower did not wait for the first transaction.')
                leader.stdin.write('commit;\n\\q\n')
                leader.stdin.flush()
                leader_out, leader_err = leader.communicate(timeout=15)
                follower_out, follower_err = follower.communicate(timeout=15)
                replay = _LEADER_OUTPUT.fullmatch(follower_out.strip())
                if leader.returncode or follower.returncode or not replay or replay.group(1) != first_id or int(replay.group(2)) == leader_pid:
                    raise RuntimeError('Concurrent v2 replay failed:\n' + leader_out + leader_err + follower_out + follower_err)
                count = psql('synthetic_superuser', '-qAt', '-c', f"""select count(*) from app_private.workflows
                  where actor_id='71000000-0000-4000-8000-000000000001' and key_hash=repeat('c',64)
                    and generic_plan_version=2 and status='succeeded'
                    and generic_results#>>'{{steps,0,rows,0,values,n}}'='2'""").stdout.strip()
                if count != '1':
                    raise RuntimeError('Concurrent v2 requests did not produce one correct workflow.')
                print('PASS concurrent v2 approvals: blocked replay and one correct workflow', flush=True)
            finally:
                for process in (leader, follower):
                    if process is not None and process.poll() is None:
                        process.kill()
                        process.wait()
            actor = '71000000-0000-4000-8000-000000000001'
            for field in ('membership', 'intent.execute.read', 'orders.read', 'customers.read'):
                if field == 'membership':
                    revoke = f"update public.workspace_memberships set status='revoked' where workspace_id='{concurrent_workspace}' and user_id='{actor}';"
                    restore = f"update public.workspace_memberships set status='active' where workspace_id='{concurrent_workspace}' and user_id='{actor}';"
                else:
                    revoke = f"delete from public.workspace_permissions where workspace_id='{concurrent_workspace}' and user_id='{actor}' and permission='{field}';"
                    restore = f"insert into public.workspace_permissions(workspace_id,user_id,permission) values ('{concurrent_workspace}','{actor}','{field}');"
                # Exercise both lock orderings; each process has an independent backend.
                for execution_first in (True, False):
                    leader = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
                    follower = None
                    try:
                        assert leader.stdin is not None
                        if execution_first:
                            leader.stdin.write(service_role_sql('begin;\n' + statement + '\n'))
                        else:
                            leader.stdin.write('begin;\n' + revoke + "\nselect '00000000-0000-4000-8000-000000000001|' || pg_backend_pid()::text;\n")
                        leader.stdin.flush()
                        _, leader_pid = read_concurrent_leader(leader)
                        follower_sql = revoke if execution_first else service_role_sql(statement)
                        follower = subprocess.Popen(base + ['-c', follower_sql], cwd=ROOT,
                            env={**environment, 'PGAPPNAME': 'wi_revocation_follower'}, text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                        deadline = time.monotonic() + 15
                        while time.monotonic() < deadline:
                            waiting = psql('synthetic_superuser', '-qAt', '-c', """select exists (
                              select 1 from pg_stat_activity where application_name='wi_revocation_follower'
                              and wait_event_type='Lock' and """ + str(leader_pid) + """ = any(pg_blocking_pids(pid)))""").stdout.strip()
                            if waiting == 't':
                                break
                            if follower.poll() is not None:
                                out, err = follower.communicate()
                                raise RuntimeError(f'{field}: revocation race did not block: {out}\n{err}')
                            time.sleep(0.05)
                        else:
                            raise RuntimeError(f'{field}: revocation race timed out waiting for lock.')
                        leader.stdin.write('commit;\n\\q\n')
                        leader.stdin.flush()
                        out, err = leader.communicate(timeout=15)
                        follower_out, follower_err = follower.communicate(timeout=15)
                        if leader.returncode or (execution_first and follower.returncode) or (
                            not execution_first and (follower.returncode == 0 or 'FORBIDDEN' not in follower_err)):
                            raise RuntimeError(f'{field}: revocation race returned unexpected result:\n{out}{err}{follower_out}{follower_err}')
                        denied = psql('synthetic_superuser', '-c', service_role_sql(statement), success=False)
                        if 'FORBIDDEN' not in denied.stderr:
                            raise RuntimeError(f'{field}: subsequent execution did not fail with FORBIDDEN.')
                    finally:
                        for process in (leader, follower):
                            if process is not None and process.poll() is None:
                                process.kill()
                                process.wait()
                    psql('synthetic_superuser', '-c', restore)
                print(f'PASS concurrent revocation in both orders: {field}', flush=True)
            for field in ('membership', 'intent.execute.read'):
                if field == 'membership':
                    revoke = f"update public.workspace_memberships set status='revoked' where workspace_id='{concurrent_workspace}' and user_id='{actor}';"
                    restore = f"update public.workspace_memberships set status='active' where workspace_id='{concurrent_workspace}' and user_id='{actor}';"
                else:
                    revoke = f"delete from public.workspace_permissions where workspace_id='{concurrent_workspace}' and user_id='{actor}' and permission='{field}';"
                    restore = f"insert into public.workspace_permissions(workspace_id,user_id,permission) values ('{concurrent_workspace}','{actor}','{field}');"
                for execution_first in (True, False):
                    leader = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
                    follower = None
                    try:
                        assert leader.stdin is not None
                        if execution_first:
                            leader.stdin.write(service_role_sql("set statement_timeout='15s';\nbegin;\n" + v2_statement + '\n'))
                        else:
                            leader.stdin.write('begin;\n' + revoke + "\nselect '00000000-0000-4000-8000-000000000001|' || pg_backend_pid()::text;\n")
                        leader.stdin.flush()
                        _, leader_pid = read_concurrent_leader(leader)
                        follower = subprocess.Popen(base, cwd=ROOT,
                            env={**environment, 'PGAPPNAME': 'wi_v2_revocation_follower'}, text=True,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
                        assert follower.stdin is not None
                        follower_sql = revoke if execution_first else service_role_sql("set statement_timeout='15s';\n" + v2_statement)
                        follower.stdin.write(follower_sql + '\n\\q\n')
                        follower.stdin.flush()
                        deadline = time.monotonic() + 10
                        while time.monotonic() < deadline:
                            waiting = psql('synthetic_superuser', '-qAt', '-c', """select exists (
                              select 1 from pg_stat_activity where application_name='wi_v2_revocation_follower'
                              and wait_event_type='Lock' and """ + str(leader_pid) + """ = any(pg_blocking_pids(pid)))""").stdout.strip()
                            if waiting == 't':
                                break
                            if follower.poll() is not None:
                                out, err = follower.communicate()
                                raise RuntimeError(f'V2 {field}: follower did not block: {out}\n{err}')
                            time.sleep(0.05)
                        else:
                            raise RuntimeError(f'V2 {field}: follower did not wait for the first transaction.')
                        leader.stdin.write('commit;\n\\q\n')
                        leader.stdin.flush()
                        out, err = leader.communicate(timeout=15)
                        follower_out, follower_err = follower.communicate(timeout=15)
                        if leader.returncode or (execution_first and follower.returncode) or (
                            not execution_first and (follower.returncode == 0 or 'FORBIDDEN' not in follower_err)):
                            raise RuntimeError(f'V2 {field}: unexpected race result:\n{out}{err}{follower_out}{follower_err}')
                        denied = psql('synthetic_superuser', '-c', 'set role service_role',
                                      '-c', "set statement_timeout='15s'", '-c', v2_statement, success=False)
                        if 'FORBIDDEN' not in denied.stderr:
                            raise RuntimeError(f'V2 {field}: subsequent approval was not denied.')
                    finally:
                        for process in (leader, follower):
                            if process is not None and process.poll() is None:
                                process.kill()
                                process.wait()
                    psql('synthetic_superuser', '-c', restore)
                print(f'PASS concurrent v2 approval and revocation in both orders: {field}', flush=True)
            # A lost response must reconcile to the same committed key; a rolled-back
            # transaction must not leave a workflow behind when that key is retried.
            for disposition, digit in (('commit', '8'), ('rollback', '9')):
                recovery_statement = statement.replace("repeat('f',64)", f"repeat('{digit}',64)")
                process = subprocess.Popen(base, cwd=ROOT, env=environment, text=True, stdin=subprocess.PIPE,
                                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1)
                try:
                    assert process.stdin is not None
                    process.stdin.write(service_role_sql('begin;\n' + recovery_statement + '\n'))
                    process.stdin.flush()
                    original_id, _ = read_concurrent_leader(process)
                    process.stdin.write(disposition + ';\n\\q\n')
                    process.stdin.flush()
                    out, err = process.communicate(timeout=15)
                    if process.returncode:
                        raise RuntimeError(f'{disposition} recovery fixture failed: {out}\n{err}')
                    retry = psql('synthetic_superuser', '-qAt', '-c', service_role_sql(recovery_statement))
                    replay = _LEADER_OUTPUT.fullmatch(retry.stdout.strip())
                    if not replay or ((replay.group(1) == original_id) != (disposition == 'commit')):
                        raise RuntimeError(f'{disposition} did not produce the expected retry identity.')
                    count = psql('synthetic_superuser', '-qAt', '-c', f"""select count(*) from app_private.workflows
                      where workspace_id='{concurrent_workspace}' and actor_id='{actor}' and key_hash=repeat('{digit}',64)
                      and status='succeeded'""").stdout.strip()
                    if count != '1':
                        raise RuntimeError(f'{disposition} recovery did not produce exactly one workflow.')
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.wait()
                print(f'PASS retry after {disposition}: one persisted workflow', flush=True)
            print('PASS all fourteen migrations under a non-superuser migration role')
        finally:
            if started:
                run([str(bin_dir / 'pg_ctl'), '-D', str(data), '-m', 'immediate', '-w', 'stop'])


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError) as error:
        raise SystemExit(str(error))
