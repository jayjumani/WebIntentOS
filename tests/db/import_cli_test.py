"""Integration test with synthetic CSVs and a disposable database."""
import csv
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

root = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('dataset_preflight', root / 'scripts' / 'inspect-dataset.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
spec = importlib.util.spec_from_file_location('import_dataset', root / 'scripts' / 'import-dataset.py')
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)
if os.environ.get('PGHOST') != '127.0.0.1':
    raise SystemExit('Synthetic importer test requires an explicitly configured local disposable server.')
workspace = uuid.uuid4()
subprocess.run(['psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c',
                f"insert into public.workspaces(id, name) values ('{workspace}', 'Synthetic CLI');"], check=True)
with tempfile.TemporaryDirectory() as directory:
    source = Path(directory)
    rows = {
        'customers': [['c1', 'Synthetic', 'nobody@example.invalid', 'City', 'State', 'test', '2026-01-01']],
        'products': [['pr1', 'Synthetic', 'test', 'sku1', '12.34', '5', 'true']],
        'orders': [['o1', 'c1', '2026-11-30', 'processing', 'web', '12.34', '0', '0', '0', '12.34', 'INR']],
        'order_items': [['i1', 'o1', 'pr1', '1', '12.34', '12.34']],
        'payments': [['p1', 'o1', 'test', '12.34', 'pending', '2026-11-30']],
    }
    for table, (primary, rest) in module.TABLES.items():
        with (source / f'{table}.csv').open('w', newline='', encoding='utf-8') as stream:
            writer = csv.writer(stream)
            writer.writerow([primary, *rest.split()])
            writer.writerows(rows.get(table, []))
    (source / 'manifest.json').write_text(json.dumps({
        'row_counts': {table: len(rows.get(table, [])) for table in module.TABLES},
        'table_dictionary': [{'table': table, 'rows': len(rows.get(table, [])), 'columns': [primary, *rest.split()]}
                             for table, (primary, rest) in module.TABLES.items()],
    }))
    before = hashlib.sha256((source / 'orders.csv').read_bytes()).hexdigest()
    env = os.environ.copy()
    env['SUPABASE_DB_URL'] = f"postgresql://{env['USER']}@127.0.0.1:{env['PGPORT']}/{env['PGDATABASE']}?sslmode=disable"
    connection = urlsplit(env['SUPABASE_DB_URL'])
    for run in range(2):
        args = ['import-dataset.py', str(source), '--workspace', str(workspace),
                '--report', str(source / f'report-{run}.json'), '--project-ref', 'a' * 20, '--confirm-nonproduction']
        # Only this disposable-server test replaces the hosted target gate; unit tests exercise the real gate.
        with patch.object(sys, 'argv', args), patch.dict(os.environ, env), \
             patch.object(importer, 'verified_target', return_value=(connection, parse_qs(connection.query))):
            if importer.main():
                raise AssertionError('Synthetic local import failed.')
    assert hashlib.sha256((source / 'orders.csv').read_bytes()).hexdigest() == before
    result = subprocess.run(['psql', '-X', '-q', '-t', '-A', '-c',
                             f"select count(*) from public.orders where workspace_id = '{workspace}'"],
                            capture_output=True, text=True, check=True)
    assert result.stdout.strip() == '1'
    customer = subprocess.run(['psql', '-X', '-q', '-t', '-A', '-c',
                               f"select c.name from public.orders o join public.customers c using (workspace_id, customer_id) where o.workspace_id = '{workspace}'"],
                              capture_output=True, text=True, check=True)
    assert customer.stdout.strip() == 'Synthetic'
    coverage = subprocess.run(['psql', '-X', '-q', '-t', '-A', '-c',
                               f"select report->'coverage'->'orders'->>'end' from app_private.import_runs where workspace_id = '{workspace}'"],
                              capture_output=True, text=True, check=True)
    assert coverage.stdout.strip() == '2026-11-30'
    print('Synthetic import CLI: staged promotion, safe rerun, and source preservation passed.')
