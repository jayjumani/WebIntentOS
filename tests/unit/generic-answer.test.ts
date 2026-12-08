import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { genericAnswer } from '@/lib/analytics/generic-answer';
import { GenericResults } from '@/components/dashboard/generic-planner';
import type { GenericDetail } from '@/lib/generic-workflows/contracts';

const datasetId = '50000000-0000-4000-8000-000000000011';
const grouped = {
  operation: 'group_sum' as const,
  datasetId,
  groupIndex: 0,
  valueIndex: 1,
  groupName: 'Category',
  valueName: 'Sales',
  excludedRows: 1,
  truncated: false,
  groups: [
    { value: 'Electronics', total: '50000', count: 2 },
    { value: 'Furniture', total: '30000', count: 1 },
  ],
};
function detail(results: GenericDetail['results']): GenericDetail {
  return {
    kind: 'generic',
    workflowId: '50000000-0000-4000-8000-000000000013',
    status: 'succeeded',
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
    requestText: 'Sales by category',
    datasetId,
    datasetName: 'Sales',
    plan: [{ operation: 'group_sum', groupIndex: 0, valueIndex: 1 }],
    results,
    errorCode: null,
  };
}
describe('approved generic answers', () => {
  it('does not add ranking or percentages to an approved grouped sum', () => {
    const answer = genericAnswer(detail([grouped])).join(' ');
    expect(answer).toContain('Totals for Sales by Category');
    expect(answer).toContain('1 row was excluded because the group or value was missing');
    expect(answer).not.toMatch(/highest|lowest|top five|bottom five|%/i);
    const html = renderToStaticMarkup(createElement(GenericResults, { detail: detail([grouped]) }));
    expect(html).toContain('Electronics');
    expect(html).toContain('50000');
    expect(html).toContain('Bar chart of Sales totals by Category');
    expect(html).not.toContain('Share of included total');
  });
  it('keeps exact grouped totals when a chart cannot safely represent their scale', () => {
    const html = renderToStaticMarkup(
      createElement(GenericResults, {
        detail: detail([
          { ...grouped, groups: [{ value: 'Large', total: '99999999999999999999', count: 1 }] },
        ]),
      }),
    );
    expect(html).toContain('Chart scale is unavailable');
    expect(html).toContain('99999999999999999999');
    expect(html).not.toContain('Bar chart of Sales totals');
  });
  it('states when a grouped result is truncated', () => {
    expect(genericAnswer(detail([{ ...grouped, truncated: true }]))[0]).toContain(
      'Only the leading 100 groups',
    );
  });
  it('describes persisted metric values and missing values without inventing results', () => {
    const result = {
      operation: 'metric' as const,
      metric: 'sum' as const,
      columnIndex: 1,
      columnName: 'Sales',
      value: '27.50',
      missing: 2,
    };
    expect(genericAnswer(detail([result]))[0]).toBe(
      'Total for Sales: 27.50. 2 missing values were excluded.',
    );
    expect(genericAnswer({ ...detail(null), status: 'failed' })).toEqual([]);
  });
});
