#!/usr/bin/env python3
"""Stage and transactionally promote a validated dataset into an empty demo workspace."""

import argparse
import csv
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

RULE_VERSION = 'preflight-3'
PRODUCTION_REF = 'ecmbbiaqykqxfbwknbck'
APPROVED_TARGETS = Path(__file__).resolve().parents[1] / '.import-approved-projects.json'
spec = importlib.util.spec_from_file_location('dataset_preflight', Path(__file__).with_name('inspect-dataset.py'))
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)


def verified_target(database_url, project_ref):
    """Require a locally approved project and its certificate-verified direct endpoint."""
    connection = urlsplit(database_url)
    options = parse_qs(connection.query, keep_blank_values=True)
    approved = json.loads(APPROVED_TARGETS.read_text(encoding='utf-8'))
    if (not isinstance(approved, list) or any(not isinstance(ref, str) for ref in approved)
            or not re.fullmatch(r'[a-z0-9]{20}', project_ref) or project_ref == PRODUCTION_REF
            or project_ref not in approved or connection.scheme not in ('postgres', 'postgresql')
            or connection.hostname != f'db.{project_ref}.supabase.co'
            or (connection.port or 5432) != 5432 or unquote(connection.username or '') != 'postgres'
            or connection.path != '/postgres' or connection.fragment
            or set(options) != {'sslmode', 'sslrootcert'}
            or options.get('sslmode') != ['verify-full'] or len(options.get('sslrootcert', [])) != 1
            or any(char in unquote(connection.password or '') for char in '\r\n\x00')):
        raise ValueError('Target is not an approved non-production direct endpoint')
    ca = Path(options['sslrootcert'][0])
    if not ca.is_absolute() or not ca.is_file() or not os.access(ca, os.R_OK):
        raise ValueError('Target requires a readable absolute CA certificate')
    return connection, options


def json_sql(value):
    encoded = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode().hex()
    return f"convert_from(decode('{encoded}', 'hex'), 'UTF8')::jsonb"


def read_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return [{'line': line, 'fields': row} for line, row in enumerate(csv.DictReader(stream), 2)]


