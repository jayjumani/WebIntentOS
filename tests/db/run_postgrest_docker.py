"""Run the v2 PostgREST timeout probe in two new, disposable Docker containers.

The existing local Supabase containers are inspected only for their image IDs.
No project environment files or existing database connections are used.
"""
import http.client
import io
import ipaddress
import json
import re
import secrets
import shlex
import subprocess
import sys
import time
import uuid

import run_local
from postgrest_timeout_probe import _jwt


ROOT = run_local.ROOT
EXPECTED = (
    ('supabase_db_webintentos-isolated-local', 'public.ecr.aws/supabase/postgres:17.12.0.006'),
    ('supabase_rest_webintentos-isolated-local', 'public.ecr.aws/supabase/postgrest:v16.6'),
)
SYNTHETIC_SECRET = 'disposable-postgrest-test-secret-only'
PRIVATE_CREDENTIALS = {SYNTHETIC_SECRET}
HEALTH_PGPASS = '/tmp/wi-postgrest-health.pgpass'


def redact(text):
    text = str(text)
    for value in PRIVATE_CREDENTIALS:
        text = text.replace(value, '[REDACTED]')
    text = re.sub(r'(?i)(\b[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_KEY)\s*=\s*)[^\s,;]+', r'\1[REDACTED]', text)
    text = re.sub(r'(?i)(postgres(?:ql)?://[^:/\s@]+:)[^@\s]+@', r'\1[REDACTED]@', text)
    text = re.sub(r'(?i)(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s,"]+', r'\1[REDACTED]', text)
    text = re.sub(r'(?i)(\b(?:password|secret|token|api_?key)\b["\']?\s*[:=]\s*["\']?)[^\s,"\'&]+', r'\1[REDACTED]', text)
    return re.sub(r'\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b', '[REDACTED_JWT]', text)


def disposable_subnet(ipam_json):
    ranges = tuple(ipaddress.ip_network(value) for value in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))
    try:
        configs = json.loads(ipam_json)
        networks = [ipaddress.ip_network(item['Subnet'], strict=True) for item in configs if 'Subnet' in item]
    except (TypeError, ValueError, KeyError) as error:
        raise RuntimeError('Invalid disposable Docker network configuration.') from error
    ipv4 = [network for network in networks if isinstance(network, ipaddress.IPv4Network)]
    if len(ipv4) != 1 or ipv4[0].prefixlen < 16 or not any(ipv4[0].subnet_of(private) for private in ranges):
        raise RuntimeError('Disposable Docker network does not have one narrowly scoped private IPv4 subnet.')
    return str(ipv4[0])


def disposable_hba_rule(subnet):
    subnet = disposable_subnet(json.dumps([{'Subnet': subnet}]))
    return f'host postgres test_postgrest_authenticator,test_postgrest_health {subnet} scram-sha-256\n'


def docker(*args, input_text=None, check=True):
    result = subprocess.run(['docker', *args], input=input_text, text=True, capture_output=True)
    if check and result.returncode:
        raise RuntimeError('Docker operation failed: ' + redact(' '.join(args[:3])) + '\n' + redact(result.stderr.strip()))
    return result


def image_id(container, expected):
    result = docker('inspect', '--format', '{{.Config.Image}} {{.Image}}', container).stdout.strip().split()
    if len(result) != 2 or result[0] != expected or not re.fullmatch(r'sha256:[0-9a-f]{64}', result[1]):
        raise RuntimeError(f'{container} does not use the expected image {expected}.')
    return result[1]


def network_request(db_container, method, path, payload=None, token=None):
    """Send HTTP through the test database container on its private network."""
    body = b'' if payload is None else json.dumps(payload).encode('ascii')
    headers = [
        f'{method} {path} HTTP/1.0',
        'Host: rest',
        'Connection: close',
        f'Content-Length: {len(body)}',
    ]
    if payload is not None:
        headers.append('Content-Type: application/json')
    if token is not None:
        headers.append('Authorization: Bearer ' + token)
    request = ('\r\n'.join(headers) + '\r\n\r\n').encode('ascii') + body
    result = subprocess.run(
        ['docker', 'exec', '-i', '-u', 'postgres', db_container, '/bin/bash', '-c',
         'exec 3<>/dev/tcp/rest/3000 || exit; cat >&3; cat <&3'],
        input=request, capture_output=True, timeout=20,
    )
    if result.returncode:
        detail = redact(result.stderr.decode('utf-8', errors='replace')).strip()
        raise ConnectionError('Disposable PostgREST private network request failed: ' + (detail or 'no error output'))

    class ResponseSocket:
        def makefile(self, *_args, **_kwargs):
            return io.BytesIO(result.stdout)

    response = http.client.HTTPResponse(ResponseSocket())
    response.begin()
    data = response.read()
    return response.status, json.loads(data) if data else {}


