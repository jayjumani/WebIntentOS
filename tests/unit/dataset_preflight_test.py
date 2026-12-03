import csv
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

path = Path(__file__).resolve().parents[2] / 'scripts' / 'inspect-dataset.py'
spec = importlib.util.spec_from_file_location('dataset_preflight', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PreflightTests(unittest.TestCase):
    def make_dataset(self, directory):
        source = Path(directory)
        counts = {}
        for table, (primary, rest) in module.TABLES.items():
            with (source / f'{table}.csv').open('w', newline='', encoding='utf-8') as stream:
                csv.writer(stream).writerow([primary, *rest.split()])
            counts[table] = 0
        (source / 'manifest.json').write_text(json.dumps({
            'row_counts': counts,
            'table_dictionary': [{'table': table, 'rows': 0, 'columns': [primary, *rest.split()]}
                                 for table, (primary, rest) in module.TABLES.items()],
        }), encoding='utf-8')
        return source

    def test_empty_files_are_inspected_without_import(self):
        with tempfile.TemporaryDirectory() as directory:
            result = module.inspect(self.make_dataset(directory))
            self.assertEqual(result['blocking_errors'], 0)
            self.assertEqual(result['report_scope'], 'validation_only_no_import_outcome')
            self.assertEqual(len(result['files']), 13)
            self.assertEqual(result['source_timezone'], 'unknown')

    def test_invalid_order_has_no_raw_data_in_report(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.make_dataset(directory)
            with (source / 'orders.csv').open('a', newline='', encoding='utf-8') as stream:
                csv.writer(stream).writerow(['synthetic-private-id', 'missing', '2026-02-30', 'processing',
                                             'web', '10', '0', '0', '0', '-1', 'INR'])
            result = module.inspect(source)
            self.assertGreater(result['blocking_errors'], 0)
            self.assertIn('foreign_key:customer_id', result['issue_counts'])
            self.assertIn('date:order_date', result['issue_counts'])
            self.assertIn('decimal:total_amount', result['issue_counts'])
            self.assertNotIn('synthetic-private-id', json.dumps(result))


if __name__ == '__main__':
    unittest.main()
