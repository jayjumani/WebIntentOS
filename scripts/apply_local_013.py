"""Explicit, fail-closed migration 013 operation for the isolated local stack.

Do not invoke with --apply-013 until the operation and checksum are approved.
Never reads .env.local or connects to a hosted database.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'supabase/migrations'
WORKDIR = ROOT / 'local-supabase'
STAGED = WORKDIR / 'supabase/migrations'
CLI = ROOT / 'node_modules/.bin/supabase'
DB_CONTAINER = 'supabase_db_webintentos-isolated-local'
NAMES = (
    '202612010001_workspace_and_data.sql', '202612010002_import_staging.sql',
    '202612010003_read_workflows.sql', '202612010004_workspace_onboarding_and_datasets.sql',
    '202612010005_flat_commerce_import.sql', '202612010006_commerce_analytics.sql',
    '202612010007_commerce_workflows.sql', '202612010008_commerce_reconciliation.sql',
    '202612010009_generic_datasets.sql', '202612010010_generic_dataset_analytics.sql',
    '202612010011_generic_group_totals.sql', '202612010012_generic_workflows.sql',
    '202612010013_generic_advanced_analytics.sql',
)
HASH_013 = '36a193c5e58514714b982ec82fb5db2e746935e5a421d62ee16e118e3c86bc10'
NAME_014 = '202612010014_generic_advanced_execution.sql'
HASH_014 = '8b1810586a37aa438133fa12712a28266faf55aeaf33f6d33c1617e1a4df672d'
HASHES = (
    '9a9fbde9e5b0f3e3d1fd1745de47cd89ac1b99cde3bcb2bb1fc16ebf805cded3',
    'c2d3740201852407ae955228acc13d813a999e644c2fcd918d94da2cfdca301e',
    '8d8b0064fa9dfd2591b2caf7f2a48413e6d75ade4f6036c3ce86521dca291fb1',
    'e5eb743145bd3b24ec2c99b7c39805a6bc1261b7b4bde5e9abb8ee221ced1de9',
    'b9abcc26deab1ece23e458019f3a93deae5550ae558e353b6fe6802fbf3b7415',
    '96169169e2bac260fd75e400da4462ee7fc249abab246e4e249d47da18d5bd25',
    'f75d89d00f460f907eb23b5b4359cbe6289e4e60592be35d1e77ba54caa1d443',
    '6b16a21e7a192fa0ef776cae41a6931386a9d60ce8c7cd864d6eabe5bc8ac899',
    '8075a776d380cd5be30d6551d585b0a41dc1bdb16e2e15d4e36878fb1ca89753',
    '731cc3059d6f26458fd2be19ea7aa5ceb1a2f29274d932fbee4971f72860cced',
    'ee7342fd40f6574eb767e05d9f8b6535dc534579e36ba830d1375302228c9bad',
    '0d4848e374b2e365faa05309345478ed9dfcc7a95cd42e147e86aceee646a95c',
    HASH_013,
)
LOCAL_ENV = {
    'PATH': os.environ.get('PATH', '/usr/bin:/bin:/usr/sbin:/sbin'),
    'HOME': str(Path.home()),
    'DOCKER_HOST': 'unix://' + str(Path.home() / '.docker/run/docker.sock'),
    'LC_ALL': 'C',
    'SUPABASE_TELEMETRY_DISABLED': '1',
}


def digest(path):
    if path.is_symlink() or not path.is_file():
        raise RuntimeError(f'Missing or unsafe migration file: {path.name}')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(args, *, input_text=None):
    result = subprocess.run(args, cwd=ROOT, env=LOCAL_ENV, input=input_text, text=True, capture_output=True, timeout=120)
    if result.returncode:
        # CLI output can contain local connection credentials.
        raise RuntimeError(f'Guarded local operation failed at {Path(args[0]).name}; no raw output was printed.')
    return result.stdout


def validate_files():
    if SOURCE.is_symlink() or STAGED.is_symlink():
        raise RuntimeError('Migration directories must not be symbolic links.')
    actual = tuple(sorted(path.name for path in SOURCE.glob('*.sql')))
    if actual not in (NAMES, (*NAMES, NAME_014)):
        raise RuntimeError('Source migration list is not the reviewed 001–013 or 001–014 sequence.')
    if actual[-1] == NAME_014 and digest(SOURCE / NAME_014) != HASH_014:
        raise RuntimeError('Migration 014 does not match the reviewed SHA-256 checksum.')
    if digest(SOURCE / NAMES[-1]) != HASHES[-1]:
        raise RuntimeError('Target migration does not match the reviewed SHA-256 checksum.')
    staged = tuple(sorted(path.name for path in STAGED.glob('*.sql')))
    if staged not in (NAMES[:-1], NAMES):
        raise RuntimeError('Staged migrations are not exactly 001–012 or 001–013.')
    for name, expected in zip(NAMES[:-1], HASHES[:-1], strict=True):
        if digest(SOURCE / name) != expected or digest(STAGED / name) != expected:
            raise RuntimeError(f'Staged migration differs from source: {name}')
    if staged == NAMES and digest(STAGED / NAMES[-1]) != HASHES[-1]:
        raise RuntimeError('Staged target migration differs from the reviewed checksum.')


def validate_status(output):
    values = {}
    for line in output.splitlines():
        if '=' in line:
            key, value = line.split('=', 1)
            values[key.strip()] = value.strip().strip('"\'')
    try:
        url = urlsplit(values['DB_URL'])
        port = url.port
        api = urlsplit(values['API_URL'])
        api_port = api.port
    except (KeyError, ValueError) as error:
        raise RuntimeError('Local Supabase status did not report a valid database endpoint.') from error
    if url.scheme not in ('postgres', 'postgresql') or url.hostname not in ('127.0.0.1', 'localhost') or port != 55422 or url.path != '/postgres':
        raise RuntimeError('Supabase CLI is not targeting the isolated local database.')
    if api.scheme != 'http' or api.hostname not in ('127.0.0.1', 'localhost') or api_port != 55421 or api.username or api.password:
        raise RuntimeError('Supabase CLI is not targeting the isolated local gateway.')


def ledger():
    sql = "select string_agg(version,',' order by version) from supabase_migrations.schema_migrations;"
    return run(['docker', 'exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', DB_CONTAINER,
                'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', sql]).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply-013', action='store_true', help='Apply reviewed migration to the guarded local stack')
    args = parser.parse_args()
    validate_files()
    print('Reviewed migration 013 SHA-256:', HASH_013)
    if not args.apply_013:
        print('File-only preflight passed. No database connection or migration was attempted.')
        return
    if not CLI.is_file() or not shutil.which('docker'):
        raise RuntimeError('Local Supabase CLI or Docker is unavailable.')
    identity = run(['docker', 'inspect', '--format',
                    '{{.Name}} {{.State.Running}}', DB_CONTAINER]).strip()
    if identity != '/' + DB_CONTAINER + ' true':
        raise RuntimeError('The expected isolated database container is not running.')
    ports = run(['docker', 'port', DB_CONTAINER, '5432/tcp']).strip()
    if not re.fullmatch(r'(?:127\.0\.0\.1|localhost):55422', ports):
        raise RuntimeError('The isolated database is not published exclusively on the expected loopback port.')
    validate_status(run([str(CLI), 'status', '--workdir', str(WORKDIR), '--output', 'env']))
    expected_before = ','.join(name[:12] for name in NAMES[:-1])
    if ledger() != expected_before:
        raise RuntimeError('Local migration ledger is not exactly 001–012; nothing was applied.')
    destination = STAGED / NAMES[-1]
    if not destination.exists():
        with destination.open('xb') as output:
            output.write((SOURCE / NAMES[-1]).read_bytes())
    validate_files()
    # Only the previously verified local workdir is used; no --linked or --db-url.
    run([str(CLI), 'migration', 'up', '--workdir', str(WORKDIR)])
    expected_after = ','.join(name[:12] for name in NAMES)
    if ledger() != expected_after:
        raise RuntimeError('Migration command returned but the expected local ledger could not be verified.')
    check = run(['docker', 'exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', DB_CONTAINER,
                 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc',
                 """select count(*)=2 and coalesce(bool_and(prosecdef
                   and not has_function_privilege('anon',oid,'execute')
                   and not has_function_privilege('authenticated',oid,'execute')
                   and has_function_privilege('service_role',oid,'execute')),false)
                   from pg_proc where oid in (
                     to_regprocedure('public.wi_generic_run_v2(uuid,uuid,uuid,text,text,date,text,jsonb,boolean,uuid)'),
                     to_regprocedure('public.wi_generic_workflow_detail_v2(uuid,uuid,uuid)'));"""]).strip()
    if check != 't':
        raise RuntimeError('Local ledger contains 013 but v2 RPC security or privileges could not be verified.')
    print('PASS local migration 013 recorded and v2 RPC privileges verified.')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
