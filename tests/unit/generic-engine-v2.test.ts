import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { calculateGenericV2 } from '@/lib/analytics/generic-engine-v2';
import { previousCalendarBucket } from '@/lib/analytics/generic-growth-v2';
import { GenericV2Results } from '@/components/executions/generic-v2-results';
import { parseGenericCsv } from '@/lib/imports/generic-csv';
import { validateGenericResultV2 } from '@/lib/generic-workflows/contracts-v2';
import { genericWorkflowDetailV2Schema } from '@/lib/generic-workflows/workflow-detail-v2';
import {
  decodeGenericResultV2,
  encodeGenericResultV2,
  resultStorageBytes,
} from '@/lib/generic-workflows/result-storage-v2';

const id = '20000000-0000-4000-8000-000000000003';
const columns = [
  { name: 'Region', type: 'text' },
  { name: 'Sales', type: 'decimal' },
  { name: 'Quantity', type: 'integer' },
  { name: 'Customer', type: 'text' },
  { name: 'Date', type: 'date' },
];
const rows = [
  ['West', '10.50', '2', 'A', '2024-01-01'],
  ['East', '20.25', '4', 'B', '2024-01-02'],
  ['West', '10.50', '2', 'A', '2024-01-01'],
  ['East', null, '3', '', '2024-02-01'],
];
const col = (column: number) => ({ kind: 'column', column });
const group = (column: number) => ({ kind: 'column', column, equality: 'source_text_exact' });
const aggregate = (metrics: unknown[], groupBy: unknown[] = [], where: unknown = null) => ({
  id: 'a',
  kind: 'aggregate',
  where,
  groupBy,
  metrics,
});
const sum = (column: number, id = 'sum') => ({
  id,
  op: 'sum',
  expression: col(column),
  where: null,
});
const count = { id: 'count', op: 'count_rows', where: null };
const plan = (...steps: unknown[]) => ({ version: 2, steps });

