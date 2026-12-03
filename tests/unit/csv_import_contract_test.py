"""Exercise versioned synthetic CSV examples; this is not the application parser."""

import copy
import csv
import io
import json
import re
import runpy
import unittest
import uuid
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = json.loads((ROOT / 'contracts/csv-import/v1.json').read_text(encoding='utf-8'))
FIXTURES = ROOT / 'tests/fixtures/csv-import/v1'
EXPECTED_REQUIRED = {
    'customers.csv': {'customer_id', 'name'},
    'orders.csv': {'order_id', 'customer_id', 'order_date', 'status', 'total_amount', 'currency'},
    'payments.csv': {'payment_id', 'order_id', 'status', 'amount'},
}


def malformed_quote_line(text):
    """Check CSV quoting before csv.reader, which permits quotes in unquoted fields."""
    state, index, line, start = 'start', 0, 1, 1
    while index < len(text):
        char = text[index]
        if char in '\r\n':
            if char == '\r' and index + 1 < len(text) and text[index + 1] == '\n':
                index += 1
            elif char == '\r' and state != 'quoted':
                return start
            line += 1
            if state != 'quoted':
                state, start = 'start', line
        elif state == 'quoted':
            if char == '"':
                state = 'closed'
        elif state == 'closed':
            if char == '"':
                state = 'quoted'
            elif char == ',':
                state = 'start'
            else:
                return start
        elif char == ',':
            state = 'start'
        elif char == '"':
            if state != 'start':
                return start
            state = 'quoted'
        else:
            state = 'unquoted'
        index += 1
    return start if state == 'quoted' else None


def reference_validate(files, contract=CONTRACT):
    """Small test oracle for the published fixtures, not an upload implementation."""
    previous_limit = csv.field_size_limit()
    try:
        csv.field_size_limit(max(previous_limit, contract['limits']['fileBytes']))
        return _reference_validate(files, contract)
    finally:
        csv.field_size_limit(previous_limit)


def _reference_validate(files, contract):
    errors, rows = [], {}
    limit = contract['limits']['reportedErrors']
    total_errors = 0

    def error(name, line, rule):
        nonlocal total_errors
        total_errors += 1
        if len(errors) < limit:
            errors.append({'file': name, 'line': line, 'rule': rule})

    if set(files) != set(contract['files']):
        error(None, None, 'FILE_SET')
    if sum(map(len, files.values())) > contract['limits']['combinedBytes']:
        error(None, None, 'COMBINED_SIZE')
    for name, definition in contract['files'].items():
        raw = files.get(name)
        if raw is None:
            continue
        if len(raw) > contract['limits']['fileBytes']:
            error(name, None, 'FILE_SIZE')
            continue
        line = 1
        try:
            text = raw.decode('utf-8-sig')
            quote_error = malformed_quote_line(text)
            if quote_error is not None:
                error(name, quote_error, 'CSV_QUOTING')
                continue
            stream = io.StringIO(text, newline='')
            reader = csv.reader(stream, strict=True)
            header = next(reader, [])
            allowed = definition['columns']
            if (not header or len(set(header)) != len(header)
                    or any(column not in allowed for column in header)
                    or any(column not in header for column, spec in allowed.items() if spec['required'])):
                error(name, 1, 'HEADER')
                continue
            rows[name] = []
            seen = set()
            record_count = 0
            while True:
                line = reader.line_num + 1
                try:
                    values = next(reader)
                except StopIteration:
                    break
                record_count += 1
                if record_count > contract['limits']['rowsPerFile']:
                    error(name, line, 'ROW_LIMIT')
                    break
                if len(values) != len(header):
                    error(name, line, 'COLUMN_COUNT')
                    continue
                row = dict(zip(header, values))
                rows[name].append((line, row))
                for column, value in row.items():
                    spec = allowed[column]
                    if '\x00' in value:
                        error(name, line, 'NUL')
                    if not value or (spec['required'] and not value.strip()):
                        if spec['required']:
                            error(name, line, 'REQUIRED')
                        continue
                    if spec['type'] == 'date':
                        try:
                            if date.fromisoformat(value).isoformat() != value:
                                raise ValueError()
                        except ValueError:
                            error(name, line, 'DATE')
                    if spec['type'] == 'decimal' and not re.fullmatch(contract['decimalPattern'], value):
                        error(name, line, 'DECIMAL')
                    if 'allowed' in spec and value not in spec['allowed']:
                        error(name, line, 'STATUS')
                key = row.get(definition['primaryKey'])
                if key and key in seen:
                    error(name, line, 'DUPLICATE_KEY')
                seen.add(key)
        except UnicodeDecodeError:
            error(name, None, 'UTF8')
        except csv.Error:
            error(name, line, 'CSV')

    if total_errors == 0 and sum(len(items) for items in rows.values()) < contract['minimumTotalDataRows']:
        error(None, None, contract['emptyImportError'])

    for name, definition in contract['files'].items():
        for reference in definition.get('references', []):
            if reference['file'] not in rows:
                continue
            parents = {row.get(reference['target']) for _, row in rows[reference['file']]}
            for line, row in rows.get(name, []):
                value = row.get(reference['column'])
                if value and value not in parents:
                    error(name, line, 'REFERENCE')
    return {'errors': errors, 'totalErrors': total_errors, 'truncated': total_errors > len(errors)}


