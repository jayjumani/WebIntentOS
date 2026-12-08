"""Optional PostgREST probe for the runner's disposable socket-only cluster.

Never reads application environment files, credentials, or an existing database.
"""
import base64
import hashlib
import hmac
import json
from pathlib import Path
import socket
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


def _jwt(secret: str) -> str:
    def encode(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')

    header = encode(b'{"alg":"HS256","typ":"JWT"}')
    claims = encode(json.dumps({'role': 'service_role', 'exp': int(time.time()) + 120}).encode())
    body = f'{header}.{claims}'
    return body + '.' + encode(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())


def run_postgrest_timeout_probe(binary: Path, socket_dir: Path, environment: dict, psql, workspace: str, dataset: str) -> None:
    binary = binary.resolve(strict=True)
    if not binary.is_file():
        raise RuntimeError('The PostgREST binary must be an existing file.')
    actor = '71000000-0000-4000-8000-000000000001'
    slow_correlation = '95000000-0000-4000-8000-000000000002'
    key = 'd' * 64
    signature = 'public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)'
    psql('synthetic_superuser', '-c', f"""
      create role test_postgrest_authenticator login noinherit;
      grant anon, service_role to test_postgrest_authenticator;
      alter function {signature} set statement_timeout='150ms';
      create function app_private.test_postgrest_delay() returns trigger language plpgsql as $$
      begin
        if new.correlation_id='{slow_correlation}'::uuid and new.event_type='generic.v2.workflow.approved'
        then perform pg_sleep(1); end if;
        return new;
      end $$;
      create trigger test_postgrest_delay before insert on app_private.audit_events
        for each row execute function app_private.test_postgrest_delay();
    """)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    secret = 'disposable-postgrest-test-secret-only'
    env = {**environment, 'PGRST_DB_URI':
           'postgresql://test_postgrest_authenticator@/postgres?host=' + quote(str(socket_dir), safe='') + '&port=55439',
           'PGRST_DB_SCHEMAS': 'public', 'PGRST_DB_ANON_ROLE': 'anon',
           'PGRST_JWT_SECRET': secret, 'PGRST_SERVER_HOST': '127.0.0.1', 'PGRST_SERVER_PORT': str(port),
           'PGRST_DB_HOISTED_TX_SETTINGS': 'statement_timeout'}
    process = None
    try:
        process = subprocess.Popen([str(binary)], cwd=socket_dir, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        base = f'http://127.0.0.1:{port}'
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError('Disposable PostgREST exited during startup.')
            try:
                with urlopen(base + '/', timeout=1):
                    break
            except HTTPError:
                break
            except URLError:
                time.sleep(0.1)
        else:
            raise RuntimeError('Disposable PostgREST did not become ready.')
        payload = {'actor': actor, 'expected_workspace': workspace, 'target_dataset': dataset,
                   'key_hash': key, 'request_text': 'PostgREST timeout probe', 'business_date': '2026-11-30',
                   'clock_mode': 'demo', 'plan': {'version': 2, 'steps': [
                       {'id': 's', 'kind': 'aggregate', 'where': None, 'groupBy': [],
                        'metrics': [{'id': 'n', 'op': 'count_rows', 'where': None}]}]},
                   'explicitly_approved': True, 'correlation': slow_correlation}
        token = _jwt(secret)

        def request():
            req = Request(base + '/rpc/wi_generic_run_v2', data=json.dumps(payload).encode(), method='POST',
                          headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token})
            try:
                with urlopen(req, timeout=5) as response:
                    return response.status, json.load(response)
            except HTTPError as error:
                return error.code, json.load(error)

        status, body = request()
        if status < 400 or body.get('code') != '57014':
            raise RuntimeError(f'PostgREST did not report SQLSTATE 57014 (HTTP {status}, code {body.get("code")}).')
        psql('synthetic_superuser', '-c', f"""do $$ begin
          if exists(select 1 from app_private.workflows where key_hash='{key}')
          or exists(select 1 from app_private.audit_events where correlation_id='{slow_correlation}'::uuid)
          then raise exception 'PostgREST timeout left partial records'; end if; end $$;""")
        payload['correlation'] = '95000000-0000-4000-8000-000000000003'
        status, first = request()
        status2, second = request()
        if status != 200 or status2 != 200 or first.get('status') != 'succeeded' or first != second:
            raise RuntimeError('PostgREST retry or idempotent replay failed.')
        psql('synthetic_superuser', '-c', f"""do $$ begin
          if (select count(*) from app_private.workflows where key_hash='{key}' and status='succeeded') <> 1
          then raise exception 'PostgREST retry did not persist exactly one workflow'; end if; end $$;""")
        print('PASS disposable PostgREST timeout, rollback and idempotent retry (candidate hoisted setting)', flush=True)
    finally:
        if process is not None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        psql('synthetic_superuser', '-c', f"""
          drop trigger test_postgrest_delay on app_private.audit_events;
          drop function app_private.test_postgrest_delay();
          alter function {signature} reset statement_timeout;
        """)
