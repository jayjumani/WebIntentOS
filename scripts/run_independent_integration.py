"""Run real Supabase integration checks in a fresh, disposable Docker stack.

This does not use any existing Supabase container, environment file or database.
Run from the host Terminal, not inside the restricted coding sandbox.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('preflight', ROOT / 'scripts/independent-local-preflight.py')
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)
PROJECT = preflight.PROJECT
NETWORK = preflight.NETWORK
VOLUME = preflight.VOLUMES[0]
GATEWAY = 'http://127.0.0.1:58421'
LABEL = 'io.webintentos.integration.run'
COMMIT = 'd65dacdb74d173f73839c98c09d74ddcc88a6502'
TAG = 'self-hosted/v0.8.6'
DB_IMAGE = 'public.ecr.aws/supabase/postgres:17.12.0.006'
SERVICES = {'db': PROJECT + '-db', 'auth': PROJECT + '-auth',
            'rest': PROJECT + '-rest', 'api-gw': PROJECT + '-gateway'}
ENV = dict(preflight.ENV)
ENV['SUPABASE_TELEMETRY_DISABLED'] = '1'


def run(args, *, cwd=ROOT, data=None, timeout=300, check=True):
    try:
        result = subprocess.run(args, cwd=cwd, env=ENV, input=data, text=True,
                                capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RuntimeError(f'{Path(args[0]).name} could not complete ({type(error).__name__}).') from error
    if check and result.returncode:
        # Never emit command arguments: Compose config and service output can contain secrets.
        code = re.search(r'(?:SQLSTATE|ERROR:)\s*([0-9A-Z]{5})\b', result.stderr)
        detail = f', SQLSTATE {code.group(1)}' if code else ''
        for needle, category in (
            ('Could not resolve host', 'DNS resolution failed'),
            ('Connection refused', 'connection refused'),
            ('port is already allocated', 'port already allocated'),
            ('manifest unknown', 'image manifest unavailable'),
            ('permission denied', 'permission denied'),
            ('cannot connect to the docker daemon', 'Docker daemon unavailable'),
            ('no such file or directory', 'required file unavailable'),
            ('unknown flag', 'unsupported command option'),
            ('is unhealthy', 'service health check failed'),
        ):
            if needle.lower() in result.stderr.lower():
                detail += ', ' + category
                break
        raise RuntimeError(f'{Path(args[0]).name} exited {result.returncode}{detail}.')
    return result


def docker(*args, **kwargs):
    return run(['docker', *args], **kwargs)


def private_file(path: Path, content: str):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, 'w') as output:
        output.write(content)


def set_env(path: Path, values: dict[str, str]):
    lines = path.read_text().splitlines()
    for key, value in values.items():
        if not re.fullmatch(r'[A-Z][A-Z0-9_]*', key) or '\n' in value or '\r' in value:
            raise RuntimeError('Unsafe disposable environment setting.')
        replacement = key + '=' + value
        matches = [i for i, line in enumerate(lines) if line.startswith(key + '=')]
        if len(matches) != 1:
            raise RuntimeError('Missing or duplicate disposable setting: ' + key)
        lines[matches[0]] = replacement
    path.write_text('\n'.join(lines) + '\n')
    path.chmod(0o600)


def read_env(path: Path, key: str) -> str:
    values = [line[len(key) + 1:].strip().strip('"\'') for line in path.read_text().splitlines()
              if line.startswith(key + '=')]
    if len(values) != 1 or not values[0]:
        raise RuntimeError('Missing generated disposable credential: ' + key)
    return values[0]


def synthetic_settings():
    secret = secrets.token_hex(32)
    now = int(time.time())
    def encoded(value):
        return base64.urlsafe_b64encode(json.dumps(value, separators=(',', ':')).encode()).rstrip(b'=')
    def token(role):
        message = encoded({'alg': 'HS256', 'typ': 'JWT'}) + b'.' + encoded({
            'role': role, 'iss': 'supabase', 'iat': now, 'exp': now + 3600,
        })
        signature = base64.urlsafe_b64encode(hmac.new(secret.encode(), message, hashlib.sha256).digest()).rstrip(b'=')
        return (message + b'.' + signature).decode()
    return {'POSTGRES_PASSWORD': secrets.token_hex(24), 'JWT_SECRET': secret,
            'ANON_KEY': token('anon'), 'SERVICE_ROLE_KEY': token('service_role'),
            'DASHBOARD_PASSWORD': secrets.token_hex(24), 'SECRET_KEY_BASE': secrets.token_hex(48),
            'VAULT_ENC_KEY': secrets.token_hex(16), 'REALTIME_DB_ENC_KEY': secrets.token_hex(8),
            'PG_META_CRYPTO_KEY': secrets.token_hex(24)}


def config_for_isolation(config, root: Path, run_id: str):
    if not all(name in config.get('services', {}) for name in SERVICES):
        raise RuntimeError('Pinned Supabase Compose services differ from the reviewed list.')
    services = {name: config['services'][name] for name in SERVICES}
    for name, service in services.items():
        service['container_name'] = SERVICES[name]
        service['ports'] = []
        service['labels'] = {LABEL: run_id}
        service['networks'] = {'default': {'aliases': ['db'] if name == 'db' else []}}
        service.pop('profiles', None)
        if 'depends_on' in service:
            service['depends_on'] = {k: v for k, v in service['depends_on'].items() if k in SERVICES}
        for mount in service.get('volumes', []):
            if mount.get('type') == 'bind':
                source = Path(mount.get('source', '')).resolve()
                if not source.is_relative_to(root.resolve()):
                    raise RuntimeError('Disposable Compose file references a bind mount outside its directory.')
            elif mount.get('type') != 'volume':
                raise RuntimeError('Unexpected disposable Compose mount type.')
    db = services['db']
    db['image'] = DB_IMAGE
    db['ports'] = [{'target': 5432, 'published': '58422', 'host_ip': '127.0.0.1', 'protocol': 'tcp'}]
    for mount in db.get('volumes', []):
        if mount.get('target') == '/var/lib/postgresql/data':
            mount.clear()
            mount.update({'type': 'volume', 'source': 'wi_db', 'target': '/var/lib/postgresql/data'})
        elif mount.get('target') == '/etc/postgresql-custom':
            custom = root / 'db-config'
            custom.mkdir(exist_ok=True)
            mount.clear()
            mount.update({'type': 'bind', 'source': str(custom), 'target': '/etc/postgresql-custom'})
        elif mount.get('type') == 'volume':
            raise RuntimeError('Unexpected named volume in disposable PostgreSQL.')
    if sum(m.get('target') == '/var/lib/postgresql/data' for m in db.get('volumes', [])) != 1:
        raise RuntimeError('Disposable PostgreSQL data mount is missing.')
    services['api-gw']['ports'] = [{'target': 8000, 'published': '58421',
                                    'host_ip': '127.0.0.1', 'protocol': 'tcp'}]
    return {'name': PROJECT, 'services': services,
            'networks': {'default': {'name': NETWORK, 'labels': {LABEL: run_id}}},
            'volumes': {'wi_db': {'name': VOLUME, 'labels': {LABEL: run_id}}}}


def verify_config(config, root: Path, run_id: str):
    if config.get('name') != PROJECT or set(config.get('services', {})) != set(SERVICES):
        raise RuntimeError('Disposable Compose project or service list is incorrect.')
    expected = {'db': ('58422', 5432), 'api-gw': ('58421', 8000)}
    for name, service in config['services'].items():
        if service.get('container_name') != SERVICES[name] or service.get('labels', {}).get(LABEL) != run_id:
            raise RuntimeError('Disposable container identity or label is incorrect.')
        if (service.get('privileged') or service.get('network_mode') or service.get('pid')
                or service.get('ipc') or service.get('devices') or service.get('cap_add')
                or service.get('volumes_from')):
            raise RuntimeError('Disposable Compose requests an unsafe host privilege or namespace.')
        ports = service.get('ports', [])
        if name in expected:
            if len(ports) != 1 or (str(ports[0].get('published')), ports[0].get('target')) != expected[name] or ports[0].get('host_ip') != '127.0.0.1' or ports[0].get('protocol', 'tcp') != 'tcp':
                raise RuntimeError('A disposable service is not bound exclusively to the expected IPv4 loopback port.')
        elif ports:
            raise RuntimeError('An unexpected disposable service port is published.')
        for mount in service.get('volumes', []):
            if mount.get('type') == 'bind' and not Path(mount.get('source', '')).resolve().is_relative_to(root.resolve()):
                raise RuntimeError('A disposable bind mount escapes its private directory.')
            if mount.get('type') == 'volume' and mount.get('source') != 'wi_db':
                raise RuntimeError('An unexpected named volume is attached.')
    if config['services']['db'].get('image') != DB_IMAGE:
        raise RuntimeError('Disposable PostgreSQL image is incorrect.')
    nets = config.get('networks', {})
    vols = config.get('volumes', {})
    if set(nets) != {'default'} or nets['default'].get('name') != NETWORK or nets['default'].get('labels', {}).get(LABEL) != run_id:
        raise RuntimeError('Disposable network identity is incorrect.')
    if set(vols) != {'wi_db'} or vols['wi_db'].get('name') != VOLUME or vols['wi_db'].get('labels', {}).get(LABEL) != run_id:
        raise RuntimeError('Disposable volume identity is incorrect.')
    if nets['default'].get('external') or vols['wi_db'].get('external'):
        raise RuntimeError('Disposable Compose may not use external Docker resources.')


def check_clean_names():
    preflight.main()
    existing = docker('container', 'ls', '-a', '--filter', 'label=com.docker.compose.project=' + PROJECT,
                      '--format', '{{.ID}}').stdout.strip()
    if existing:
        raise RuntimeError('The disposable Compose project label is already in use.')


def cleanup(run_id):
    errors = []
    docker('info', '--format', '{{.ServerVersion}}')
    for name in SERVICES.values():
        result = docker('container', 'inspect', '--format', '{{.Id}} {{index .Config.Labels "' + LABEL + '"}}', name, check=False)
        parts = result.stdout.strip().split()
        if len(parts) == 2 and re.fullmatch(r'[0-9a-f]{64}', parts[0]) and parts[1] == run_id:
            if docker('rm', '-f', '-v', parts[0], check=False).returncode:
                errors.append('container ' + name)
    for kind, name in (('network', NETWORK), ('volume', VOLUME)):
        fmt = '{{.Id}} {{index .Labels "' + LABEL + '"}}' if kind == 'network' else '{{.Name}} {{index .Labels "' + LABEL + '"}}'
        result = docker(kind, 'inspect', '--format', fmt, name, check=False)
        parts = result.stdout.strip().split()
        if len(parts) == 2 and parts[1] == run_id and (re.fullmatch(r'[0-9a-f]{64}', parts[0]) if kind == 'network' else parts[0] == VOLUME):
            if docker(kind, 'rm', parts[0], check=False).returncode:
                errors.append(kind + ' ' + name)
    remaining = set(docker('container', 'ls', '-a', '--format', '{{.Names}}').stdout.splitlines())
    networks = set(docker('network', 'ls', '--format', '{{.Name}}').stdout.splitlines())
    volumes = set(docker('volume', 'ls', '--format', '{{.Name}}').stdout.splitlines())
    if remaining.intersection(SERVICES.values()) or NETWORK in networks or VOLUME in volumes:
        errors.append('resources with the proposed names (ownership or removal unconfirmed)')
    if errors:
        raise RuntimeError('Could not clean up disposable ' + ', '.join(errors) + '.')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def http(path, method='GET', body=None, api_key=None, bearer=None):
    if not path.startswith('/') or path.startswith('//'):
        raise RuntimeError('Invalid local gateway path.')
    headers = {'Content-Type': 'application/json'}
    if api_key:
        headers['apikey'] = api_key
    if bearer:
        headers['Authorization'] = 'Bearer ' + bearer
    request = urllib.request.Request(GATEWAY + path, data=None if body is None else json.dumps(body).encode(),
                                     headers=headers, method=method)
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=20) as response:
            raw = response.read(2_000_000)
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raw = error.read(100000)
        try:
            data = json.loads(raw)
        except ValueError:
            data = {}
        return error.code, data
    except (OSError, ValueError) as error:
        raise RuntimeError('Disposable local gateway request failed (' + type(error).__name__ + ').') from error


def require_response(result, expected, label):
    status, data = result
    if status not in expected:
        code = data.get('code') if isinstance(data, dict) else None
        allowed_codes = {'PGRST202', 'PGRST301', '42501', 'P0001', '57014',
                         'invalid_credentials', 'validation_failed', 'bad_jwt'}
        safe_code = code if isinstance(code, str) and code in allowed_codes else 'unavailable'
        raise RuntimeError(f'{label} failed (HTTP {status}, code {safe_code}).')
    return data


def run_integration_checks(psql, anon, service_key):
    def service(path, body, label):
        return require_response(http('/rest/v1/rpc/' + path, 'POST', body, service_key, service_key),
                                {200}, label)

    def new_user():
        email = 'wi-' + uuid.uuid4().hex + '@example.invalid'
        password = secrets.token_urlsafe(24)
        body = {'email': email, 'password': password, 'email_confirm': True}
        user = require_response(http('/auth/v1/admin/users', 'POST', body, service_key, service_key),
                                {200, 201}, 'Synthetic local Auth user creation')
        actor = user.get('id') if isinstance(user, dict) else None
        if not isinstance(actor, str) or not re.fullmatch(r'[0-9a-f-]{36}', actor):
            raise RuntimeError('Auth did not return a valid synthetic user ID.')
        login = {'email': email, 'password': password}
        wrong = require_response(http('/auth/v1/token?grant_type=password', 'POST',
                                      {'email': email, 'password': 'incorrect-' + password}, anon),
                                 {400, 401}, 'Incorrect password rejection')
        if not isinstance(wrong, dict) or 'access_token' in wrong:
            raise RuntimeError('Invalid password response was not rejected safely.')
        session = require_response(http('/auth/v1/token?grant_type=password', 'POST', login, anon),
                                   {200}, 'Real Auth password sign-in')
        token = session.get('access_token') if isinstance(session, dict) else None
        if not isinstance(token, str) or not token:
            raise RuntimeError('Real Auth did not return an access token.')
        workspace = psql("select workspace_id from public.workspace_owners where user_id='" + actor + "'::uuid;")
        if not re.fullmatch(r'[0-9a-f-]{36}', workspace):
            raise RuntimeError('Local Auth did not provision exactly one owner workspace.')
        return actor, workspace, token

    if service('wi_registration_ready', {}, 'Registration readiness') is not True:
        raise RuntimeError('Local registration readiness is false.')
    actor, workspace, token = new_user()
    other, other_workspace, other_token = new_user()
    if workspace == other_workspace:
        raise RuntimeError('Synthetic Auth accounts share a workspace.')
    print('PASS real Auth sign-in, incorrect password rejection and workspace provisioning.', flush=True)
    correlation = str(uuid.uuid4())
    columns = [{'name': 'Region', 'type': 'text', 'missing': 0},
               {'name': 'Sales', 'type': 'decimal', 'missing': 0}]
    rows = [['West', '10'], ['East', '20']]
    denied = http('/rest/v1/rpc/wi_generic_preview', 'POST', {
        'actor': actor, 'dataset_name': 'Synthetic', 'dataset_columns': columns,
        'item_rows': rows, 'duplicates': 0, 'content_digest': 'a' * 64,
    }, anon, token)
    require_response(denied, {401, 403, 404}, 'Browser role service-only RPC denial')
    preview = service('wi_generic_preview', {'actor': actor, 'dataset_name': 'Synthetic',
        'dataset_columns': columns, 'item_rows': rows, 'duplicates': 0,
        'content_digest': hashlib.sha256(json.dumps(rows).encode()).hexdigest()}, 'Generic preview')
    dataset = service('wi_generic_confirm', {'actor': actor, 'target_import': preview,
                      'correlation': correlation}, 'Generic confirmation')
    if not isinstance(dataset, str) or not re.fullmatch(r'[0-9a-f-]{36}', dataset):
        raise RuntimeError('Generic confirmation did not return a dataset ID.')
    profile = service('wi_generic_profile', {'actor': actor, 'target_dataset': dataset,
                      'correlation': str(uuid.uuid4())}, 'Generic profile')
    if profile.get('rowCount') != 2 or str(profile['columns'][1].get('sum')) != '30':
        raise RuntimeError('Generic profile does not match persisted rows.')
    own = require_response(http('/rest/v1/generic_datasets?id=eq.' + dataset + '&select=id',
                                api_key=anon, bearer=token), {200}, 'Owner RLS read')
    foreign = require_response(http('/rest/v1/generic_datasets?id=eq.' + dataset + '&select=id',
                                    api_key=anon, bearer=other_token), {200}, 'Foreign-workspace RLS read')
    if own != [{'id': dataset}] or foreign != []:
        raise RuntimeError('Generic dataset row-level isolation failed.')
    denied = http('/rest/v1/rpc/wi_generic_profile', 'POST', {'actor': other, 'target_dataset': dataset,
                  'correlation': str(uuid.uuid4())}, service_key, service_key)
    require_response(denied, {400, 403, 404}, 'Cross-workspace RPC rejection')
    print('PASS generic persistence, actual authenticated RLS and cross-workspace RPC denial.', flush=True)

    items = [{'order_id': 'O-1', 'order_date': '2026-11-30', 'customer_name': 'Ava',
              'product_name': 'Widget', 'region': 'West', 'quantity': '2', 'unit_price': '10.00'},
             {'order_id': 'O-2', 'order_date': '2026-11-30', 'customer_name': 'Lee',
              'product_name': 'Gadget', 'region': 'East', 'quantity': '1', 'unit_price': '7.50'}]
    commerce_preview = service('wi_commerce_preview', {'actor': actor, 'dataset_name': 'Synthetic',
        'currency_code': 'USD', 'column_mapping': {}, 'item_rows': items}, 'Commerce preview')
    service('wi_commerce_confirm', {'actor': actor, 'target_import': commerce_preview,
            'correlation': str(uuid.uuid4())}, 'Commerce confirmation')
    summary = service('wi_commerce_analytics', {'actor': actor, 'operation': 'revenue_summary',
        'start_date': None, 'end_date': None, 'bucket': None, 'correlation': str(uuid.uuid4())}, 'Commerce analytics')
    from decimal import Decimal
    if Decimal(summary['result']['totalRevenue']) != Decimal('27.50') or summary['result']['orderCount'] != 2:
        raise RuntimeError('Commerce analytics do not match persisted records.')
    print('PASS commerce persistence and PostgreSQL revenue calculation.', flush=True)

    denied = http('/rest/v1/rpc/wi_generic_snapshot_v2', 'POST', {'actor': actor,
        'expected_workspace': workspace, 'target_dataset': dataset,
        'correlation': str(uuid.uuid4())}, anon, token)
    require_response(denied, {401, 403, 404}, 'Browser role advanced RPC denial')
    snapshot = service('wi_generic_snapshot_v2', {'actor': actor, 'expected_workspace': workspace,
        'target_dataset': dataset, 'correlation': str(uuid.uuid4())}, 'Advanced dataset snapshot')
    if snapshot.get('rows') != rows or snapshot.get('rowCount') != 2:
        raise RuntimeError('Advanced snapshot does not match persisted records.')
    plan = {'version': 2, 'steps': [{'id': 's', 'kind': 'aggregate', 'where': None, 'groupBy': [],
        'metrics': [{'id': 'total', 'op': 'sum', 'where': None, 'expression': {'kind': 'column', 'column': 1}}]}]}
    total = str(sum(Decimal(row[1]) for row in snapshot['rows']))
    result = {'version': 2, 'datasetId': dataset, 'sourceRows': 2, 'steps': [{
        'id': 's', 'kind': 'aggregate', 'matchedRows': 2, 'truncated': False,
        'diagnostics': {'total': {'consideredRows': 2, 'missingRows': 0, 'invalidRows': 0, 'zeroDivisionRows': 0}},
        'rows': [{'keys': [], 'values': {'total': total}, 'reason': None}]}]}
    payload = {'actor': actor, 'expected_workspace': workspace, 'target_dataset': dataset,
        'key_hash': hashlib.sha256(uuid.uuid4().bytes).hexdigest(), 'request_text': 'Synthetic total',
        'business_date': '2026-11-30', 'clock_mode': 'demo', 'plan': plan,
        'snapshot_hash': snapshot['snapshotHash'], 'calculated_result': result, 'explicitly_approved': True,
        'approval_expires': int(time.time() * 1000) + 60000, 'correlation': str(uuid.uuid4())}
    outcome = service('wi_generic_commit_v2', payload, 'Advanced commit')
    replay = service('wi_generic_commit_v2', payload, 'Advanced idempotent replay')
    if outcome != replay or outcome.get('status') != 'succeeded' or total != '30':
        raise RuntimeError('Advanced commit or idempotent replay failed.')
    detail = service('wi_generic_workflow_detail_v2', {'actor': actor, 'workflow': outcome['workflowId'],
                     'correlation': str(uuid.uuid4())}, 'Advanced history detail')
    if detail.get('result') != result or detail.get('plan') != plan:
        raise RuntimeError('Advanced workflow history did not persist the expected result.')
    denied = http('/rest/v1/rpc/wi_generic_snapshot_v2', 'POST', {'actor': other,
        'expected_workspace': other_workspace, 'target_dataset': dataset,
        'correlation': str(uuid.uuid4())}, service_key, service_key)
    require_response(denied, {400, 403, 404}, 'Advanced cross-workspace rejection')
    print('PASS advanced snapshot, independently calculated result, commit, replay and history.', flush=True)


def main():
    check_clean_names()
    run_id = uuid.uuid4().hex
    resources_possible = False
    with tempfile.TemporaryDirectory(prefix='wi-analytics-e2e-') as tmp:
        root = Path(tmp)
        checkout = root / 'supabase'
        try:
            print('Fetching pinned public Supabase self-hosted configuration.', flush=True)
            run(['git', 'clone', '--quiet', '--depth', '1', '--branch', TAG,
                 '--filter=blob:none', '--sparse', 'https://github.com/supabase/supabase.git', str(checkout)], timeout=600)
            run(['git', 'sparse-checkout', 'set', 'docker'], cwd=checkout)
            if run(['git', 'rev-parse', 'HEAD'], cwd=checkout).stdout.strip() != COMMIT:
                raise RuntimeError('The Supabase release does not match the reviewed commit.')
            work = checkout / 'docker'
            env_file = work / '.env'
            private_file(env_file, (work / '.env.example').read_text())
            set_env(env_file, {**synthetic_settings(),
                               'POSTGRES_HOST': 'db', 'POSTGRES_PORT': '5432', 'POSTGRES_DB': 'postgres',
                               'SUPABASE_PUBLIC_URL': GATEWAY, 'API_EXTERNAL_URL': GATEWAY,
                               'SITE_URL': 'http://127.0.0.1:3301', 'ADDITIONAL_REDIRECT_URLS': 'http://127.0.0.1:3301/auth/confirm',
                               'PGRST_DB_SCHEMAS': 'public',
                               'ENABLE_EMAIL_SIGNUP': 'true', 'DISABLE_SIGNUP': 'false', 'ENABLE_EMAIL_AUTOCONFIRM': 'false',
                               'ENABLE_PHONE_SIGNUP': 'false', 'ENABLE_PHONE_AUTOCONFIRM': 'false'})
            anon = read_env(env_file, 'ANON_KEY')
            service_key = read_env(env_file, 'SERVICE_ROLE_KEY')
            compose = ['docker', 'compose', '--project-name', PROJECT, '--env-file', str(env_file)]
            base = run([*compose, '-f', str(work / 'docker-compose.yml'), 'config', '--format', 'json'], cwd=work)
            rendered = config_for_isolation(json.loads(base.stdout), root, run_id)
            config_path = work / 'wi-integration.json'
            private_file(config_path, json.dumps(rendered))
            command = [*compose, '-f', str(config_path)]
            normalized = json.loads(run([*command, 'config', '--format', 'json'], cwd=work).stdout)
            verify_config(normalized, root, run_id)
            # Repeat the read-only collision check immediately before creating resources.
            check_clean_names()
            resources_possible = True
            print('Starting disposable PostgreSQL and Auth.', flush=True)
            run([*command, 'up', '-d', '--wait', 'db', 'auth'], cwd=work, timeout=900)
            actual = docker('port', SERVICES['db'], '5432/tcp').stdout.strip()
            if actual != '127.0.0.1:58422':
                raise RuntimeError('Disposable PostgreSQL is not exclusively loopback-bound.')
            def psql(sql, *, transaction=False):
                args = ['exec', '-i', SERVICES['db'], 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt']
                if transaction:
                    args.append('--single-transaction')
                return docker(*args, data=sql).stdout.strip()
            if psql('show server_version_num;') != '170012':
                raise RuntimeError('Disposable database is not PostgreSQL 17.12.')
            psql("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key, name text);")
            preflight.check_migrations()
            pin_spec = importlib.util.spec_from_file_location('migration_pins', ROOT / 'scripts/apply_local_013.py')
            pins = importlib.util.module_from_spec(pin_spec)
            pin_spec.loader.exec_module(pins)
            names, hashes = (*pins.NAMES, pins.NAME_014), (*pins.HASHES, pins.HASH_014)
            migrations = []
            for name, expected in zip(names, hashes, strict=True):
                path = ROOT / 'supabase/migrations' / name
                if path.is_symlink():
                    raise RuntimeError('A pinned migration is a symlink: ' + name)
                content = path.read_bytes()
                if hashlib.sha256(content).hexdigest() != expected:
                    raise RuntimeError('A migration changed before execution: ' + name)
                migrations.append((name, content.decode('utf-8')))
            for name, content in migrations:
                print('Applying disposable migration ' + name[:12] + '.', flush=True)
                sql = content + "\ninsert into supabase_migrations.schema_migrations(version,name) values ('" + name[:12] + "','" + name[13:-4] + "');\n"
                psql(sql, transaction=True)
            ledger = psql("select string_agg(version,',' order by version) from supabase_migrations.schema_migrations;")
            if ledger != ','.join(name[:12] for name, _ in migrations):
                raise RuntimeError('Disposable migration ledger is incorrect.')
            psql("alter role authenticator set statement_timeout='8s';")
            print('PASS migrations 001–014 in disposable PostgreSQL 17.12.', flush=True)
            for name in ('onboarding_and_datasets.sql', 'generic_datasets.sql', 'generic_profile.sql', 'generic_group_totals.sql',
                         'generic_workflows.sql', 'generic_workflows_v2.sql', 'generic_advanced_execution.sql',
                         'commerce_import.sql', 'commerce_analytics.sql', 'commerce_workflows.sql',
                         'commerce_security.sql', 'commerce_reconciliation.sql'):
                print('Running disposable database regression ' + name + '.', flush=True)
                psql('\\set VERBOSITY verbose\n' + (ROOT / 'tests/db' / name).read_text())
                print('PASS ' + name, flush=True)
            print('Starting disposable PostgREST and API gateway.', flush=True)
            run([*command, 'up', '-d', '--wait', 'rest', 'api-gw'], cwd=work, timeout=900)
            if docker('port', SERVICES['api-gw'], '8000/tcp').stdout.strip() != '127.0.0.1:58421':
                raise RuntimeError('Disposable API gateway is not exclusively loopback-bound.')
            require_response(http('/auth/v1/health', api_key=anon), {200}, 'Auth health')
            require_response(http('/rest/v1/', api_key=anon, bearer=anon), {200}, 'PostgREST health')
            print('PASS real Auth and PostgREST health through local gateway.', flush=True)
            print('Running local HTTP authentication, RLS and analytics checks.', flush=True)
            run_integration_checks(psql, anon, service_key)
        finally:
            if resources_possible:
                earlier_error = sys.exc_info()[1]
                try:
                    cleanup(run_id)
                    print('PASS cleanup of resources bearing this run label.', flush=True)
                except RuntimeError as cleanup_error:
                    print('Cleanup failed:', str(cleanup_error), file=sys.stderr)
                    if earlier_error is None:
                        raise


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError, KeyError, OSError) as error:
        print('Integration stopped:', str(error), file=sys.stderr)
        sys.exit(1)