class CsvImportContractTests(unittest.TestCase):
    def setUp(self):
        self.files = {name: (FIXTURES / 'valid' / name).read_bytes() for name in CONTRACT['files']}

    def rules(self, result):
        return {item['rule'] for item in result['errors']}

    def test_version_and_approved_limits(self):
        self.assertEqual(CONTRACT['version'], '1.0.0')
        self.assertEqual(CONTRACT['minimumTotalDataRows'], 1)
        self.assertEqual(CONTRACT['emptyImportError'], 'EMPTY_IMPORT')
        self.assertEqual(CONTRACT['limits'], {'fileBytes': 5 * 1024 * 1024,
            'combinedBytes': 15 * 1024 * 1024, 'rowsPerFile': 10000,
            'chunkBytes': 256 * 1024, 'previewRowsPerFile': 20, 'reportedErrors': 100})
        self.assertEqual(set(CONTRACT['files']), {'customers.csv', 'orders.csv', 'payments.csv'})

    def test_required_columns_match_independent_schema(self):
        self.assertEqual(set(CONTRACT['files']), set(EXPECTED_REQUIRED))
        for name, expected in EXPECTED_REQUIRED.items():
            with self.subTest(file=name):
                columns = CONTRACT['files'][name]['columns']
                self.assertEqual({field for field, spec in columns.items() if spec['required']}, expected)

    def test_each_independently_required_header_cannot_be_omitted(self):
        for name, required in EXPECTED_REQUIRED.items():
            original = list(csv.reader(io.StringIO(self.files[name].decode('utf-8'), newline='')))
            for field in sorted(required):
                with self.subTest(file=name, field=field):
                    index = original[0].index(field)
                    output = io.StringIO(newline='')
                    writer = csv.writer(output, lineterminator='\n')
                    writer.writerows([row[:index] + row[index + 1:] for row in original])
                    files = dict(self.files)
                    files[name] = output.getvalue().encode()
                    errors = reference_validate(files)['errors']
                    self.assertIn({'file': name, 'line': 1, 'rule': 'HEADER'}, errors)

    def test_header_only_import_rejected_but_individual_empty_files_are_allowed(self):
        files = {name: (','.join(sorted(fields)) + '\n').encode()
                 for name, fields in EXPECTED_REQUIRED.items()}
        self.assertEqual(reference_validate(files)['errors'],
                         [{'file': None, 'line': None, 'rule': 'EMPTY_IMPORT'}])
        files['customers.csv'] += b'c-1,A\n'
        self.assertEqual(reference_validate(files)['errors'], [])

    def test_import_paths_require_same_transaction_advisory_lock_before_checks(self):
        workspace = uuid.UUID('12345678-1234-5678-9abc-def012345678')
        importer = runpy.run_path(str(ROOT / 'scripts/import-dataset.py'))
        sql = importer['build_sql'](workspace, uuid.UUID(int=1), 'a' * 64, {}, [], [], [])
        lock = f"select pg_advisory_xact_lock(hashtextextended('webintentos-import:{workspace}', 0));"
        self.assertIn(lock, sql)
        self.assertLess(sql.index('begin;'), sql.index(lock))
        self.assertLess(sql.index(lock), sql.index('do $verify$'))
        self.assertLess(sql.index(lock), sql.index('insert into app_private.import_runs'))
        spec = (ROOT / 'docs/CSV_UPLOAD_SPEC.md').read_text(encoding='utf-8')
        browser_lock = "select pg_advisory_xact_lock(hashtextextended('webintentos-import:' || workspace_id::text, 0));"
        self.assertIn(browser_lock, spec)
        self.assertIn('before checking workspace emptiness', spec)

    def test_synthetic_full_files_include_quoted_text_large_decimal_and_split_payments(self):
        self.assertEqual(reference_validate(self.files)['totalErrors'], 0)
        self.assertIn(b'12345678901234567890.12', self.files['orders.csv'])
        self.assertEqual(self.files['payments.csv'].count(b',o-1,'), 2)

    def test_duplicate_and_cross_file_reference(self):
        self.files['orders.csv'] = (FIXTURES / 'invalid/orders_duplicate.csv').read_bytes()
        self.files['payments.csv'] = (FIXTURES / 'invalid/payments_missing_order.csv').read_bytes()
        self.assertTrue({'DUPLICATE_KEY', 'REFERENCE'} <= self.rules(reference_validate(self.files)))

    def test_orders_cannot_reference_missing_customers(self):
        self.files['orders.csv'] = (b'order_id,customer_id,order_date,status,total_amount,currency\n'
                                    b'o-1,missing,2026-11-30,processing,1,INR\n')
        result = reference_validate(self.files)
        self.assertIn({'file': 'orders.csv', 'line': 2, 'rule': 'REFERENCE'}, result['errors'])

    def test_invalid_date_order_status_and_decimal(self):
        self.files['orders.csv'] = (FIXTURES / 'invalid/orders_invalid_values.csv').read_bytes()
        self.assertTrue({'DATE', 'STATUS', 'DECIMAL'} <= self.rules(reference_validate(self.files)))

    def test_header_file_set_encoding_and_malformed_csv(self):
        for customers, rule, line in (
            (b'customer_id,customer_id,name\nc-1,c-1,A\nc-2,c-2,B\n', 'HEADER', 1),
            (b'customer_id,name,unexpected\nc-1,A,x\nc-2,B,x\n', 'HEADER', 1),
            (b'customer_id\nc-1\nc-2\n', 'HEADER', 1),
            (b'customer_id,name\nc-1,\xff\nc-2,B\n', 'UTF8', None),
            (b'customer_id,name\nc-1,"unclosed\nc-2,B\n', 'CSV_QUOTING', 2),
        ):
            with self.subTest(customers=customers):
                self.files['customers.csv'] = customers
                self.assertEqual(reference_validate(self.files)['errors'],
                                 [{'file': 'customers.csv', 'line': line, 'rule': rule}])
        self.assertEqual(reference_validate({})['errors'],
                         [{'file': None, 'line': None, 'rule': 'FILE_SET'}])

    def test_unescaped_quote_is_rejected_and_quoted_fields_are_valid(self):
        self.files['customers.csv'] = (FIXTURES / 'invalid/customers_unescaped_quote.csv').read_bytes()
        self.assertEqual(reference_validate(self.files)['errors'],
                         [{'file': 'customers.csv', 'line': 2, 'rule': 'CSV_QUOTING'}])
        self.files['customers.csv'] = b'customer_id,name\nc-1,"A, ""Quoted"" Name"\nc-2,Second\n'
        self.assertEqual(reference_validate(self.files)['errors'], [])

    def test_duplicate_customers_and_payments_are_rejected(self):
        for name, row in (
            ('customers.csv', b'c-1,Another,,,,,\n'),
            ('payments.csv', b'p-1,o-1,pending,1,,\n'),
        ):
            with self.subTest(file=name):
                files = dict(self.files)
                files[name] += row
                errors = reference_validate(files)['errors']
                self.assertEqual([e['rule'] for e in errors], ['DUPLICATE_KEY'])

    def test_reordered_headers_and_nul(self):
        self.files['customers.csv'] = b'name,customer_id\nFirst,c-1\nSecond,c-2\n'
        self.assertEqual(reference_validate(self.files)['errors'], [])
        self.files['customers.csv'] = b'name,customer_id\nFi\x00rst,c-1\nSecond,c-2\n'
        self.assertEqual(reference_validate(self.files)['errors'],
                         [{'file': 'customers.csv', 'line': 2, 'rule': 'NUL'}])

    def test_actual_row_limit_is_inclusive(self):
        limit = CONTRACT['limits']['rowsPerFile']
        prefix = b'customer_id,name\nc-1,First\nc-2,Second\n'
        other_rows = ''.join(f'c-{i},Sample\n' for i in range(3, limit + 1)).encode()
        self.files['customers.csv'] = prefix + other_rows
        self.assertEqual(reference_validate(self.files)['errors'], [])
        self.files['customers.csv'] += b'c-extra,Sample\n'
        self.assertEqual(reference_validate(self.files)['errors'],
                         [{'file': 'customers.csv', 'line': limit + 2, 'rule': 'ROW_LIMIT'}])

    def test_actual_byte_limits_are_inclusive(self):
        limit = CONTRACT['limits']['fileBytes']
        headers = {
            'customers.csv': b'customer_id,name\n',
            'orders.csv': b'order_id,customer_id,order_date,status,total_amount,currency\n',
            'payments.csv': b'payment_id,order_id,status,amount,method\n',
        }
        def row_prefix(name, number):
            if name == 'customers.csv':
                return f'c-{number},'.encode()
            if name == 'orders.csv':
                return f'o-{number},c-{number},2026-11-30,processing,1,'.encode()
            return f'p-{number},o-{number},pending,1,'.encode()

        files = {}
        for name, header in headers.items():
            first_rows = b''.join(row_prefix(name, i) + b'x' * 52000 + b'\n' for i in range(1, 100))
            prefix = header + first_rows + row_prefix(name, 100)
            last_length = limit - len(prefix) - 1
            self.assertGreater(last_length, 0)
            self.assertLess(last_length, csv.field_size_limit())
            files[name] = prefix + b'x' * last_length + b'\n'
        self.assertEqual(sum(map(len, files.values())), CONTRACT['limits']['combinedBytes'])
        self.assertEqual(reference_validate(files)['errors'], [])
        files['customers.csv'] += b'x'
        self.assertEqual(self.rules(reference_validate(files)), {'COMBINED_SIZE', 'FILE_SIZE'})

    def test_one_field_may_reach_the_file_limit(self):
        limit = CONTRACT['limits']['fileBytes']
        prefix = b'customer_id,name\nc-1,'
        suffix = b'\nc-2,Second\n'
        self.files['customers.csv'] = prefix + b'x' * (limit - len(prefix) - len(suffix)) + suffix
        self.assertEqual(reference_validate(self.files)['errors'], [])

    def test_limits_and_bounded_safe_error_response(self):
        small = copy.deepcopy(CONTRACT)
        small['limits'].update(fileBytes=100, combinedBytes=1000, rowsPerFile=1, reportedErrors=2)
        self.files['customers.csv'] = b'customer_id,name\nc-1,A\nc-2,B\n'
        self.files['orders.csv'] = b'order_id,customer_id,order_date,status,total_amount,currency\n' + b'x' * 110
        self.files['payments.csv'] = b'payment_id,order_id,status,amount\np-1,o-1,secret-value,nope\n'
        result = reference_validate(self.files, small)
        self.assertIn('ROW_LIMIT', self.rules(result))
        self.assertIn('FILE_SIZE', self.rules(result))
        self.assertTrue(result['truncated'])
        self.assertLessEqual(len(result['errors']), 2)
        self.assertNotIn('secret-value', json.dumps(result))
        small['limits']['combinedBytes'] = 1
        self.assertIn('COMBINED_SIZE', self.rules(reference_validate(self.files, small)))

    def test_status_sets_are_exact_and_distinct(self):
        order = CONTRACT['files']['orders.csv']['columns']['status']['allowed']
        payment = CONTRACT['files']['payments.csv']['columns']['status']['allowed']
        self.assertEqual(set(order), {'cancelled', 'delivered', 'processing', 'returned', 'shipped'})
        self.assertEqual(set(payment), {'captured', 'failed', 'pending', 'refunded'})
        self.assertNotIn('pending', order)

    def test_bom_crlf_multiline_fields_and_error_start_line(self):
        self.files['customers.csv'] = (b'\xef\xbb\xbfcustomer_id,name\r\n'
                                       b'c-1,"First\r\nLast"\r\nc-2,Second\r\n')
        self.assertEqual(reference_validate(self.files)['totalErrors'], 0)
        self.files['customers.csv'] += b'c-3,\r\n'
        result = reference_validate(self.files)
        self.assertIn({'file': 'customers.csv', 'line': 5, 'rule': 'REQUIRED'}, result['errors'])

    def test_decimal_and_date_reject_non_contract_forms(self):
        for amount in ('-1', '+1', '1e3', 'NaN', 'Infinity', '1.2.3', ' 1'):
            with self.subTest(amount=amount):
                self.files['payments.csv'] = f'payment_id,order_id,status,amount\np-1,o-1,pending,{amount}\n'.encode()
                self.assertIn('DECIMAL', self.rules(reference_validate(self.files)))
        self.files['payments.csv'] = (b'payment_id,order_id,status,amount,paid_at\n'
                                      b'p-1,o-1,pending,1,2026-11-30T00:00:00Z\n')
        self.assertIn('DATE', self.rules(reference_validate(self.files)))

    def test_allowed_status_values_pass_without_inventing_amount_relationships(self):
        for status in CONTRACT['files']['payments.csv']['columns']['status']['allowed']:
            with self.subTest(status=status):
                self.files['payments.csv'] = f'payment_id,order_id,status,amount\np-1,o-1,{status},0.01\n'.encode()
                self.assertEqual(reference_validate(self.files)['totalErrors'], 0)
        for status in CONTRACT['files']['orders.csv']['columns']['status']['allowed']:
            with self.subTest(status=status):
                self.files['orders.csv'] = (f'order_id,customer_id,order_date,status,total_amount,currency\n'
                                            f'o-1,c-1,2026-11-30,{status},1,INR\n').encode()
                self.assertEqual(reference_validate(self.files)['totalErrors'], 0)


if __name__ == '__main__':
    unittest.main()
