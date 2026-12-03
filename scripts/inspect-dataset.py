#!/usr/bin/env python3
"""Read-only source validation. This command never stages or imports data."""

import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, getcontext
from pathlib import Path

TABLES = {
    'customers': ('customer_id', 'name email city state segment created_at'),
    'products': ('product_id', 'name category sku unit_price cost_price active'),
    'orders': ('order_id', 'customer_id order_date status channel subtotal discount_amount shipping_fee tax_amount total_amount currency'),
    'order_items': ('order_item_id', 'order_id product_id quantity unit_price line_total'),
    'payments': ('payment_id', 'order_id method amount status paid_at'),
    'shipments': ('shipment_id', 'order_id carrier tracking_number shipped_at delivered_at status'),
    'tracking_events': ('event_id', 'shipment_id event_time event_type location description'),
    'refunds': ('refund_id', 'order_id amount reason status requested_at processed_at'),
    'support_tickets': ('ticket_id', 'customer_id order_id created_at category priority status subject'),
    'inventory': ('product_id', 'warehouse_id on_hand reserved reorder_level updated_at'),
    'scenarios': ('scenario_id', 'scenario_type description entity_ids'),
    'approval_requests': ('approval_id', 'action_type entity_id requested_by amount reason status created_at approved_by approved_at executed_at'),
    'investigations': ('investigation_id', 'user_query title intent created_at status result_summary layout_key'),
}
OPTIONAL = {
    ('shipments', 'delivered_at'), ('refunds', 'processed_at'), ('scenarios', 'entity_ids'),
    ('approval_requests', 'amount'), ('approval_requests', 'approved_by'),
    ('approval_requests', 'approved_at'), ('approval_requests', 'executed_at'),
}
DATES = {
    'customers': 'created_at', 'orders': 'order_date', 'payments': 'paid_at',
    'shipments': 'shipped_at delivered_at', 'tracking_events': 'event_time',
    'refunds': 'requested_at processed_at', 'support_tickets': 'created_at',
}
TIMESTAMPS = {'inventory': 'updated_at', 'approval_requests': 'created_at approved_at executed_at', 'investigations': 'created_at'}
DECIMALS = {
    'products': 'unit_price cost_price', 'orders': 'subtotal discount_amount shipping_fee tax_amount total_amount',
    'order_items': 'unit_price line_total', 'payments': 'amount', 'refunds': 'amount', 'approval_requests': 'amount',
}
INTEGERS = {'order_items': 'quantity', 'inventory': 'on_hand reserved reorder_level'}
FOREIGN_KEYS = [
    ('orders', 'customer_id', 'customers', 'customer_id'),
    ('order_items', 'order_id', 'orders', 'order_id'),
    ('order_items', 'product_id', 'products', 'product_id'),
    ('payments', 'order_id', 'orders', 'order_id'),
    ('shipments', 'order_id', 'orders', 'order_id'),
    ('tracking_events', 'shipment_id', 'shipments', 'shipment_id'),
    ('refunds', 'order_id', 'orders', 'order_id'),
    ('support_tickets', 'customer_id', 'customers', 'customer_id'),
    ('support_tickets', 'order_id', 'orders', 'order_id'),
    ('inventory', 'product_id', 'products', 'product_id'),
]