def report_readiness_failure(db_name, rest_id, startup_args, error):
    print('\n--- Disposable PostgREST readiness diagnostics ---', file=sys.stderr)
    print('Actual last readiness error:', redact(f'{type(error).__name__}: {error}'), file=sys.stderr)
    print('PostgREST startup command (credentials redacted):',
          redact(shlex.join(['docker', *startup_args])), file=sys.stderr)
    print('Explicit PostgREST configuration (credentials redacted):', file=sys.stderr)
    for index, value in enumerate(startup_args[:-1]):
        if value == '-e':
            print(' ', redact(startup_args[index + 1]), file=sys.stderr)
    checks = [
        ('PostgREST container state and exit code', ('inspect', '--format', '{{.State.Status}} exit={{.State.ExitCode}}', rest_id)),
        ('PostgreSQL container state and exit code', ('inspect', '--format', '{{.State.Status}} exit={{.State.ExitCode}}', db_name)),
        ('PostgreSQL readiness', ('exec', '-u', 'postgres', db_name, 'pg_isready', '-h', 'db', '-p', '5432', '-U', 'test_postgrest_health')),
        ('PostgreSQL health query', ('exec', '-e', 'PGPASSFILE=' + HEALTH_PGPASS, '-u', 'postgres', db_name, 'psql', '-X', '-h', 'db', '-U', 'test_postgrest_health',
                                      '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', 'select 1')),
        ('Complete PostgREST container logs', ('logs', '--timestamps', rest_id)),
    ]
    for label, args in checks:
        print(f'{label}:', file=sys.stderr)
        try:
            result = docker(*args, check=False)
            print(f'  command exit: {result.returncode}', file=sys.stderr)
            for stream, content in (('stdout', result.stdout), ('stderr', result.stderr)):
                if content.strip():
                    print(f'  {stream}:\n{redact(content).rstrip()}', file=sys.stderr)
            if not result.stdout.strip() and not result.stderr.strip():
                print('  (no output)', file=sys.stderr)
        except (OSError, subprocess.SubprocessError) as failure:
            print('  Diagnostic unavailable:', redact(failure), file=sys.stderr)
    print('--- End readiness diagnostics ---\n', file=sys.stderr)


def wait_for_postgrest(db_name, rest_id, startup_args):
    last_error = RuntimeError('No readiness request was attempted.')
    try:
        for _ in range(100):
            try:
                status, body = network_request(db_name, 'GET', '/')
                if status >= 500:
                    raise ConnectionError(f'HTTP {status}: {redact(json.dumps(body))}')
                return
            except (ConnectionError, TimeoutError, subprocess.TimeoutExpired, http.client.HTTPException, ValueError) as error:
                last_error = error
                state = docker('inspect', '--format', '{{.State.Status}} {{.State.ExitCode}}', rest_id).stdout.strip()
                if not state.startswith('running '):
                    raise RuntimeError(f'Disposable PostgREST exited during startup (state: {state}).') from error
                time.sleep(0.1)
        raise RuntimeError('Disposable PostgREST did not become ready.') from last_error
    except Exception as error:
        report_readiness_failure(db_name, rest_id, startup_args, last_error)
        raise error