def build_sql(workspace, run_id, fingerprint, report, orders, payments, customers=None):
    customers = customers or []
    # UUIDs and SHA-256 values have been parsed/generated locally; all source text is hex encoded.
    return f"""
\\set ON_ERROR_STOP on
begin;
select pg_advisory_xact_lock(hashtextextended('webintentos-import:{workspace}', 0));
do $verify$
begin
  if not exists (select 1 from public.workspaces where id = '{workspace}'::uuid) then
    raise exception 'workspace does not exist';
  end if;
  if exists (select 1 from app_private.import_runs where workspace_id = '{workspace}'::uuid and source_fingerprint <> '{fingerprint}') then
    raise exception 'workspace already has a different import';
  end if;
  if not exists (select 1 from app_private.import_runs where workspace_id = '{workspace}'::uuid) and
     (exists (select 1 from public.orders where workspace_id = '{workspace}'::uuid) or
      exists (select 1 from public.payments where workspace_id = '{workspace}'::uuid) or
      exists (select 1 from public.customers where workspace_id = '{workspace}'::uuid)) then
    raise exception 'workspace business tables are not empty';
  end if;
end $verify$;
insert into app_private.import_runs(id, workspace_id, source_fingerprint, validation_version, report)
values ('{run_id}'::uuid, '{workspace}'::uuid, '{fingerprint}', '{RULE_VERSION}', {json_sql(report)})
on conflict (workspace_id) do nothing;
insert into app_private.import_staging_rows(run_id, source_file, source_line, source_fields)
select '{run_id}'::uuid, 'customers.csv', (item->>'line')::integer, item->'fields'
from jsonb_array_elements({json_sql(customers)}) item
where exists (select 1 from app_private.import_runs where id = '{run_id}'::uuid);
insert into app_private.import_staging_rows(run_id, source_file, source_line, source_fields)
select '{run_id}'::uuid, 'orders.csv', (item->>'line')::integer, item->'fields'
from jsonb_array_elements({json_sql(orders)}) item
where exists (select 1 from app_private.import_runs where id = '{run_id}'::uuid);
insert into app_private.import_staging_rows(run_id, source_file, source_line, source_fields)
select '{run_id}'::uuid, 'payments.csv', (item->>'line')::integer, item->'fields'
from jsonb_array_elements({json_sql(payments)}) item
where exists (select 1 from app_private.import_runs where id = '{run_id}'::uuid);
insert into public.customers(workspace_id, customer_id, name)
select '{workspace}'::uuid, source_fields->>'customer_id', source_fields->>'name'
from app_private.import_staging_rows where run_id = '{run_id}'::uuid and source_file = 'customers.csv';
insert into public.orders(workspace_id, order_id, order_date, status, total_amount, currency, customer_id)
select '{workspace}'::uuid, source_fields->>'order_id', (source_fields->>'order_date')::date,
       source_fields->>'status', (source_fields->>'total_amount')::numeric, source_fields->>'currency', source_fields->>'customer_id'
from app_private.import_staging_rows where run_id = '{run_id}'::uuid and source_file = 'orders.csv';
insert into public.payments(workspace_id, payment_id, order_id, status, amount)
select '{workspace}'::uuid, source_fields->>'payment_id', source_fields->>'order_id', source_fields->>'status', (source_fields->>'amount')::numeric
from app_private.import_staging_rows where run_id = '{run_id}'::uuid and source_file = 'payments.csv';
do $reconcile$
begin
  if exists (select 1 from app_private.import_runs where id = '{run_id}'::uuid) and
     ((select count(*) from public.customers where workspace_id = '{workspace}'::uuid) <> {len(customers)} or
      (select count(*) from public.orders where workspace_id = '{workspace}'::uuid) <> {len(orders)} or
      (select count(*) from public.payments where workspace_id = '{workspace}'::uuid) <> {len(payments)}) then
    raise exception 'promoted counts do not match the staged source';
  end if;
end $reconcile$;
commit;
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--workspace', required=True, type=uuid.UUID)
    parser.add_argument('--report', required=True, type=Path, help='New restricted output file for the validation report')
    parser.add_argument('--project-ref', required=True, help='Previously approved non-production Supabase project reference')
    parser.add_argument('--confirm-nonproduction', action='store_true', required=True)
    args = parser.parse_args()
    database_url = os.environ.get('SUPABASE_DB_URL')
    if not database_url:
        print('SUPABASE_DB_URL is required; no connection was made.')
        return 2
    try:
        connection, options = verified_target(database_url, args.project_ref)
        # The directory is private to this process; originals are never changed.
        with tempfile.TemporaryDirectory(prefix='webintentos-import-') as tmp:
            snapshot = Path(tmp)
            for name in [f'{table}.csv' for table in preflight.TABLES] + ['manifest.json']:
                shutil.copyfile(args.source / name, snapshot / name)
            report = preflight.inspect(snapshot)
            manifest_digest = hashlib.sha256((snapshot / 'manifest.json').read_bytes()).hexdigest()
            if hashlib.sha256((args.source / 'manifest.json').read_bytes()).hexdigest() != manifest_digest:
                raise ValueError('Manifest changed while taking the snapshot')
            report['manifest_sha256'] = manifest_digest
            for filename, details in report['files'].items():
                if hashlib.sha256((args.source / filename).read_bytes()).hexdigest() != details['sha256']:
                    raise ValueError('Source changed while taking the snapshot')
            report['validation_version'] = RULE_VERSION
            report['target_workspace'] = str(args.workspace)
            # Never overwrite an existing report; it contains no source row values.
            descriptor = os.open(args.report, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
                json.dump(report, output, indent=2)
                output.write('\n')
            if report['blocking_errors']:
                print('Validation failed; no records were promoted. See the report.')
                return 1
            digests = {name: details['sha256'] for name, details in report['files'].items()}
            fingerprint = hashlib.sha256(json.dumps({'version': RULE_VERSION, 'files': digests, 'manifest': manifest_digest}, sort_keys=True).encode()).hexdigest()
            customer_rows = [{'line': row['line'], 'fields': {'customer_id': row['fields']['customer_id'], 'name': row['fields']['name']}} for row in read_rows(snapshot / 'customers.csv')]
            order_rows = read_rows(snapshot / 'orders.csv')
            payment_rows = read_rows(snapshot / 'payments.csv')
            sql = build_sql(args.workspace, uuid.uuid4(), fingerprint, report, order_rows, payment_rows, customer_rows)
            env = {name: value for name, value in os.environ.items() if not name.startswith('PG') and name != 'SUPABASE_DB_URL'}
            env.update({
                'PGHOST': connection.hostname, 'PGPORT': str(connection.port or 5432),
                'PGDATABASE': unquote(connection.path.lstrip('/')), 'PGUSER': unquote(connection.username),
                'PGSSLMODE': options.get('sslmode', ['prefer'])[0], 'PGCONNECT_TIMEOUT': '10',
                'PGAPPNAME': 'webintentos-import',
            })
            if 'sslrootcert' in options:
                env['PGSSLROOTCERT'] = options['sslrootcert'][0]
            passfile = snapshot / 'pgpass'
            def escape(value):
                return value.replace('\\', '\\\\').replace(':', '\\:')
            fields = [env['PGHOST'], env['PGPORT'], env['PGDATABASE'], env['PGUSER'], unquote(connection.password or '')]
            descriptor = os.open(passfile, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
                output.write(':'.join(escape(value) for value in fields) + '\n')
            env['PGPASSFILE'] = str(passfile)
            result = subprocess.run(['psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, check=False)
            if result.returncode:
                print('Import failed or was rejected; the database transaction was not reported as successful.')
                return 1
            print('Validated import committed, or an identical import was already present. The original files were unchanged.')
            return 0
    except (OSError, ValueError, csv.Error, json.JSONDecodeError):
        print('Import preparation failed; no successful promotion was reported.')
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
