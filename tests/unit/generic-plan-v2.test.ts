import { afterEach, describe, expect, it, vi } from 'vitest';
import { genericPlansV2Equal, validateGenericPlanV2 } from '@/lib/analytics/generic-plan-v2';
import { validateGenericResultV2 } from '@/lib/generic-workflows/contracts-v2';
import { genericPlanSchema } from '@/lib/analytics/generic-plan';
import { genericDetailSchema } from '@/lib/generic-workflows/contracts';
import {
  issueGenericApproval,
  verifyGenericApproval,
} from '@/lib/intent-planning/generic-approval';
import {
  issueGenericApprovalV2,
  verifyGenericApprovalV2,
} from '@/lib/intent-planning/generic-approval-v2';

vi.mock('server-only', () => ({}));
const columns = [
  { name: 'Category', type: 'text' },
  { name: 'Quantity', type: 'integer' },
  { name: 'Price', type: 'decimal' },
  { name: 'Date', type: 'date' },
  { name: 'Status', type: 'text' },
  { name: 'Flag', type: 'boolean' },
];
const dataset = '20000000-0000-4000-8000-000000000003';
const context = {
  actor: '20000000-0000-4000-8000-000000000001',
  workspace: '20000000-0000-4000-8000-000000000002',
  secret: 'synthetic-secret-only',
};
const expr = {
  kind: 'multiply',
  left: { kind: 'column', column: 1 },
  right: { kind: 'column', column: 2 },
};
const plan = {
  version: 2,
  steps: [
    {
      id: 'groups',
      kind: 'aggregate',
      where: null,
      groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
      metrics: [{ id: 'gross', op: 'sum', expression: expr, where: null }],
    },
    {
      id: 'total',
      kind: 'aggregate',
      where: null,
      groupBy: [],
      metrics: [{ id: 'gross', op: 'sum', expression: expr, where: null }],
    },
    {
      id: 'share',
      kind: 'percentage',
      numerator: { step: 'groups', metric: 'gross' },
      denominator: { step: 'total', metric: 'gross' },
      zeroDenominator: 'null',
      scale: 2,
      rounding: 'half_up',
    },
    {
      id: 'ranked',
      kind: 'rank',
      source: 'share',
      sortBy: { kind: 'percentage' },
      direction: 'desc',
      limit: 2,
      tieBreak: 'group_keys_ascending_nulls_last',
    },
  ],
};
const diagnostic = { consideredRows: 4, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 };
const row = (
  value: string | null,
  values: Record<string, string | null>,
  reason: string | null = null,
) => ({ keys: [{ column: 0, value }], values, reason });
const result = {
  version: 2,
  datasetId: dataset,
  sourceRows: 4,
  steps: [
    {
      id: 'groups',
      kind: 'aggregate',
      matchedRows: 4,
      truncated: false,
      diagnostics: { gross: diagnostic },
      rows: [row('A', { gross: '10' }), row('B', { gross: '20' })],
    },
    {
      id: 'total',
      kind: 'aggregate',
      matchedRows: 4,
      truncated: false,
      diagnostics: { gross: diagnostic },
      rows: [{ keys: [], values: { gross: '30' }, reason: null }],
    },
    {
      id: 'share',
      kind: 'percentage',
      rows: [row('A', { percentage: '33.33' }), row('B', { percentage: '66.67' })],
    },
    {
      id: 'ranked',
      kind: 'rank',
      rows: [row('B', { percentage: '66.67' }), row('A', { percentage: '33.33' })],
    },
  ],
};
afterEach(() => vi.useRealTimers());