def main():
    migrations = run_local.checked_migrations(ROOT / 'supabase/migrations')
    db_image, rest_image = (image_id(*item) for item in EXPECTED)
    version = docker('run', '--rm', '--pull=never', '--network', 'none',
                     '--entrypoint', 'postgrest', rest_image, '--version').stdout.strip()
    if not re.search(r'\b16\.6(?:\.\d+)?\b', version):
        raise RuntimeError('The cached PostgREST image does not report version 16.6.')
    print('PostgREST version:', version, flush=True)
    suffix = uuid.uuid4().hex[:16]
    network_name = 'wi-timeout-' + suffix
    db_name = network_name + '-db'
    rest_name = network_name + '-rest'
    network_id = None
    containers = []

    def psql(role, sql, transaction=False):
        args = ['exec', '-i', '-u', 'postgres', db_name, 'psql', '-X', '-U', role, '-d', 'postgres',
                '-v', 'ON_ERROR_STOP=1', '-qAt']
        if transaction:
            args.append('--single-transaction')
        return docker(*args, input_text=sql).stdout.strip()

    try:
        network_id = docker('network', 'create', '--internal', network_name).stdout.strip()
        if not re.fullmatch(r'[0-9a-f]{64}', network_id):
            raise RuntimeError('Docker did not return a valid disposable network ID.')
        subnet = disposable_subnet(docker('network', 'inspect', '--format', '{{json .IPAM.Config}}', network_id).stdout)
        db_id = docker('run', '-d', '--pull=never', '--name', db_name, '--network', network_id,
            '--network-alias', 'db', '--user', 'postgres', '--entrypoint', '/bin/bash', db_image, '-c',
            'set -eu; d=$(mktemp -d /tmp/wi-pg-XXXXXX); '
            "initdb -D \"$d\" --no-locale --encoding=UTF8 --auth-local=trust --auth-host=scram-sha-256 "
            "--pwfile=<(od -vAn -N24 -tx1 /dev/urandom | tr -d ' \\n') -U synthetic_superuser >/dev/null; "
            'exec postgres -D "$d" -c listen_addresses=*').stdout.strip()
        containers.append(db_id)
        if not re.fullmatch(r'[0-9a-f]{64}', db_id):
            raise RuntimeError('Docker did not return a valid disposable PostgreSQL container ID.')
        for _ in range(120):
            ready = docker('exec', '-u', 'postgres', db_name, 'pg_isready', '-U', 'synthetic_superuser', check=False)
            if ready.returncode == 0:
                break
            time.sleep(0.25)
        else:
            raise RuntimeError('Disposable PostgreSQL did not become ready.')
        if psql('synthetic_superuser', 'show server_version_num;') != '170012':
            raise RuntimeError('Disposable PostgreSQL is not exactly version 17.12.')
        hba_path = psql('synthetic_superuser', 'show hba_file;')
        if not re.fullmatch(r'/tmp/wi-pg-[A-Za-z0-9]+/pg_hba\.conf', hba_path):
            raise RuntimeError('Unexpected HBA path in the disposable PostgreSQL container.')
        hba_query = """select concat_ws(' | ',line_number::text,type,database::text,user_name::text,
          coalesce(address,''),auth_method,coalesce(error,'')) from pg_hba_file_rules order by line_number;"""
        print('Disposable PostgreSQL initial HBA rules:\n' + psql('synthetic_superuser', hba_query), flush=True)
        psql('synthetic_superuser', (ROOT / 'tests/db/auth_fixture.sql').read_text())
        psql('synthetic_superuser', """
          alter role service_role bypassrls;
          create role migration_owner login createrole bypassrls;
          grant authenticated to migration_owner with admin option;
          alter database postgres owner to migration_owner;
          grant usage on schema auth to migration_owner;
          grant references, trigger on auth.users to migration_owner;
        """)
        for path in migrations:
            psql('migration_owner', path.read_text(), transaction=True)
        print('PASS all fourteen migrations in disposable PostgreSQL 17.12', flush=True)
        for name in ('commerce_analytics.sql', 'commerce_workflows.sql', 'generic_workflows_v2.sql'):
            psql('synthetic_superuser', (ROOT / 'tests/db' / name).read_text())
            print('PASS ' + name + ' after migration 013', flush=True)
        auth_password, health_password = secrets.token_hex(24), secrets.token_hex(24)
        PRIVATE_CREDENTIALS.update((auth_password, health_password))
        psql('synthetic_superuser', f"""
          insert into auth.users(id) values ('71000000-0000-4000-8000-000000000001');
          set password_encryption='scram-sha-256';
          create role test_postgrest_authenticator login noinherit password '{auth_password}';
          create role test_postgrest_health login noinherit password '{health_password}';
          grant anon, service_role to test_postgrest_authenticator;
          alter role test_postgrest_authenticator set statement_timeout='8s';
        """)
        psql('synthetic_superuser', """do $$ begin
          if not (select rolcanlogin from pg_roles where rolname='test_postgrest_authenticator')
             or not pg_has_role('test_postgrest_authenticator','service_role','MEMBER')
             or not has_schema_privilege('service_role','public','USAGE')
             or not has_schema_privilege('anon','public','USAGE')
          then raise exception 'PostgREST synthetic role or schema access is incomplete'; end if; end $$;""")
        docker('exec', '-i', '-u', 'postgres', db_name, '/bin/sh', '-c', 'cat >> "$1"', 'sh', hba_path,
               input_text='\n' + disposable_hba_rule(subnet))
        if psql('synthetic_superuser', 'select pg_reload_conf();') != 't':
            raise RuntimeError('Disposable PostgreSQL could not reload HBA rules.')
        psql('synthetic_superuser', """do $$ begin
          if exists(select 1 from pg_hba_file_rules where error is not null)
          then raise exception 'Invalid disposable PostgreSQL HBA rule'; end if; end $$;""")
        print('Disposable PostgreSQL parsed HBA rules after reload request:\n' + psql('synthetic_superuser', hba_query), flush=True)
        docker('exec', '-i', '-u', 'postgres', db_name, '/bin/sh', '-c',
               'umask 077; cat > "$1"', 'sh', HEALTH_PGPASS,
               input_text=f'db:5432:postgres:test_postgrest_health:{health_password}\n')
        for _ in range(20):
            health = docker('exec', '-e', 'PGPASSFILE=' + HEALTH_PGPASS, '-u', 'postgres', db_name,
                            'psql', '-X', '-h', 'db', '-U', 'test_postgrest_health', '-d', 'postgres',
                            '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', 'select 1', check=False)
            if health.returncode == 0 and health.stdout.strip() == '1':
                break
            time.sleep(0.1)
        else:
            raise RuntimeError('Disposable PostgreSQL SCRAM health check failed: ' + redact(health.stderr.strip()))
        rejected = docker('exec', '-e', 'PGPASSFILE=/dev/null', '-e', 'PGPASSWORD=incorrect-synthetic-password',
                          '-u', 'postgres', db_name, 'psql', '-X', '-h', 'db', '-U', 'test_postgrest_health',
                          '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', 'select 1', check=False)
        if rejected.returncode == 0 or 'password authentication failed' not in rejected.stderr.lower():
            raise RuntimeError('Disposable PostgreSQL did not reject the invalid synthetic password.')
        print('PASS disposable PostgreSQL subnet-scoped SCRAM health check', flush=True)
        print('PASS incorrect synthetic PostgreSQL password rejected', flush=True)
        workspace = psql('synthetic_superuser', "select workspace_id from public.workspace_owners where user_id='71000000-0000-4000-8000-000000000001';")
        dataset = psql('synthetic_superuser', """
          set role service_role;
          select public.wi_generic_confirm('71000000-0000-4000-8000-000000000001',
            public.wi_generic_preview('71000000-0000-4000-8000-000000000001','Synthetic',
              '[{"name":"Sales","type":"integer","missing":0}]','[["10"],["20"]]',0,repeat('b',64)),gen_random_uuid());
        """)
        if not re.fullmatch(r'[0-9a-f-]{36}', workspace) or not re.fullmatch(r'[0-9a-f-]{36}', dataset):
            raise RuntimeError('Synthetic workspace or dataset fixture was not created.')
        psql('synthetic_superuser', """
          create function app_private.test_postgrest_delay() returns trigger language plpgsql as $$
          begin
            if new.correlation_id='95000000-0000-4000-8000-000000000002'::uuid
              and new.event_type='generic.v2.workflow.approved' then perform pg_sleep(9); end if;
            return new;
          end $$;
          create trigger test_postgrest_delay before insert on app_private.audit_events
            for each row execute function app_private.test_postgrest_delay();
        """)
        startup_args = ['run', '-d', '--pull=never', '--name', rest_name, '--network', network_id,
            '--network-alias', 'rest', '-e', f'PGRST_DB_URI=postgresql://test_postgrest_authenticator:{auth_password}@db:5432/postgres',
            '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon',
            '-e', 'PGRST_JWT_SECRET=' + SYNTHETIC_SECRET, '-e', 'PGRST_SERVER_HOST=0.0.0.0',
            '-e', 'PGRST_SERVER_PORT=3000',
            '--entrypoint', 'postgrest', rest_image]
        rest_id = docker(*startup_args).stdout.strip()
        containers.append(rest_id)
        if not re.fullmatch(r'[0-9a-f]{64}', rest_id):
            raise RuntimeError('Docker did not return a valid disposable PostgREST container ID.')
        wait_for_postgrest(db_name, rest_id, startup_args)
        token = _jwt(SYNTHETIC_SECRET)
        payload = {'actor': '71000000-0000-4000-8000-000000000001', 'expected_workspace': workspace,
            'target_dataset': dataset, 'key_hash': 'd' * 64, 'request_text': 'Timeout probe',
            'business_date': '2026-11-30', 'clock_mode': 'demo', 'explicitly_approved': True,
            'correlation': '95000000-0000-4000-8000-000000000003',
            'plan': {'version': 2, 'steps': [{'id': 's', 'kind': 'aggregate', 'where': None,
                'groupBy': [], 'metrics': [{'id': 'n', 'op': 'count_rows', 'where': None}]}]}}

        def request():
            return network_request(db_name, 'POST', '/rpc/wi_generic_run_v2', payload, token)

        normal_status, normal = request()
        if normal_status != 200 or normal.get('status') != 'succeeded':
            raise RuntimeError(f'Normal RPC failed (HTTP {normal_status}, code {normal.get("code")}).')
        print('PASS normal v2 RPC through disposable PostgREST', flush=True)
        payload['key_hash'] = 'e' * 64
        payload['correlation'] = '95000000-0000-4000-8000-000000000002'
        status, body = request()
        if status < 400 or body.get('code') != '57014':
            raise RuntimeError(f'Expected SQLSTATE 57014 (HTTP {status}, code {body.get("code")}).')
        psql('synthetic_superuser', """do $$ begin
          if exists(select 1 from app_private.workflows where key_hash=repeat('e',64))
          or exists(select 1 from app_private.audit_events where correlation_id='95000000-0000-4000-8000-000000000002'::uuid)
          then raise exception 'cancelled request left workflow or audit records'; end if; end $$;""")
        print('PASS authenticator 8s timeout: HTTP SQLSTATE 57014 and workflow/audit rollback', flush=True)
        payload['correlation'] = '95000000-0000-4000-8000-000000000004'
        status, first = request()
        status2, second = request()
        if status != 200 or status2 != 200 or first.get('status') != 'succeeded' or first != second:
            raise RuntimeError('Retry and idempotent replay did not return one successful workflow.')
        psql('synthetic_superuser', """do $$ begin
          if (select count(*) from app_private.workflows where key_hash=repeat('e',64) and status='succeeded') <> 1
          then raise exception 'retry did not persist one workflow'; end if; end $$;""")
        print('PASS same-key retry and idempotent replay', flush=True)
        # A fresh PostgREST pool with timeout zero and hoisting disabled must fail closed.
        docker('rm', '-f', rest_id)
        containers.remove(rest_id)
        psql('synthetic_superuser', "alter role test_postgrest_authenticator set statement_timeout='0';")
        no_timeout_args = startup_args.copy()
        index = no_timeout_args.index('--entrypoint')
        no_timeout_args[index:index] = ['-e', 'PGRST_DB_HOISTED_TX_SETTINGS=default_transaction_isolation']
        rest_id = docker(*no_timeout_args).stdout.strip()
        containers.append(rest_id)
        if not re.fullmatch(r'[0-9a-f]{64}', rest_id):
            raise RuntimeError('Docker did not return a valid disposable PostgREST container ID.')
        wait_for_postgrest(db_name, rest_id, no_timeout_args)
        payload['key_hash'] = 'f' * 64
        payload['correlation'] = '95000000-0000-4000-8000-000000000005'
        status, body = request()
        if status < 400 or body.get('message') != 'STATEMENT_TIMEOUT_REQUIRED':
            raise RuntimeError(f'Disabled-timeout negative control failed (HTTP {status}, code {body.get("code")}).')
        psql('synthetic_superuser', """do $$ begin
          if exists(select 1 from app_private.workflows where key_hash=repeat('f',64))
          or exists(select 1 from app_private.audit_events where correlation_id='95000000-0000-4000-8000-000000000005'::uuid)
          then raise exception 'disabled-timeout request wrote workflow or audit records'; end if; end $$;""")
        print('PASS fresh PostgREST with timeout zero and hoisting disabled rejects v2 without writes', flush=True)
        for name in ('commerce_analytics.sql', 'commerce_workflows.sql', 'generic_workflows.sql'):
            psql('synthetic_superuser', (ROOT / 'tests/db' / name).read_text())
            print('PASS ' + name + ' after authenticator-timeout test', flush=True)
        print('Timeout tested only in disposable containers; no v2 application route was enabled.', flush=True)
    finally:
        for container in reversed(containers):
            docker('rm', '-f', container, check=False)
        if network_id:
            docker('network', 'rm', network_id, check=False)


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