describe('deterministic v2 calculation', () => {
  it('compares category sales and distinct orders across explicit calendar periods', () => {
    const comparisonColumns = [
      { name: 'Category', type: 'text' },
      { name: 'Date', type: 'date' },
      { name: 'Sales', type: 'integer' },
      { name: 'Order', type: 'text' },
    ];
    const comparisonRows = [
      ['A', '2024-01-02', '10', 'O1'],
      ['A', '2024-01-03', '5', 'O1'],
      ['A', '2024-02-01', '5', 'O1'],
      ['A', '2024-02-02', '2', 'O2'],
      ['A', '2024-02-03', '1', 'O3'],
      ['B', '2024-01-10', '9', 'Q1'],
      ['B', '2024-02-20', '11', 'Q2'],
      ['C', '2024-01-20', '4', 'C1'],
      ['D', '2024-01-10', null, 'D1'],
      ['D', '2024-02-10', '1', 'D2'],
      ['A', null, '99', 'U1'],
    ];
    const source = {
      ...aggregate(
        [
          sum(2, 'sales'),
          {
            id: 'orders',
            op: 'count_distinct',
            column: 3,
            equality: 'source_text_exact',
            where: null,
          },
        ],
        [group(0), { kind: 'date', column: 1, bucket: 'month', weekStarts: 'monday' }],
      ),
      id: 'monthly',
    };
    const compare = {
      id: 'trends',
      kind: 'period_compare',
      source: 'monthly',
      earlierPeriod: '2024-01-01',
      laterPeriod: '2024-02-01',
      conditions: [
        { metric: 'sales', direction: 'decrease' },
        { metric: 'orders', direction: 'increase' },
      ],
    };
    const approved = plan(source, compare);
    const result = calculateGenericV2(id, comparisonColumns, comparisonRows, approved);
    expect(result.steps[1]).toMatchObject({
      comparedGroups: 2,
      missingPeriodGroups: 1,
      unavailableGroups: 1,
      undatedGroups: 1,
      rows: [
        {
          keys: [{ column: 0, value: 'A' }],
          values: { before_1: '15', after_1: '8', before_2: '1', after_2: '3' },
          reason: null,
        },
      ],
    });
    const change = {
      id: 'sales_change',
      kind: 'period_change',
      source: 'trends',
      condition: 1,
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const ordersChange = { ...change, id: 'order_change', condition: 2 };
    const withChanges = calculateGenericV2(
      id,
      comparisonColumns,
      comparisonRows,
      plan(source, compare, change, ordersChange),
    );
    expect(withChanges.steps[2].rows[0]).toMatchObject({
      values: { change: '-46.67' },
      reason: null,
    });
    expect(withChanges.steps[3].rows[0]).toMatchObject({ values: { change: '200' }, reason: null });
    const zeroRows = [
      ['Z', '2024-01-01', '0', 'O1'],
      ['Z', '2024-02-01', '1', 'O2'],
    ];
    const increased = { ...compare, conditions: [{ metric: 'sales', direction: 'increase' }] };
    const zero = calculateGenericV2(
      id,
      comparisonColumns,
      zeroRows,
      plan(source, increased, change),
    );
    expect(zero.steps[2].rows[0]).toMatchObject({
      values: { change: null },
      reason: 'zero_denominator',
    });
    const corruptChange = structuredClone(withChanges);
    corruptChange.steps[2].rows[0].values.change = '0';
    expect(() =>
      validateGenericResultV2(
        corruptChange,
        plan(source, compare, change, ordersChange),
        comparisonColumns,
        id,
        comparisonRows.length,
      ),
    ).toThrow('Period change');
    const tampered = structuredClone(result);
    if (tampered.steps[1].kind !== 'period_compare') throw new Error('Unexpected result');
    tampered.steps[1].rows[0].values.after_1 = '7';
    expect(() =>
      validateGenericResultV2(tampered, approved, comparisonColumns, id, comparisonRows.length),
    ).toThrow('Period comparison');
    expect(() =>
      calculateGenericV2(
        id,
        comparisonColumns,
        comparisonRows,
        plan(source, { ...compare, earlierPeriod: '2024-01-02' }),
      ),
    ).toThrow('bucket start');
    expect(() =>
      calculateGenericV2(
        id,
        comparisonColumns,
        comparisonRows,
        plan(source, { ...compare, laterPeriod: '2024-01-01' }),
      ),
    ).toThrow('ordered');
  });
  it('calculates exact summaries and counts duplicate rows', () => {
    const result = calculateGenericV2(
      id,
      columns,
      rows,
      plan(
        aggregate([
          count,
          sum(1),
          {
            id: 'average',
            op: 'average',
            expression: col(1),
            where: null,
            scale: 2,
            rounding: 'half_up',
          },
          {
            id: 'distinct',
            op: 'count_distinct',
            column: 3,
            where: null,
            equality: 'source_text_exact',
          },
        ]),
      ),
    );
    expect(result.steps[0]).toMatchObject({
      matchedRows: 4,
      rows: [{ values: { count: '4', sum: '41.25', average: '13.75', distinct: '3' } }],
      diagnostics: { sum: { missingRows: 1 } },
    });
  });

  it('filters, calculates derived values and groups by date', () => {
    const where = {
      kind: 'compare',
      column: 0,
      op: 'eq',
      value: { type: 'text', value: 'West' },
      textMode: 'case_sensitive_literal',
    };
    const derived = {
      id: 'derived',
      op: 'sum',
      expression: { kind: 'multiply', left: col(1), right: col(2) },
      where: null,
    };
    const grouping = { kind: 'date', column: 4, bucket: 'month', weekStarts: 'monday' };
    const result = calculateGenericV2(
      id,
      columns,
      rows,
      plan(aggregate([derived], [grouping], where)),
    );
    expect(result.steps[0]).toMatchObject({
      matchedRows: 2,
      rows: [{ keys: [{ column: 4, value: '2024-01-01' }], values: { derived: '42' } }],
    });
  });

  it('applies multiple literal filters and a conditional metric', () => {
    const where = {
      kind: 'and',
      conditions: [
        {
          kind: 'compare',
          column: 0,
          op: 'contains',
          value: { type: 'text', value: 'e' },
          textMode: 'case_sensitive_literal',
        },
        {
          kind: 'compare',
          column: 2,
          op: 'gte',
          value: { type: 'decimal', value: '2' },
          textMode: 'case_sensitive_literal',
        },
      ],
    };
    const conditional = {
      id: 'east',
      op: 'count_rows',
      where: {
        kind: 'compare',
        column: 0,
        op: 'eq',
        value: { type: 'text', value: 'East' },
        textMode: 'case_sensitive_literal',
      },
    };
    const result = calculateGenericV2(
      id,
      columns,
      rows,
      plan(aggregate([count, conditional], [], where)),
    );
    expect(result.steps[0]).toMatchObject({ rows: [{ values: { count: '2', east: '0' } }] });
    const literal = {
      kind: 'compare',
      column: 0,
      op: 'contains',
      value: { type: 'text', value: '.*' },
      textMode: 'case_sensitive_literal',
    };
    expect(
      calculateGenericV2(id, columns, rows, plan(aggregate([count], [], literal))).steps[0],
    ).toMatchObject({ rows: [{ values: { count: '0' } }] });
  });

  it('calculates min and max while retaining empty and null distinctions', () => {
    const metrics = [
      { id: 'min', op: 'min', expression: col(1), where: null },
      { id: 'max', op: 'max', expression: col(1), where: null },
      { id: 'present', op: 'count_non_null', column: 3, where: null },
    ];
    const result = calculateGenericV2(id, columns, rows, plan(aggregate(metrics)));
    expect(result.steps[0]).toMatchObject({
      rows: [{ values: { min: '10.5', max: '20.25', present: '4' } }],
    });
  });

  it('calculates contribution and ranks actual grouped totals', () => {
    const grouped = { ...aggregate([sum(1)], [group(0)]), id: 'groups' };
    const total = { ...aggregate([sum(1)]), id: 'total' };
    const percentage = {
      id: 'share',
      kind: 'percentage',
      numerator: { step: 'groups', metric: 'sum' },
      denominator: { step: 'total', metric: 'sum' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const ranking = {
      id: 'top',
      kind: 'rank',
      source: 'share',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 1,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const result = calculateGenericV2(id, columns, rows, plan(grouped, total, percentage, ranking));
    expect(result.steps[3]).toMatchObject({
      rows: [{ keys: [{ value: 'West' }], values: { percentage: '50.91' } }],
    });
  });

  it('calculates and ranks a ratio within each group', () => {
    const grouped = {
      ...aggregate([sum(1, 'sales'), sum(2, 'quantity')], [group(0)]),
      id: 'groups',
    };
    const percentage = {
      id: 'ratio',
      kind: 'percentage',
      numerator: { step: 'groups', metric: 'quantity' },
      denominator: { step: 'groups', metric: 'sales' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const ranking = {
      id: 'top',
      kind: 'rank',
      source: 'ratio',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 2,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const result = calculateGenericV2(id, columns, rows, plan(grouped, percentage, ranking));
    expect(result.steps[2]).toMatchObject({
      rows: [
        { keys: [{ value: 'East' }], values: { percentage: '34.57' } },
        { keys: [{ value: 'West' }], values: { percentage: '19.05' } },
      ],
    });
  });

  it('reports division by zero rather than inventing a value', () => {
    const metric = {
      id: 'ratio',
      op: 'sum',
      where: null,
      expression: {
        kind: 'divide',
        left: col(1),
        right: { kind: 'constant', value: '0' },
        zeroDenominator: 'null',
        scale: 2,
        rounding: 'half_up',
      },
    };
    const result = calculateGenericV2(id, columns, rows, plan(aggregate([metric])));
    expect(result.steps[0]).toMatchObject({
      diagnostics: { ratio: { zeroDivisionRows: 3, missingRows: 1 } },
      rows: [{ values: { ratio: null } }],
    });
  });

  it('compares calendar months without skipping missing periods or dividing by zero', () => {
    const source = {
      ...aggregate([sum(1)], [{ kind: 'date', column: 4, bucket: 'month', weekStarts: 'monday' }]),
      id: 'months',
    };
    const growth = {
      id: 'growth',
      kind: 'growth',
      source: 'months',
      metric: 'sum',
      previous: 'calendar_period',
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const data = [
      ['X', '10', '1', 'A', '2024-01-01'],
      ['X', '20', '1', 'A', '2024-02-01'],
      ['X', '0', '1', 'A', '2024-03-01'],
      ['X', '5', '1', 'A', '2024-04-01'],
      ['X', '5', '1', 'A', '2024-06-01'],
    ];
    const result = calculateGenericV2(id, columns, data, plan(source, growth));
    expect(result.steps[1]).toMatchObject({
      rows: [
        { values: { growth: null }, reason: 'missing_input' },
        { values: { growth: '100' }, reason: null },
        { values: { growth: '-100' }, reason: null },
        { values: { growth: null }, reason: 'zero_denominator' },
        { values: { growth: null }, reason: 'missing_input' },
      ],
    });
    const tampered = structuredClone(result);
    tampered.steps[1].rows[1].values.growth = '999';
    expect(() =>
      validateGenericResultV2(tampered, plan(source, growth), columns, id, data.length),
    ).toThrow('Growth does not match');
  });

  it('rejects unapproved columns and malformed rows', () => {
    expect(() => calculateGenericV2(id, columns, rows, plan(aggregate([sum(99)])))).toThrow();
    expect(() => calculateGenericV2(id, columns, [['West']], plan(aggregate([count])))).toThrow();
    expect(() =>
      calculateGenericV2(
        id,
        columns,
        rows,
        plan(
          aggregate([
            { id: 'bad', op: 'sum', expression: { kind: 'sql', value: 'select 1' }, where: null },
          ]),
        ),
      ),
    ).toThrow();
    const many = Array.from({ length: 101 }, (_, n) => [String(n), '1', '1', 'A', '2024-01-01']);
    const result = calculateGenericV2(id, columns, many, plan(aggregate([count], [group(0)])));
    expect(result.steps[0].rows).toHaveLength(101);
    expect(result.steps[0]).toMatchObject({ matchedRows: 101, truncated: false });
  });
});

if (process.env.WI_RETAIL_TEST_FILE) {
  it('retains and losslessly stores all 5000 order groups before ranking', () => {
    const dataset = parseGenericCsv(readFileSync(process.env.WI_RETAIL_TEST_FILE!));
    const order = dataset.columns.findIndex((column) => column.name === 'order_id');
    const sales = dataset.columns.findIndex((column) => column.name === 'sales');
    const ranking = {
      id: 'top',
      kind: 'rank',
      source: 'a',
      sortBy: { kind: 'metric', metric: 'sum' },
      direction: 'desc',
      limit: 5,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const approved = plan(aggregate([sum(sales)], [group(order)]), ranking);
    const result = calculateGenericV2(id, dataset.columns, dataset.rows, approved);
    expect(result.steps[0].rows).toHaveLength(5000);
    expect(result.steps[0]).toMatchObject({ matchedRows: 5000, truncated: false });
    const independent = dataset.rows
      .map((row) => {
        const [whole, fraction = ''] = row[sales]!.split('.');
        return {
          key: row[order]!,
          cents: BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0')),
        };
      })
      .sort((a, b) =>
        a.cents === b.cents
          ? a.key < b.key
            ? -1
            : a.key > b.key
              ? 1
              : 0
          : a.cents > b.cents
            ? -1
            : 1,
      )
      .slice(0, 5);
    for (const [index, row] of result.steps[1].rows.entries()) {
      const [whole, fraction = ''] = row.values.sum!.split('.');
      expect(row.keys[0].value).toBe(independent[index].key);
      expect(BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))).toBe(
        independent[index].cents,
      );
    }
    const stored = encodeGenericResultV2(result);
    expect(stored).toMatchObject({ encoding: 'compact-v1' });
    expect(resultStorageBytes(stored)).toBeLessThanOrEqual(262144);
    expect(encodeGenericResultV2(result)).toEqual(stored);
    const restored = decodeGenericResultV2(stored);
    expect(restored).toEqual(result);
    expect(validateGenericResultV2(restored, approved, dataset.columns, id, 5000)).toEqual(result);

    const total = { ...aggregate([sum(sales)]), id: 'total' };
    const share = {
      id: 'share',
      kind: 'percentage',
      numerator: { step: 'a', metric: 'sum' },
      denominator: { step: 'total', metric: 'sum' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const shareRanking = { ...ranking, source: 'share', sortBy: { kind: 'percentage' } };
    const sharePlan = plan(aggregate([sum(sales)], [group(order)]), total, share, shareRanking);
    const shareResult = calculateGenericV2(id, dataset.columns, dataset.rows, sharePlan);
    expect(shareResult.steps[0].rows).toHaveLength(5000);
    expect(shareResult.steps[2].rows).toHaveLength(5000);
    const storedShare = encodeGenericResultV2(shareResult);
    expect(resultStorageBytes(storedShare)).toBeLessThanOrEqual(262144);
    expect(decodeGenericResultV2(storedShare)).toEqual(shareResult);
    expect(
      validateGenericResultV2(
        decodeGenericResultV2(storedShare),
        sharePlan,
        dataset.columns,
        id,
        5000,
      ),
    ).toEqual(shareResult);
  });
  it('calculates the local retail fixture without importing it', () => {
    const dataset = parseGenericCsv(readFileSync(process.env.WI_RETAIL_TEST_FILE!));
    const find = (name: string) => dataset.columns.findIndex((column) => column.name === name);
    const result = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(
        aggregate([
          count,
          sum(find('sales'), 'sales'),
          sum(find('profit'), 'profit'),
          sum(find('quantity'), 'quantity'),
        ]),
      ),
    );
    expect(dataset.rowCount).toBe(5000);
    expect(result.steps[0]).toMatchObject({
      rows: [
        { values: { count: '5000', sales: '14900295.5', profit: '4053881.96', quantity: '9516' } },
      ],
    });
    const revenue = {
      id: 'revenue',
      op: 'sum',
      where: null,
      expression: {
        kind: 'multiply',
        left: { kind: 'multiply', left: col(find('quantity')), right: col(find('unit_price')) },
        right: {
          kind: 'subtract',
          left: { kind: 'constant', value: '1' },
          right: {
            kind: 'divide',
            left: col(find('discount_pct')),
            right: { kind: 'constant', value: '100' },
            zeroDenominator: 'null',
            scale: 6,
            rounding: 'half_up',
          },
        },
      },
    };
    const derived = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(aggregate([revenue])),
    );
    expect(derived.steps[0]).toMatchObject({ rows: [{ values: { revenue: '14900295.5' } }] });
  });
  it('groups, ranks and compares the actual retail fixture', () => {
    const dataset = parseGenericCsv(readFileSync(process.env.WI_RETAIL_TEST_FILE!));
    const find = (name: string) => dataset.columns.findIndex((column) => column.name === name);
    const grouped = { ...aggregate([sum(find('sales'))], [group(find('region'))]), id: 'regions' };
    const total = { ...aggregate([sum(find('sales'))]), id: 'total' };
    const percentage = {
      id: 'share',
      kind: 'percentage',
      numerator: { step: 'regions', metric: 'sum' },
      denominator: { step: 'total', metric: 'sum' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const ranking = {
      id: 'ranked',
      kind: 'rank',
      source: 'share',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 4,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const result = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(grouped, total, percentage, ranking),
    );
    expect(result.steps[3]).toMatchObject({
      rows: [
        { keys: [{ value: 'South' }], values: { percentage: '25.77' } },
        { keys: [{ value: 'East' }], values: { percentage: '25.53' } },
        { keys: [{ value: 'North' }], values: { percentage: '25.05' } },
        { keys: [{ value: 'West' }], values: { percentage: '23.65' } },
      ],
    });
    const products = {
      ...aggregate([sum(find('profit'))], [group(find('product'))]),
      id: 'products',
    };
    const top = {
      id: 'top',
      kind: 'rank',
      source: 'products',
      sortBy: { kind: 'metric', metric: 'sum' },
      direction: 'desc',
      limit: 5,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const topResult = calculateGenericV2(id, dataset.columns, dataset.rows, plan(products, top));
    expect(topResult.steps[1]).toMatchObject({
      rows: [
        { keys: [{ value: 'Cycle' }], values: { sum: '1024876.23' } },
        { keys: [{ value: 'Speaker' }], values: { sum: '393229.52' } },
        { keys: [{ value: 'Jacket' }], values: { sum: '360438.51' } },
        { keys: [{ value: 'Chair' }], values: { sum: '313134.42' } },
        { keys: [{ value: 'Shoes' }], values: { sum: '276705.74' } },
      ],
    });
    const rendered = renderToStaticMarkup(
      createElement(GenericV2Results, {
        detail: genericWorkflowDetailV2Schema.parse({
          kind: 'generic_v2',
          planVersion: 2,
          workflowId: '20000000-0000-4000-8000-000000000004',
          status: 'succeeded',
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
          requestText: 'Top five products by profit',
          datasetId: id,
          datasetName: 'Retail fixture',
          columnNames: dataset.columns.map((column) => column.name),
          plan: plan(products, top),
          result: topResult,
          errorCode: null,
        }),
      }),
    );
    expect(rendered).toContain('First ranked group:');
    expect(rendered).toContain('product: Cycle');
    expect(rendered).toContain('SUM of profit');
    expect(rendered).toContain('1024876.23');
    expect(rendered.replaceAll('<!-- -->', '')).toContain(
      'First ranked group: product: Cycle — SUM of profit: 1024876.23.',
    );
    expect(rendered).toContain('Bar chart for top');
    const category = {
      ...aggregate(
        [
          sum(find('sales'), 'sales'),
          sum(find('profit'), 'profit'),
          {
            id: 'average',
            op: 'average',
            expression: col(find('profit')),
            where: null,
            scale: 2,
            rounding: 'half_up',
          },
        ],
        [group(find('category'))],
      ),
      id: 'categories',
    };
    const margin = {
      id: 'margin',
      kind: 'percentage',
      numerator: { step: 'categories', metric: 'profit' },
      denominator: { step: 'categories', metric: 'sales' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const marginRank = {
      id: 'margin_rank',
      kind: 'rank',
      source: 'margin',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 5,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const marginResult = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(category, margin, marginRank),
    );
    expect(marginResult.steps[1]).toMatchObject({
      rows: expect.arrayContaining([
        {
          keys: [{ column: find('category'), value: 'Sports' }],
          values: { percentage: '28.84' },
          reason: null,
        },
      ]),
    });
    expect(marginResult.steps[2].rows.map((row) => row.keys[0].value)).toEqual([
      'Sports',
      'Home',
      'Fashion',
      'Electronics',
      'Grocery',
    ]);
    const segments = aggregate(
      [
        {
          id: 'customers',
          op: 'count_distinct',
          column: find('customer_id'),
          where: null,
          equality: 'source_text_exact',
        },
        sum(find('sales'), 'sales'),
        sum(find('quantity'), 'quantity'),
        {
          id: 'average',
          op: 'average',
          expression: col(find('sales')),
          where: null,
          scale: 2,
          rounding: 'half_up',
        },
      ],
      [group(find('segment'))],
    );
    const segmentTotal = { ...aggregate([sum(find('sales'), 'sales')]), id: 'segment_total' };
    const segmentShare = {
      id: 'segment_share',
      kind: 'percentage',
      numerator: { step: 'a', metric: 'sales' },
      denominator: { step: 'segment_total', metric: 'sales' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const segmentResult = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(segments, segmentTotal, segmentShare),
    );
    expect(segmentResult.steps[0].rows.find((row) => row.keys[0]?.value === 'New')).toMatchObject({
      values: { customers: '1121', sales: '5355855.5', quantity: '3259' },
    });
    expect(segmentResult.steps[2].rows.find((row) => row.keys[0]?.value === 'New')).toMatchObject({
      values: { percentage: '35.94' },
    });
    const monthly = {
      ...aggregate(
        [sum(find('sales'))],
        [{ kind: 'date', column: find('order_date'), bucket: 'month', weekStarts: 'monday' }],
      ),
      id: 'monthly',
    };
    const growth = {
      id: 'growth',
      kind: 'growth',
      source: 'monthly',
      metric: 'sum',
      previous: 'calendar_period',
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const growthResult = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(monthly, growth),
    );
    expect(
      growthResult.steps[1].rows.find((row) => row.keys[0]?.value === '2024-02-01'),
    ).toMatchObject({ values: { growth: '20.36' }, reason: null });
    const highestGrowth = {
      id: 'highest_growth',
      kind: 'rank',
      source: 'growth',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 1,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const lowestGrowth = { ...highestGrowth, id: 'lowest_growth', direction: 'asc' };
    const rankedGrowth = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(monthly, growth, highestGrowth, lowestGrowth),
    );
    expect(rankedGrowth.steps[2].rows[0]).toMatchObject({
      keys: [{ value: '2025-03-01' }],
      values: { growth: '46.05' },
    });
    expect(rankedGrowth.steps[3].rows[0]).toMatchObject({
      keys: [{ value: '2025-02-01' }],
      values: { growth: '-25.73' },
    });
    const quarterly = {
      ...aggregate(
        [sum(find('sales'))],
        [{ kind: 'date', column: find('order_date'), bucket: 'quarter', weekStarts: 'monday' }],
      ),
      id: 'quarterly',
    };
    const quarterlyResult = calculateGenericV2(id, dataset.columns, dataset.rows, plan(quarterly));
    expect(quarterlyResult.steps[0].rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          keys: [{ column: find('order_date'), value: '2024-01-01' }],
          values: { sum: '1975280' },
        }),
        expect.objectContaining({
          keys: [{ column: find('order_date'), value: '2024-04-01' }],
          values: { sum: '1841822' },
        }),
      ]),
    );
    const quarterlyGrowth = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(quarterly, { ...growth, id: 'quarter_growth', source: 'quarterly' }),
    );
    expect(
      quarterlyGrowth.steps[1].rows.find((row) => row.keys[0].value === '2024-04-01'),
    ).toMatchObject({ values: { growth: '-6.76' } });
    expect(previousCalendarBucket('2025-01-01', 'quarter')).toBe('2024-10-01');
    const categoryPeriods = {
      ...aggregate(
        [
          sum(find('sales'), 'sales'),
          {
            id: 'orders',
            op: 'count_distinct',
            column: find('order_id'),
            equality: 'source_text_exact',
            where: null,
          },
        ],
        [
          group(find('category')),
          { kind: 'date', column: find('order_date'), bucket: 'month', weekStarts: 'monday' },
        ],
      ),
      id: 'category_months',
    };
    const declining = {
      id: 'declining_sales',
      kind: 'period_compare',
      source: 'category_months',
      earlierPeriod: '2024-02-01',
      laterPeriod: '2024-03-01',
      conditions: [
        { metric: 'sales', direction: 'decrease' },
        { metric: 'orders', direction: 'increase' },
      ],
    };
    const salesChange = {
      id: 'sales_change',
      kind: 'period_change',
      source: 'declining_sales',
      condition: 1,
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    };
    const orderChange = { ...salesChange, id: 'orders_change', condition: 2 };
    const comparisonPlan = plan(categoryPeriods, declining, salesChange, orderChange);
    const comparisonResult = calculateGenericV2(id, dataset.columns, dataset.rows, comparisonPlan);
    expect(comparisonResult.steps[1]).toMatchObject({
      comparedGroups: 5,
      missingPeriodGroups: 0,
      unavailableGroups: 0,
      rows: [
        {
          keys: [{ column: find('category'), value: 'Fashion' }],
          values: { before_1: '150935.5', after_1: '142761', before_2: '44', after_2: '47' },
        },
      ],
    });
    expect(comparisonResult.steps[2].rows[0].values.change).toBe('-5.42');
    expect(comparisonResult.steps[3].rows[0].values.change).toBe('6.82');
    const comparisonHtml = renderToStaticMarkup(
      createElement(GenericV2Results, {
        detail: genericWorkflowDetailV2Schema.parse({
          kind: 'generic_v2',
          planVersion: 2,
          workflowId: '20000000-0000-4000-8000-000000000004',
          status: 'succeeded',
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
          requestText: 'Which categories had declining sales and increasing distinct orders?',
          datasetId: id,
          datasetName: 'Retail fixture',
          columnNames: dataset.columns.map((column) => column.name),
          plan: comparisonPlan,
          result: comparisonResult,
          errorCode: null,
        }),
      }),
    );
    expect(comparisonHtml).toContain('2024-02-01 and 2024-03-01');
    expect(comparisonHtml).toContain('category: Fashion');
    expect(comparisonHtml).toContain('150935.5');
    expect(comparisonHtml).toContain('142761');
    expect(comparisonHtml).toContain('-5.42%');
    expect(comparisonHtml).toContain('6.82%');
    const filter = {
      kind: 'and',
      conditions: [
        {
          kind: 'compare',
          column: find('order_status'),
          op: 'eq',
          value: { type: 'text', value: 'Delivered' },
          textMode: 'case_sensitive_literal',
        },
        {
          kind: 'compare',
          column: find('quantity'),
          op: 'gte',
          value: { type: 'decimal', value: '2' },
          textMode: 'case_sensitive_literal',
        },
      ],
    };
    const filtered = {
      ...aggregate([sum(find('profit'))], [group(find('region'))], filter),
      id: 'filtered',
    };
    const filteredRank = {
      id: 'top',
      kind: 'rank',
      source: 'filtered',
      sortBy: { kind: 'metric', metric: 'sum' },
      direction: 'desc',
      limit: 4,
      tieBreak: 'group_keys_ascending_nulls_last',
    };
    const filteredResult = calculateGenericV2(
      id,
      dataset.columns,
      dataset.rows,
      plan(filtered, filteredRank),
    );
    expect(filteredResult.steps[1]).toMatchObject({
      rows: [
        { keys: [{ value: 'East' }], values: { sum: '436965.54' } },
        { keys: [{ value: 'South' }], values: { sum: '429087.38' } },
        { keys: [{ value: 'North' }], values: { sum: '380412.51' } },
        { keys: [{ value: 'West' }], values: { sum: '344894.35' } },
      ],
    });
  });
}