def inspect(source):
    report = {'kind': 'read_only_preflight_not_an_import', 'source_timezone': 'unknown', 'files': {}, 'issues': []}
    tables = {}

    def issue(table, line, rule, severity='error'):
        report['issues'].append({'file': table + '.csv', 'line': line, 'rule': rule, 'severity': severity})

    manifest_path = source / 'manifest.json'
    manifest_bytes = manifest_path.read_bytes()
    report['manifest_sha256'] = hashlib.sha256(manifest_bytes).hexdigest()
    manifest = json.loads(manifest_bytes)
    definitions = manifest.get('table_dictionary', [])
    if not isinstance(definitions, list) or len(definitions) != len(TABLES):
        raise ValueError('manifest.json: unexpected table dictionary')
    manifest_tables = {item.get('table'): item for item in definitions if isinstance(item, dict)}
    if len(manifest_tables) != len(TABLES):
        raise ValueError('manifest.json: duplicated or missing table definitions')
    for table, (primary, rest) in TABLES.items():
        path = source / f'{table}.csv'
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        rows = []
        with path.open(encoding='utf-8-sig', newline='') as stream:
            reader = csv.DictReader(stream, restkey='__extra__')
            if reader.fieldnames != [primary, *rest.split()]:
                raise ValueError(f'{table}.csv: unexpected header')
            definition = manifest_tables.get(table, {})
            if definition.get('columns') != reader.fieldnames:
                raise ValueError(f'{table}.csv: manifest header mismatch')
            for line, row in enumerate(reader, 2):
                rows.append((line, row))
                if '__extra__' in row or any(v is None for v in row.values()):
                    issue(table, line, 'column_count')
                    continue
                for column, value in row.items():
                    if not value and (table, column) not in OPTIONAL:
                        issue(table, line, f'required:{column}')
                for column in DATES.get(table, '').split():
                    if row[column]:
                        try:
                            if date.fromisoformat(row[column]).isoformat() != row[column]:
                                raise ValueError()
                        except ValueError:
                            issue(table, line, f'date:{column}')
                for column in TIMESTAMPS.get(table, '').split():
                    if row[column]:
                        try:
                            value = datetime.fromisoformat(row[column])
                            if value.utcoffset() is None:
                                issue(table, line, f'timestamp_timezone_unknown:{column}', 'quarantine_field')
                        except ValueError:
                            issue(table, line, f'timestamp:{column}')
                for column in DECIMALS.get(table, '').split():
                    if row[column]:
                        try:
                            if not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', row[column]):
                                raise InvalidOperation()
                            value = Decimal(row[column])
                            if not value.is_finite() or value < 0:
                                raise InvalidOperation()
                        except InvalidOperation:
                            issue(table, line, f'decimal:{column}')
                for column in INTEGERS.get(table, '').split():
                    try:
                        value = int(row[column])
                        if str(value) != row[column] or value < 0 or (column == 'quantity' and value == 0):
                            raise ValueError()
                    except ValueError:
                        issue(table, line, f'integer:{column}')
                if table == 'products' and row.get('active', '').lower() not in ('true', 'false'):
                    issue(table, line, 'boolean:active')
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'{table}.csv: source changed during inspection')
        if manifest.get('row_counts', {}).get(table) != len(rows) or definition.get('rows') != len(rows):
            issue(table, 1, 'manifest_row_count')
        report['files'][path.name] = {'rows': len(rows), 'sha256': digest}
        tables[table] = rows
        keys = Counter((row.get(primary), row.get('warehouse_id')) if table == 'inventory' else row.get(primary) for _, row in rows)
        for line, row in rows:
            key = (row.get(primary), row.get('warehouse_id')) if table == 'inventory' else row.get(primary)
            if key and keys[key] > 1:
                issue(table, line, 'duplicate_primary_key')

    for table, column in (('customers', 'email'), ('products', 'sku'), ('shipments', 'tracking_number')):
        values = Counter(row.get(column) for _, row in tables[table] if row.get(column))
        for line, row in tables[table]:
            if row.get(column) and values[row[column]] > 1:
                issue(table, line, f'duplicate_unique:{column}')

    for table, column, parent, parent_column in FOREIGN_KEYS:
        allowed = {row.get(parent_column) for _, row in tables[parent]}
        for line, row in tables[table]:
            if row.get(column) not in allowed:
                issue(table, line, f'foreign_key:{column}')

    # Size arithmetic precision to the actual source instead of rounding long decimals.
    lengths = [len(row.get(column) or '') for table, fields in DECIMALS.items()
               for _, row in tables[table] for column in fields.split()]
    getcontext().prec = max(28, max(lengths, default=0) + len(str(len(tables['order_items']))) + 4)
    orders = {r['order_id']: r for _, r in tables['orders'] if r.get('order_id')}
    shipments = {r['shipment_id']: r for _, r in tables['shipments'] if r.get('shipment_id')}
    payments = {}
    for _, row in tables['payments']:
        payments.setdefault(row.get('order_id'), []).append(row)

    def dec(row, key):
        try:
            value = Decimal(row[key])
            return value if value.is_finite() else None
        except (KeyError, InvalidOperation, TypeError):
            return None

    for line, row in tables['orders']:
        values = [dec(row, name) for name in ('subtotal', 'discount_amount', 'shipping_fee', 'tax_amount', 'total_amount')]
        if all(value is not None for value in values) and values[0] - values[1] + values[2] + values[3] != values[4]:
            issue('orders', line, 'order_total_mismatch')
    for line, row in tables['payments']:
        parent = orders.get(row.get('order_id'))
        if parent and dec(row, 'amount') is not None and dec(parent, 'total_amount') is not None and dec(row, 'amount') != dec(parent, 'total_amount'):
            issue('payments', line, 'payment_order_amount_mismatch')
    item_totals = {}
    for line, row in tables['order_items']:
        amount = dec(row, 'line_total')
        if amount is not None:
            item_totals[row.get('order_id')] = item_totals.get(row.get('order_id'), Decimal(0)) + amount
        try:
            if dec(row, 'unit_price') is not None and dec(row, 'line_total') is not None and Decimal(row['quantity']) * dec(row, 'unit_price') != dec(row, 'line_total'):
                issue('order_items', line, 'item_total_mismatch')
        except (InvalidOperation, KeyError):
            pass
    for line, row in tables['orders']:
        if dec(row, 'subtotal') is not None and item_totals.get(row.get('order_id'), Decimal(0)) != dec(row, 'subtotal'):
            issue('orders', line, 'order_subtotal_mismatch')
    for line, row in tables['support_tickets']:
        parent = orders.get(row.get('order_id'))
        if parent and row.get('customer_id') != parent.get('customer_id'):
            issue('support_tickets', line, 'ticket_customer_mismatch')
    for line, row in tables['inventory']:
        try:
            if int(row['reserved']) > int(row['on_hand']):
                issue('inventory', line, 'inventory_reserved_exceeds_on_hand')
        except (ValueError, TypeError, KeyError):
            pass
    for line, row in tables['refunds']:
        parent = orders.get(row.get('order_id'))
        if parent and dec(row, 'amount') is not None and dec(parent, 'total_amount') is not None and dec(row, 'amount') > dec(parent, 'total_amount'):
            issue('refunds', line, 'refund_exceeds_order')
        if row.get('status') == 'processed' and not row.get('processed_at'):
            issue('refunds', line, 'processed_refund_missing_processing_date', 'warning')
        if any(p.get('status') == 'refunded' for p in payments.get(row.get('order_id'), [])):
            issue('refunds', line, 'associated_payment_marked_refunded', 'warning')
    for line, row in tables['tracking_events']:
        parent = shipments.get(row.get('shipment_id'))
        if parent and row.get('event_time') and parent.get('shipped_at') and row['event_time'] < parent['shipped_at']:
            issue('tracking_events', line, 'tracking_before_shipment', 'warning')

    coverage = {}
    for table, column in (('orders', 'order_date'), ('payments', 'paid_at')):
        values = []
        for _, row in tables[table]:
            try:
                raw = row.get(column) or ''
                if date.fromisoformat(raw).isoformat() == raw:
                    values.append(raw)
            except ValueError:
                pass
        coverage[table] = {'field': column, 'start': min(values), 'end': max(values)} if values else None
    report['coverage'] = coverage
    report['issue_counts'] = dict(sorted(Counter(i['rule'] for i in report['issues']).items()))
    report['blocking_errors'] = sum(i['severity'] == 'error' for i in report['issues'])
    report['report_scope'] = 'validation_only_no_import_outcome'
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Read-only directory containing the original dataset')
    parser.add_argument('--report', type=Path, help='Write a non-sensitive preflight report to this new file')
    args = parser.parse_args()
    try:
        report = inspect(args.source)
        output = json.dumps(report, indent=2) + '\n'
        if args.report:
            with args.report.open('x', encoding='utf-8') as stream:
                stream.write(output)
        else:
            print(output, end='')
        return 1 if report['blocking_errors'] else 0
    except (OSError, ValueError, csv.Error, json.JSONDecodeError) as exc:
        print(f'Preflight failed: {type(exc).__name__}: {exc}')
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