describe('bounded version 2 analytical plans', () => {
  it('validates independent aggregates, derived expressions, percentages and ranking dependencies', () => {
    expect(validateGenericPlanV2(plan, columns)).toEqual(plan);
  });
  it('accepts explicit typed, literal, case-sensitive filters and date buckets', () => {
    const filtered = {
      version: 2,
      steps: [
        {
          id: 'by_week',
          kind: 'aggregate',
          where: {
            kind: 'and',
            conditions: [
              {
                kind: 'compare',
                column: 4,
                op: 'contains',
                value: { type: 'text', value: 'A.*' },
                textMode: 'case_sensitive_literal',
              },
              {
                kind: 'between',
                column: 3,
                lower: { type: 'date', value: '2026-01-01' },
                upper: { type: 'date', value: '2026-12-31' },
              },
            ],
          },
          groupBy: [{ kind: 'date', column: 3, bucket: 'week', weekStarts: 'monday' }],
          metrics: [
            {
              id: 'orders',
              op: 'count_distinct',
              column: 0,
              equality: 'source_text_exact',
              where: { kind: 'missing', column: 4, op: 'is_not_empty' },
            },
          ],
        },
      ],
    };
    expect(validateGenericPlanV2(filtered, columns)).toEqual(filtered);
  });
  it.each(['eq', 'ne', 'gt', 'gte', 'lt', 'lte'] as const)(
    'supports numeric comparison %s',
    (op) => {
      const input = {
        version: 2,
        steps: [
          {
            id: 's',
            kind: 'aggregate',
            where: {
              kind: 'compare',
              column: 2,
              op,
              value: { type: 'decimal', value: '0.10' },
              textMode: 'case_sensitive_literal',
            },
            groupBy: [],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      };
      expect(validateGenericPlanV2(input, columns)).toEqual(input);
    },
  );
  it.each(['sum', 'average', 'min', 'max'] as const)(
    'validates numeric %s with a per-metric condition',
    (op) => {
      const input = {
        version: 2,
        steps: [
          {
            id: 's',
            kind: 'aggregate',
            where: null,
            groupBy: [],
            metrics: [
              {
                id: 'm',
                op,
                ...(op === 'average' ? { scale: 6, rounding: 'half_up' } : {}),
                expression: { kind: 'column', column: 2 },
                where: {
                  kind: 'compare',
                  column: 4,
                  op: 'not_contains',
                  value: { type: 'text', value: 'return' },
                  textMode: 'case_sensitive_literal',
                },
              },
              { id: 'n', op: 'count_non_null', column: 5, where: null },
            ],
          },
        ],
      };
      expect(validateGenericPlanV2(input, columns)).toEqual(input);
    },
  );
  it.each(['day', 'week', 'month', 'year'] as const)(
    'accepts explicit date-only %s buckets',
    (bucket) => {
      const input = {
        version: 2,
        steps: [
          {
            id: 's',
            kind: 'aggregate',
            where: null,
            groupBy: [{ kind: 'date', column: 3, bucket, weekStarts: 'monday' }],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      };
      expect(validateGenericPlanV2(input, columns)).toEqual(input);
      const wrong = structuredClone(input);
      wrong.steps[0].groupBy[0].column = 0;
      expect(() => validateGenericPlanV2(wrong, columns)).toThrow('grouping');
    },
  );
  it('supports two explicit grouping keys and rejects duplicate or unsupported group columns', () => {
    const input = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: null,
          groupBy: [
            { kind: 'column', column: 0, equality: 'source_text_exact' },
            { kind: 'date', column: 3, bucket: 'month', weekStarts: 'monday' },
          ],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    expect(validateGenericPlanV2(input, columns)).toEqual(input);
    const duplicate = structuredClone(input);
    duplicate.steps[0].groupBy[1].column = 0;
    expect(() => validateGenericPlanV2(duplicate, columns)).toThrow('Duplicate grouping');
  });
  it('rejects more than eight filter nodes and more than fifteen expression nodes', () => {
    const condition = { kind: 'missing', column: 0, op: 'is_not_null' };
    const input = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: { kind: 'and', conditions: Array.from({ length: 8 }, () => condition) },
          groupBy: [],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    expect(() => validateGenericPlanV2(input, columns)).toThrow('predicate nodes');
    const tree = { kind: 'multiply', left: expr, right: expr };
    const many = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [
            { id: 'a', op: 'sum', expression: tree, where: null },
            { id: 'b', op: 'max', expression: tree, where: null },
            { id: 'c', op: 'min', expression: expr, where: null },
          ],
        },
      ],
    };
    expect(() => validateGenericPlanV2(many, columns)).toThrow('expression nodes');
  });
  it('requires explicit null versus empty predicates, conditional metrics and division-by-zero policy', () => {
    const input = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: {
            kind: 'or',
            conditions: [
              { kind: 'missing', column: 0, op: 'is_null' },
              { kind: 'missing', column: 0, op: 'is_empty' },
            ],
          },
          groupBy: [],
          metrics: [
            {
              id: 'ratio',
              op: 'average',
              scale: 6,
              rounding: 'half_up',
              expression: {
                kind: 'divide',
                left: { kind: 'column', column: 2 },
                right: { kind: 'column', column: 1 },
                zeroDenominator: 'null',
                scale: 6,
                rounding: 'half_up',
              },
              where: {
                kind: 'compare',
                column: 4,
                op: 'ne',
                value: { type: 'text', value: 'Returned' },
                textMode: 'case_sensitive_literal',
              },
            },
          ],
        },
      ],
    };
    expect(validateGenericPlanV2(input, columns)).toEqual(input);
    const invalid = structuredClone(input);
    delete (invalid.steps[0].metrics[0].expression as { zeroDenominator?: string }).zeroDenominator;
    expect(() => validateGenericPlanV2(invalid, columns)).toThrow();
    const noScale = structuredClone(input);
    delete (noScale.steps[0].metrics[0].expression as { scale?: number }).scale;
    expect(() => validateGenericPlanV2(noScale, columns)).toThrow();
    const noAverageRounding = structuredClone(input);
    delete (noAverageRounding.steps[0].metrics[0] as { rounding?: string }).rounding;
    expect(() => validateGenericPlanV2(noAverageRounding, columns)).toThrow();
  });
  it('rejects invalid types, operators, dates, bounds, identifiers, SQL and forged authority fields', () => {
    const variants: unknown[] = [
      { ...plan, actor: 'forged' },
      { ...plan, workspace: 'forged' },
      { ...plan, sql: 'select *' },
      { ...plan, steps: [{ id: 'x', kind: 'sql', query: 'select 1' }] },
      {
        version: 2,
        steps: [
          {
            id: 'x',
            kind: 'aggregate',
            where: {
              kind: 'compare',
              column: 0,
              op: 'contains',
              value: { type: 'text', value: 'x' },
              textMode: 'regex',
            },
            groupBy: [],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      },
      {
        version: 2,
        steps: [
          {
            id: 'x',
            kind: 'aggregate',
            where: {
              kind: 'between',
              column: 2,
              lower: { type: 'decimal', value: '2' },
              upper: { type: 'decimal', value: '1' },
            },
            groupBy: [],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      },
      {
        version: 2,
        steps: [
          {
            id: 'x',
            kind: 'aggregate',
            where: {
              kind: 'compare',
              column: 3,
              op: 'gte',
              value: { type: 'date', value: '2026-02-30' },
              textMode: 'case_sensitive_literal',
            },
            groupBy: [],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      },
      {
        version: 2,
        steps: [
          {
            id: 'x',
            kind: 'aggregate',
            where: null,
            groupBy: [{ kind: 'date', column: 3, bucket: 'week', weekStarts: 'sunday' }],
            metrics: [{ id: 'n', op: 'count_rows', where: null }],
          },
        ],
      },
      {
        version: 2,
        steps: [
          {
            id: 'x',
            kind: 'aggregate',
            where: null,
            groupBy: [],
            metrics: [
              { id: 'n', op: 'sum', expression: { kind: 'constant', value: '1e3' }, where: null },
            ],
          },
        ],
      },
    ];
    for (const input of variants) expect(() => validateGenericPlanV2(input, columns)).toThrow();
  });
  it('rejects forward, missing and incompatible-denominator references, duplicate IDs and oversized plans', () => {
    const forward = structuredClone(plan);
    forward.steps.reverse();
    expect(() => validateGenericPlanV2(forward, columns)).toThrow();
    const sameId = structuredClone(plan);
    sameId.steps[1].id = 'groups';
    expect(() => validateGenericPlanV2(sameId, columns)).toThrow();
    const denominator = structuredClone(plan);
    (denominator.steps[1] as { groupBy: unknown[] }).groupBy = [
      { kind: 'column', column: 4, equality: 'source_text_exact' },
    ];
    expect(() => validateGenericPlanV2(denominator, columns)).toThrow('same grouping');
    const tooLong = {
      version: 2,
      steps: [
        {
          id: 'x',
          kind: 'aggregate',
          where: {
            kind: 'compare',
            column: 0,
            op: 'eq',
            value: { type: 'text', value: '😀'.repeat(600) },
            textMode: 'case_sensitive_literal',
          },
          groupBy: [],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    expect(() => validateGenericPlanV2(tooLong, columns)).toThrow('byte limit');
  });
  it('uses structural equality for every parameter, independent of object key order', () => {
    const reordered = { steps: structuredClone(plan.steps), version: 2 };
    expect(genericPlansV2Equal(plan, reordered, columns)).toBe(true);
    const changed = structuredClone(plan);
    (changed.steps[3] as { limit: number }).limit = 1;
    expect(genericPlansV2Equal(plan, changed, columns)).toBe(false);
  });
  it('treats filters, expression operators, sort directions and percentage scales as approval-significant', () => {
    const modifiedFilter = structuredClone(plan);
    (modifiedFilter.steps[0] as { where: unknown }).where = {
      kind: 'compare',
      column: 4,
      op: 'eq',
      value: { type: 'text', value: 'Delivered' },
      textMode: 'case_sensitive_literal',
    };
    expect(genericPlansV2Equal(plan, modifiedFilter, columns)).toBe(false);
    const changedExpression = structuredClone(plan);
    (
      changedExpression.steps[0] as { metrics: Array<{ expression: { kind: string } }> }
    ).metrics[0].expression.kind = 'add';
    expect(genericPlansV2Equal(plan, changedExpression, columns)).toBe(false);
    const changedDirection = structuredClone(plan);
    (changedDirection.steps[3] as { direction: string }).direction = 'asc';
    expect(genericPlansV2Equal(plan, changedDirection, columns)).toBe(false);
    const changedScale = structuredClone(plan);
    (changedScale.steps[2] as { scale: number }).scale = 3;
    expect(genericPlansV2Equal(plan, changedScale, columns)).toBe(false);
  });
  it('keeps v1 validation, history and approvals distinct from v2', () => {
    const legacy = { actions: [{ operation: 'metric', metric: 'sum', columnIndex: 2 }] };
    expect(genericPlanSchema.parse(legacy)).toEqual(legacy);
    expect(genericPlanSchema.safeParse(plan).success).toBe(false);
    expect(
      genericDetailSchema.safeParse({
        kind: 'generic',
        workflowId: dataset,
        status: 'succeeded',
        createdAt: '2026',
        updatedAt: '2026',
        requestText: 'Total',
        datasetId: dataset,
        datasetName: 'Sales',
        plan: legacy.actions,
        results: [
          {
            operation: 'metric',
            metric: 'sum',
            columnIndex: 2,
            columnName: 'Price',
            value: '0.30',
            missing: 0,
          },
        ],
        errorCode: null,
      }).success,
    ).toBe(true);
    expect(
      genericDetailSchema.safeParse({
        kind: 'generic',
        workflowId: dataset,
        status: 'succeeded',
        createdAt: '2026',
        updatedAt: '2026',
        requestText: null,
        datasetId: null,
        datasetName: null,
        plan: null,
        results: null,
        errorCode: null,
      }).success,
    ).toBe(true);
    const token1 = issueGenericApproval(
      context,
      dataset,
      'Total',
      '2026-11-30',
      genericPlanSchema.parse(legacy),
    );
    const token2 = issueGenericApprovalV2(
      context,
      dataset,
      'Total by category',
      '2026-11-30',
      plan,
      columns,
    );
    expect(verifyGenericApproval(context, token1).plan).toEqual(legacy);
    expect(verifyGenericApprovalV2(context, token2, dataset, columns).plan).toEqual(plan);
    expect(() => verifyGenericApproval(context, token2)).toThrow();
    expect(() => verifyGenericApprovalV2(context, token1, dataset, columns)).toThrow();
    expect(() =>
      verifyGenericApprovalV2({ ...context, actor: dataset }, token2, dataset, columns),
    ).toThrow();
    expect(() =>
      verifyGenericApprovalV2({ ...context, workspace: dataset }, token2, dataset, columns),
    ).toThrow();
    expect(() =>
      verifyGenericApprovalV2(context, token2, dataset, [{ name: 'Changed', type: 'text' }]),
    ).toThrow();
    const changed = `${token2.slice(0, -1)}${token2.endsWith('A') ? 'B' : 'A'}`;
    expect(() => verifyGenericApprovalV2(context, token2, context.actor, columns)).toThrow();
    expect(() => verifyGenericApprovalV2(context, changed, dataset, columns)).toThrow();
    vi.useFakeTimers();
    const expiring = issueGenericApprovalV2(context, dataset, 'Total', '2026-11-30', plan, columns);
    vi.advanceTimersByTime(30 * 60_000);
    expect(() => verifyGenericApprovalV2(context, expiring, dataset, columns)).toThrow(
      'invalid or expired',
    );
  });
  it('rejects an encoded approval that exceeds the existing request limit', () => {
    const long = structuredClone(plan);
    (long.steps[0] as { where: unknown }).where = {
      kind: 'compare',
      column: 0,
      op: 'eq',
      value: { type: 'text', value: 'अ'.repeat(130) },
      textMode: 'case_sensitive_literal',
    };
    expect(() => validateGenericPlanV2(long, columns)).not.toThrow();
    expect(() =>
      issueGenericApprovalV2(context, dataset, 'क'.repeat(500), '2026-11-30', long, columns),
    ).toThrow('request size limit');
  });
});

describe('version 2 result contract', () => {
  it('validates persisted result structure, exact percentages and rank order against the plan', () => {
    expect(validateGenericResultV2(result, plan, columns, dataset, 4)).toEqual(result);
  });
  it('rejects another dataset, unexpected metrics, false truncation and incorrect percentage or rank', () => {
    expect(() => validateGenericResultV2(result, plan, columns, context.actor, 4)).toThrow();
    expect(() => validateGenericResultV2(result, plan, columns, dataset, 5)).toThrow();
    const missing = structuredClone(result);
    delete (missing.steps[0] as { diagnostics: { gross?: unknown } }).diagnostics.gross;
    expect(() => validateGenericResultV2(missing, plan, columns, dataset, 4)).toThrow();
    const truncated = structuredClone(result);
    (truncated.steps[0] as { truncated: boolean }).truncated = true;
    expect(() => validateGenericResultV2(truncated, plan, columns, dataset, 4)).toThrow();
    const inaccurate = structuredClone(result);
    (
      inaccurate.steps[2] as { rows: Array<{ values: Record<string, string | null> }> }
    ).rows[0].values.percentage = '33.34';
    expect(() => validateGenericResultV2(inaccurate, plan, columns, dataset, 4)).toThrow(
      'Percentage',
    );
    const order = structuredClone(result);
    (order.steps[3] as { rows: unknown[] }).rows.reverse();
    expect(() => validateGenericResultV2(order, plan, columns, dataset, 4)).toThrow('Ranking');
  });
  it('distinguishes null groups from empty-string groups', () => {
    const data = structuredClone(result);
    for (const step of [0, 2]) {
      (
        data.steps[step] as { rows: Array<{ keys: Array<{ value: string | null }> }> }
      ).rows[0].keys[0].value = null;
      (
        data.steps[step] as { rows: Array<{ keys: Array<{ value: string | null }> }> }
      ).rows[1].keys[0].value = '';
    }
    const ranked = data.steps[3] as { rows: Array<{ keys: Array<{ value: string | null }> }> };
    ranked.rows[0].keys[0].value = '';
    ranked.rows[1].keys[0].value = null;
    expect(validateGenericResultV2(data, plan, columns, dataset, 4)).toEqual(data);
  });
  it('requires null instead of zero for a zero percentage denominator', () => {
    const data = structuredClone(result);
    (
      data.steps[1] as { rows: Array<{ values: Record<string, string | null> }> }
    ).rows[0].values.gross = '0';
    const shares = data.steps[2] as {
      rows: Array<{
        keys: Array<{ column: number; value: string | null }>;
        values: Record<string, string | null>;
        reason: string | null;
      }>;
    };
    shares.rows.forEach((item) => {
      item.values.percentage = null;
      item.reason = 'zero_denominator';
    });
    const ranking = data.steps[3] as { rows: typeof shares.rows };
    ranking.rows = structuredClone(shares.rows);
    expect(validateGenericResultV2(data, plan, columns, dataset, 4)).toEqual(data);
    shares.rows[0].values.percentage = '0';
    shares.rows[0].reason = null;
    expect(() => validateGenericResultV2(data, plan, columns, dataset, 4)).toThrow();
  });
  it('validates signed percentage rounding and ranking without floating-point conversion', () => {
    const data = structuredClone(result);
    (
      data.steps[1] as { rows: Array<{ values: Record<string, string | null> }> }
    ).rows[0].values.gross = '-30';
    const shares = data.steps[2] as {
      rows: Array<{
        keys: Array<{ column: number; value: string | null }>;
        values: Record<string, string | null>;
        reason: string | null;
      }>;
    };
    shares.rows[0].values.percentage = '-33.33';
    shares.rows[1].values.percentage = '-66.67';
    (data.steps[3] as { rows: typeof shares.rows }).rows = structuredClone(shares.rows);
    expect(validateGenericResultV2(data, plan, columns, dataset, 4)).toEqual(data);
    shares.rows[0].values.percentage = '-33.32';
    expect(() => validateGenericResultV2(data, plan, columns, dataset, 4)).toThrow('Percentage');
  });
  it('checks percentage rounding with decimal values beyond JavaScript safe integers', () => {
    const data = structuredClone(result);
    const groups = (data.steps[0] as { rows: Array<{ values: Record<string, string | null> }> })
      .rows;
    groups[0].values.gross = '9007199254740993.01';
    groups[1].values.gross = '9007199254740993.00';
    (
      data.steps[1] as { rows: Array<{ values: Record<string, string | null> }> }
    ).rows[0].values.gross = '18014398509481986.01';
    const shares = (
      data.steps[2] as {
        rows: Array<{
          keys: Array<{ column: number; value: string | null }>;
          values: Record<string, string | null>;
          reason: string | null;
        }>;
      }
    ).rows;
    shares[0].values.percentage = '50.00';
    shares[1].values.percentage = '50.00';
    (data.steps[3] as { rows: typeof shares }).rows = structuredClone(shares);
    expect(validateGenericResultV2(data, plan, columns, dataset, 4)).toEqual(data);
  });
  it('rejects a weekly result whose bucket is not a Monday', () => {
    const weekly = {
      version: 2,
      steps: [
        {
          id: 'week',
          kind: 'aggregate',
          where: null,
          groupBy: [{ kind: 'date', column: 3, bucket: 'week', weekStarts: 'monday' }],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    const data = {
      version: 2,
      datasetId: dataset,
      sourceRows: 4,
      steps: [
        {
          id: 'week',
          kind: 'aggregate',
          matchedRows: 4,
          truncated: false,
          diagnostics: { n: diagnostic },
          rows: [{ keys: [{ column: 3, value: '2026-12-07' }], values: { n: '4' }, reason: null }],
        },
      ],
    };
    expect(validateGenericResultV2(data, weekly, columns, dataset, 4)).toEqual(data);
    data.steps[0].rows[0].keys[0].value = '2026-12-06';
    expect(() => validateGenericResultV2(data, weekly, columns, dataset, 4)).toThrow('Monday');
  });
  it('enforces the approved average precision in result values', () => {
    const average = {
      version: 2,
      steps: [
        {
          id: 'mean',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [
            {
              id: 'value',
              op: 'average',
              expression: { kind: 'column', column: 2 },
              where: null,
              scale: 2,
              rounding: 'half_up',
            },
          ],
        },
      ],
    };
    const data = {
      version: 2,
      datasetId: dataset,
      sourceRows: 4,
      steps: [
        {
          id: 'mean',
          kind: 'aggregate',
          matchedRows: 4,
          truncated: false,
          diagnostics: { value: diagnostic },
          rows: [{ keys: [], values: { value: '2.35' }, reason: null }],
        },
      ],
    };
    expect(validateGenericResultV2(data, average, columns, dataset, 4)).toEqual(data);
    data.steps[0].rows[0].values.value = '2.345';
    expect(() => validateGenericResultV2(data, average, columns, dataset, 4)).toThrow(
      'Average scale',
    );
  });
  it('enforces deterministic ascending tie-breaking while preserving null and empty strings', () => {
    const data = structuredClone(result);
    for (const n of [0, 2]) {
      const rows = (
        data.steps[n] as {
          rows: Array<{
            keys: Array<{ value: string | null }>;
            values: Record<string, string | null>;
          }>;
        }
      ).rows;
      rows[0].keys[0].value = null;
      rows[1].keys[0].value = '';
      rows[0].values[n === 0 ? 'gross' : 'percentage'] = n === 0 ? '15' : '50.00';
      rows[1].values[n === 0 ? 'gross' : 'percentage'] = n === 0 ? '15' : '50.00';
    }
    const shares = (
      data.steps[2] as {
        rows: Array<{
          keys: Array<{ value: string | null }>;
          values: Record<string, string | null>;
          reason: string | null;
        }>;
      }
    ).rows;
    (data.steps[3] as { rows: typeof shares }).rows = [
      structuredClone(shares[1]),
      structuredClone(shares[0]),
    ];
    expect(validateGenericResultV2(data, plan, columns, dataset, 4)).toEqual(data);
    (data.steps[3] as { rows: typeof shares }).rows.reverse();
    expect(() => validateGenericResultV2(data, plan, columns, dataset, 4)).toThrow('Ranking');
  });
  it('accepts explicit ordering by a grouped column and validates its direction', () => {
    const byGroup = structuredClone(plan);
    (byGroup.steps[3] as { sortBy: unknown; direction: string }).sortBy = {
      kind: 'group',
      column: 0,
    };
    (byGroup.steps[3] as { direction: string }).direction = 'asc';
    const data = structuredClone(result);
    const shares = (data.steps[2] as { rows: unknown[] }).rows;
    (data.steps[3] as { rows: unknown[] }).rows = structuredClone(shares);
    expect(validateGenericResultV2(data, byGroup, columns, dataset, 4)).toEqual(data);
    (data.steps[3] as { rows: unknown[] }).rows.reverse();
    expect(() => validateGenericResultV2(data, byGroup, columns, dataset, 4)).toThrow('Ranking');
    (byGroup.steps[3] as { direction: string }).direction = 'desc';
    expect(validateGenericResultV2(data, byGroup, columns, dataset, 4)).toEqual(data);
  });
});
