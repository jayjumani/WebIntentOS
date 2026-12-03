"""Run only against a disposable database after applying both migrations."""
import importlib.util
import os
import subprocess
import uuid
from pathlib import Path

path = Path(__file__).resolve().parents[2] / 'scripts' / 'import-dataset.py'
spec = importlib.util.spec_from_file_location('import_dataset', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def psql(sql, success=True):
    result = subprocess.run(['psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'], input=sql,
                            text=True, capture_output=True, env=os.environ.copy(), check=False)
    if (result.returncode == 0) != success:
        raise AssertionError(f'Unexpected psql result: {result.stderr}')
    return result.stdout.strip()


def test_import():
    workspace = uuid.uuid4()
    psql(f"insert into public.workspaces(id, name) values ('{workspace}', 'Synthetic import');")
    orders = [{'line': 2, 'fields': {'order_id': 'synthetic-1', 'order_date': '2026-11-30',
                                      'status': "processing'); DROP TABLE public.orders; --",
                                      'total_amount': '123456789.12', 'currency': 'INR'}}]
    payments = [{'line': 2, 'fields': {'payment_id': 'synthetic-p1', 'order_id': 'synthetic-1', 'status': 'pending', 'amount': '123456789.12'}}]
    report = {'kind': 'synthetic fixture'}
    digest = 'a' * 64
    psql(module.build_sql(workspace, uuid.uuid4(), digest, report, orders, payments))
    psql(module.build_sql(workspace, uuid.uuid4(), digest, report, orders, payments))
    assert psql(f"select count(*) from public.orders where workspace_id = '{workspace}'") == '1'
    assert psql(f"select count(*) from public.payments where workspace_id = '{workspace}'") == '1'
    assert psql(f"select total_amount::text from public.orders where workspace_id = '{workspace}'") == '123456789.12'
    psql(module.build_sql(workspace, uuid.uuid4(), 'b' * 64, report, orders, payments), success=False)
    assert psql(f"select count(*) from public.orders where workspace_id = '{workspace}'") == '1'
    empty = uuid.uuid4()
    psql(f"insert into public.workspaces(id, name) values ('{empty}', 'Synthetic rollback');")
    bad = [{'line': 2, 'fields': {'payment_id': 'p', 'order_id': 'missing', 'status': 'pending', 'amount': '10.00'}}]
    psql(module.build_sql(empty, uuid.uuid4(), digest, report, orders, bad), success=False)
    assert psql(f"select count(*) from public.orders where workspace_id = '{empty}'") == '0'
    assert psql(f"select count(*) from app_private.import_runs where workspace_id = '{empty}'") == '0'
    print('Synthetic import: exact money, safe source text, rerun, conflict and rollback passed.')


if __name__ == '__main__':
    test_import()
