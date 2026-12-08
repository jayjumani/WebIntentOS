"""DRAFT: run only on a disposable local PostgreSQL 17.12 cluster.

No environment file or network connection is used. This prototype has not been
executed on PostgreSQL 17.12; review the SQL and expected outcomes before use.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
USER_A = '10000000-0000-0000-0000-000000000001'
USER_B = '10000000-0000-0000-0000-000000000002'
IMPORT_A = '20000000-0000-0000-0000-000000000001'
IMPORT_B = '20000000-0000-0000-0000-000000000002'
IMPORT_A2 = '20000000-0000-0000-0000-000000000003'


class DisposableDirectory:
    """Keep the unique disposable cluster if shutdown or log preservation fails."""

    def __init__(self) -> None:
        self.path = Path(tempfile.mkdtemp(prefix='wi-p1b-prototype-', dir='/private/tmp'))
        self.safe_to_remove = False

    def __enter__(self) -> str:
        return str(self.path)

    def __exit__(self, *_args: object) -> None:
        if self.safe_to_remove:
            shutil.rmtree(self.path)
            print('CLEANUP: removed the uniquely created disposable directory', flush=True)
        else:
            print(f'CLEANUP BLOCKED: preserve and inspect disposable directory {self.path}', flush=True)


class Transcript:
    def __init__(self, stream, log) -> None:
        self.stream = stream
        self.log = log

    def write(self, text: str) -> int:
        self.log.write(text)
        self.log.flush()
        return self.stream.write(text)

    def flush(self) -> None:
        self.log.flush()
        self.stream.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pg-bin', required=True, type=Path, help='PostgreSQL 17.12 binary directory')
    args = parser.parse_args()
    bin_dir = args.pg_bin.resolve(strict=True)
    for executable in ('postgres', 'initdb', 'pg_ctl', 'psql'):
        binary = bin_dir / executable
        result = subprocess.run([str(binary), '--version'], capture_output=True, text=True, check=True)
        if not re.search(r'\(PostgreSQL\)\s+17\.12(?:\s|$)', result.stdout):
            raise RuntimeError(f'{executable} is not PostgreSQL 17.12; refusing to start.')

    results_root = HERE / 'results'
    results_root.mkdir(exist_ok=True)
    results = Path(tempfile.mkdtemp(prefix='run-', dir=results_root))
    log = (results / 'transcript.log').open('w', encoding='utf-8', buffering=1)
    sys.stdout = Transcript(sys.__stdout__, log)
    sys.stderr = Transcript(sys.__stderr__, log)
    print(f'RESULTS: {results}', flush=True)
    disposable = DisposableDirectory()
    with disposable as temp:
        root = Path(temp)
        data = root / 'data'
        env = {'PATH': f'{bin_dir}:/usr/bin:/bin', 'LC_ALL': 'C', 'PGCONNECT_TIMEOUT': '5'}
        port = '55439'  # Unique socket directory; TCP listening is disabled.

        def command(argv: list[str], *, input_text: str | None = None, app: str = 'wi-proto') -> subprocess.CompletedProcess[str]:
            return subprocess.run(argv, input=input_text, cwd=ROOT, env={**env, 'PGAPPNAME': app},
                                  text=True, capture_output=True, timeout=30)

        def psql(sql: str, *, app: str = 'wi-proto', success: bool = True,
                 login: str = 'synthetic_superuser') -> subprocess.CompletedProcess[str]:
            result = command([str(bin_dir / 'psql'), '-X', '-q', '-A', '-t', '-h', str(root), '-p', port,
                              '-U', login, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
                              '-v', 'VERBOSITY=verbose', '-c', sql], app=app)
            if (result.returncode == 0) != success:
                raise RuntimeError(f'{app}: unexpected PostgreSQL result\n{result.stdout}{result.stderr}')
            return result

        def file_sql(path: Path, role: str = 'synthetic_superuser') -> None:
            result = command([str(bin_dir / 'psql'), '-X', '-h', str(root), '-p', port, '-U', role,
                              '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', str(path)])
            if result.returncode:
                raise RuntimeError(f'{path.name}: failed\n{result.stdout}{result.stderr}')

        def background(app: str) -> subprocess.Popen[str]:
            return subprocess.Popen([str(bin_dir / 'psql'), '-X', '-q', '-A', '-t', '-h', str(root), '-p', port,
                                     '-U', 'synthetic_superuser', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
                                     '-v', 'VERBOSITY=verbose', '-f', '-'], cwd=ROOT,
                                    env={**env, 'PGAPPNAME': app}, stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

        def launch(sql: str, app: str) -> subprocess.Popen[str]:
            proc = background(app)
            assert proc.stdin is not None
            proc.stdin.write(sql)
            proc.stdin.close()
            proc.stdin = None
            return proc

        def wait_event(app: str, condition: str) -> None:
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                result = psql("select count(*) from pg_catalog.pg_stat_activity where application_name = '"
                              + app + "' and " + condition).stdout.strip()
                if result == '1':
                    return
                time.sleep(0.05)
            raise RuntimeError(f'{app}: expected wait state was not observed')

        def expect_error(sql: str, code: str, label: str, *, login: str = 'synthetic_superuser') -> None:
            result = psql(sql, success=False, login=login)
            if f'{code}:' not in result.stderr:
                raise RuntimeError(f'{label}: expected SQLSTATE {code}, got {result.stderr}')
            print(f'PASS {label}: SQLSTATE {code}', flush=True)

        def execute(argv: list[str]) -> None:
            result = command(argv)
            if result.returncode:
                raise RuntimeError(result.stdout + result.stderr)

        started = False
        try:
            execute([str(bin_dir / 'initdb'), '-D', str(data), '--no-clean', '--no-locale', '--encoding=UTF8',
                     '--auth=trust', '-U', 'synthetic_superuser'])
            execute([str(bin_dir / 'pg_ctl'), '-D', str(data), '-l', str(root / 'server.log'),
                     '-o', f"-c listen_addresses='' -c unix_socket_directories='{root}' -p {port}", '-w', 'start'])
            started = True
            version = psql('show server_version_num').stdout.strip()
            if version != '170012':
                raise RuntimeError(f'Server version {version} is not 170012')
            print('SERVER 17.12:', psql("show block_size; show server_encoding; select datcollate from pg_database where datname = current_database()").stdout.strip(), flush=True)
            file_sql(ROOT / 'tests/db/auth_fixture.sql')
            psql("alter role service_role bypassrls; create role migration_owner login createrole bypassrls; "
                 "grant authenticated to migration_owner with admin option; "
                 "alter database postgres owner to migration_owner; grant usage on schema auth to migration_owner; "
                 "grant references on auth.users to migration_owner; grant trigger on auth.users to migration_owner")
            migrations = sorted((ROOT / 'supabase/migrations').glob('*.sql'))
            if len(migrations) != 4:
                raise RuntimeError('Expected exactly migrations 001–004; refusing to continue')
            for migration in migrations:
                file_sql(migration, 'migration_owner')
            file_sql(HERE / 'setup.sql')
            ws_a = psql(f"select workspace_id from public.workspace_owners where user_id='{USER_A}'").stdout.strip()
            ws_b = psql(f"select workspace_id from public.workspace_owners where user_id='{USER_B}'").stdout.strip()
            if not re.fullmatch(r'[0-9a-f-]{36}', ws_a) or not re.fullmatch(r'[0-9a-f-]{36}', ws_b):
                raise RuntimeError('Synthetic workspace lookup failed')
            psql(f"insert into app_private.wi_proto_imports values ('{IMPORT_A2}','{ws_a}','{USER_A}')")
            print('CATALOG:', psql("select c.relname, i.relname, pg_get_indexdef(i.oid) "
                  "from pg_index x join pg_class i on i.oid=x.indexrelid join pg_class c on c.oid=x.indrelid "
                  "where c.oid in ('public.customers'::regclass,'public.orders'::regclass,'public.payments'::regclass) "
                  "order by c.relname, i.relname").stdout.strip(), flush=True)
            print('COLLATION:', psql("select c.relname,a.attname,coalesce(coll.collname,'default'), "
                  "coalesce(coll.collisdeterministic,true) from pg_class c join pg_attribute a on a.attrelid=c.oid "
                  "left join pg_collation coll on coll.oid=a.attcollation where c.oid in "
                  "('public.customers'::regclass,'public.orders'::regclass,'public.payments'::regclass) "
                  "and a.attname in ('customer_id','order_id','payment_id') order by 1,2").stdout.strip(), flush=True)

            role_check = psql("select bool_and(not rolcanlogin and not rolbypassrls) from pg_roles "
                              "where rolname in ('wi_proto_executor','wi_proto_locker')").stdout.strip()
            if role_check != 't':
                raise RuntimeError('Prototype roles are not NOLOGIN and NOBYPASSRLS')
            owner_check = psql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
                               "where (n.nspname,p.proname,pg_get_userbyid(p.proowner)) in "
                               "(('public','wi_proto_promote','wi_proto_executor'), "
                               "('app_private','wi_proto_lock_memberships','wi_proto_locker'), "
                               "('app_private','wi_proto_lock_authorization','wi_proto_locker')) "
                               "and p.prosecdef and exists (select 1 from unnest(p.proconfig) setting "
                               "where setting in ('search_path=', 'search_path=\"\"'))").stdout.strip()
            if owner_check != '3':
                raise RuntimeError('Expected function ownership, SECURITY DEFINER or search_path missing')
            print('PASS prototype role attributes and function ownership/definer settings', flush=True)

            for role in ('anon', 'authenticated'):
                expect_error(f"set role {role}; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}')",
                             '42501', f'{role} RPC denial')
            expect_error("set role anon; select * from public.workspace_memberships", '42501', 'anon membership read')
            expect_error("set role service_role; update public.workspace_memberships set status='revoked'", '42501', 'service membership update')
            expect_error("set role service_role; delete from public.workspace_permissions", '42501', 'service grants deletion')
            expect_error("set role service_role; set role wi_proto_locker", '42501', 'service cannot assume locker',
                         login='wi_proto_service_login')
            expect_error("set role wi_proto_executor; delete from public.workspace_permissions", '42501', 'executor grants deletion')
            expect_error(f"set role wi_proto_locker; select set_config('request.jwt.claim.sub','{USER_A}',false); "
                         f"update public.workspace_memberships set role='viewer' where user_id='{USER_A}'", '42501', 'locker update denied')
            expect_error(f"set role wi_proto_locker; select set_config('request.jwt.claim.sub','{USER_A}',false); "
                         f"update public.workspace_permissions set permission=permission where user_id='{USER_A}'", '42501', 'locker grant update denied')
            expect_error("set role wi_proto_locker; delete from public.workspace_permissions", '42501', 'locker delete denied')
            visible = psql(f"set role authenticated; select set_config('request.jwt.claim.sub','{USER_A}',false); "
                           "select count(*) from public.workspace_memberships").stdout.strip().splitlines()[-1]
            if visible != '1':
                raise RuntimeError('Authenticated membership visibility was not restricted to the synthetic actor')
            print('PASS authenticated membership isolation', flush=True)
            expect_error(f"set role service_role; select public.wi_proto_promote('{USER_B}','{ws_a}','{IMPORT_A}')",
                         'P0001', 'forged actor/workspace rejected')
            psql(f"set role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}')")
            print('OBSERVED SECURITY LIMITATION: service can assert a matching actor UUID; caller identity is not proven by the RPC', flush=True)
            psql(f"delete from public.customers where workspace_id='{ws_a}'")
            psql(f"update public.workspace_memberships set status='revoked' where workspace_id='{ws_a}' and user_id='{USER_A}'")
            expect_error(f"set role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}')",
                         'P0001', 'membership revoked first')
            psql(f"update public.workspace_memberships set status='active' where workspace_id='{ws_a}' and user_id='{USER_A}'")
            psql(f"delete from public.workspace_permissions where workspace_id='{ws_a}' and user_id='{USER_A}' and permission='orders.read'")
            expect_error(f"set role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}')",
                         'P0001', 'permission revoked first')
            psql(f"insert into public.workspace_permissions values ('{ws_a}','{USER_A}','orders.read')")

            def reset_workspace() -> None:
                psql(f"delete from public.payments where workspace_id='{ws_a}'; delete from public.orders where workspace_id='{ws_a}'; "
                     f"delete from public.customers where workspace_id='{ws_a}'; delete from app_private.import_runs where workspace_id='{ws_a}'")

            def race(label: str, second_sql: str, *, second_ok: bool = True) -> None:
                reset_workspace()
                first = launch(f"begin; set local role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}'); "
                               "reset role; select pg_sleep(4); commit;", 'wi-first')
                try:
                    wait_event('wi-first', "wait_event = 'PgSleep'")
                    second = launch(second_sql, 'wi-second')
                    try:
                        wait_event('wi-second', "wait_event_type = 'Lock'")
                        out1, err1 = first.communicate(timeout=10)
                        out2, err2 = second.communicate(timeout=10)
                        if first.returncode or (second.returncode == 0) != second_ok:
                            raise RuntimeError(f'{label}: unexpected result: {out1}{err1}{out2}{err2}')
                        if not second_ok and 'P0001:' not in err2:
                            raise RuntimeError(f'{label}: wrong SQLSTATE: {err2}')
                        print(f'PASS {label}: concurrent lock wait observed', flush=True)
                    finally:
                        if second.poll() is None:
                            second.kill(); second.communicate()
                finally:
                    if first.poll() is None:
                        first.kill(); first.communicate()

            race('membership revocation waits', f"update public.workspace_memberships set status='revoked' where workspace_id='{ws_a}' and user_id='{USER_A}';")
            psql(f"update public.workspace_memberships set status='active' where workspace_id='{ws_a}' and user_id='{USER_A}'")
            race('permission revocation waits', f"delete from public.workspace_permissions where workspace_id='{ws_a}' and user_id='{USER_A}' and permission='orders.read';")
            psql(f"insert into public.workspace_permissions values ('{ws_a}','{USER_A}','orders.read')")
            race('second active membership waits', f"insert into public.workspace_memberships values ('{ws_b}','{USER_A}','analyst','active',now());")
            psql(f"delete from public.workspace_memberships where workspace_id='{ws_b}' and user_id='{USER_A}'")
            race('competing browser promotions', f"set role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A2}');", second_ok=False)
            race('onboarding waits without deadlock', "insert into auth.users(id) values ('10000000-0000-0000-0000-000000000003');")

            # Use the actual administrator SQL generator, with synthetic empty source files.
            spec = importlib.util.spec_from_file_location('wi_admin_import', ROOT / 'scripts/import-dataset.py')
            assert spec and spec.loader
            admin = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(admin)
            admin_sql = admin.build_sql(ws_a, '30000000-0000-0000-0000-000000000001', 'a' * 64, {}, [], [])
            race('browser before administrator import', admin_sql, second_ok=False)
            reset_workspace()
            admin_first = launch(admin_sql.replace('commit;', 'select pg_sleep(4);\ncommit;'), 'wi-admin-first')
            try:
                wait_event('wi-admin-first', "wait_event = 'PgSleep'")
                browser = launch(f"set role service_role; select public.wi_proto_promote('{USER_A}','{ws_a}','{IMPORT_A}');", 'wi-browser-second')
                try:
                    wait_event('wi-browser-second', "wait_event_type = 'Lock'")
                    out1, err1 = admin_first.communicate(timeout=10)
                    out2, err2 = browser.communicate(timeout=10)
                    if admin_first.returncode or browser.returncode == 0 or 'P0001:' not in err2:
                        raise RuntimeError(f'admin-first race failed: {out1}{err1}{out2}{err2}')
                    print('PASS administrator before browser: concurrent lock wait observed', flush=True)
                finally:
                    if browser.poll() is None:
                        browser.kill(); browser.communicate()
            finally:
                if admin_first.poll() is None:
                    admin_first.kill(); admin_first.communicate()

            # Identifier checks use the actual business tables and indexes, not proposed v2 constraints.
            reset_workspace()
            value = ''.join(hashlib.sha256(str(i).encode()).hexdigest() for i in range(8))
            first_id, second_id = value[:511] + 'a', value[:511] + 'b'
            unicode_id = 'é' * 256
            psql(f"insert into public.customers values ('{ws_a}','{first_id}','Synthetic'), ('{ws_a}','{second_id}','Synthetic'); "
                 f"insert into public.orders values ('{ws_a}','{first_id}','2026-11-30','delivered',0,'USD','{first_id}'); "
                 f"insert into public.payments values ('{ws_a}','{unicode_id}','{first_id}','pending',0)")
            expect_error(f"insert into public.customers values ('{ws_a}','{first_id}','Duplicate')", '23505', 'duplicate 512-byte ID')
            expect_error(f"insert into public.payments values ('{ws_b}','other','{first_id}','pending',0)", '23503', 'cross-workspace reference')
            probe = command([str(bin_dir / 'psql'), '-X', '-q', '-A', '-t', '-h', str(root), '-p', port,
                             '-U', 'synthetic_superuser', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
                             '-v', 'VERBOSITY=verbose', '-c',
                             f"insert into public.customers values ('{ws_a}','{value}x','513 bytes')"])
            if probe.returncode == 0:
                print('OBSERVED: actual business index accepted 513 ASCII bytes; no v2 length guard exists', flush=True)
            else:
                code = re.search(r'ERROR:\s+([0-9A-Z]{5}):', probe.stderr)
                if not code:
                    raise RuntimeError('513-byte probe failed without a PostgreSQL SQLSTATE')
                print(f'OBSERVED: 513-byte index insertion failed with SQLSTATE {code.group(1)}', flush=True)
            print('OBSERVED: 512-byte ASCII and 512-byte UTF-8 identifiers inserted into actual business indexes', flush=True)
            print('WARNING: service-role actor parameter remains a trusted assertion, not cryptographic proof', flush=True)
            print('Prototype complete; hosted Supabase behavior was not tested.', flush=True)
        except BaseException:
            print('EXPERIMENT FAILED; traceback follows before cleanup:', flush=True)
            traceback.print_exc()
            raise
        finally:
            if started:
                execute([str(bin_dir / 'pg_ctl'), '-D', str(data), '-m', 'immediate', '-w', 'stop'])
            server_log = root / 'server.log'
            if server_log.is_file():
                shutil.copyfile(server_log, results / 'server.log')
            print('RESULTS: experiment output and available server log preserved before cleanup', flush=True)
            log.flush()
            os.fsync(log.fileno())
            disposable.safe_to_remove = True


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error))
