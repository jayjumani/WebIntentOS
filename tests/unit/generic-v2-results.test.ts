import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GenericV2Results } from '@/components/executions/generic-v2-results';
import { genericWorkflowDetailV2Schema } from '@/lib/generic-workflows/workflow-detail-v2';

describe('version 2 result presentation', () => {
  it('charts each available grouped metric while retaining all exact values in the table', () => {
    const dataset = '20000000-0000-4000-8000-000000000003';
    const detail = genericWorkflowDetailV2Schema.parse({
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: '20000000-0000-4000-8000-000000000004',
      status: 'succeeded',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      requestText: 'Compare revenue and profit',
      datasetId: dataset,
      datasetName: 'Synthetic',
      columnNames: ['Region', 'Revenue', 'Profit'],
      errorCode: null,
      plan: {
        version: 2,
        steps: [
          {
            id: 'comparison',
            kind: 'aggregate',
            where: null,
            groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
            metrics: [
              { id: 'revenue', op: 'sum', expression: { kind: 'column', column: 1 }, where: null },
              { id: 'profit', op: 'sum', expression: { kind: 'column', column: 2 }, where: null },
            ],
          },
        ],
      },
      result: {
        version: 2,
        datasetId: dataset,
        sourceRows: 3,
        steps: [
          {
            id: 'comparison',
            kind: 'aggregate',
            matchedRows: 3,
            truncated: false,
            diagnostics: {
              revenue: { consideredRows: 3, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
              profit: { consideredRows: 3, missingRows: 1, invalidRows: 0, zeroDivisionRows: 0 },
            },
            rows: [
              {
                keys: [{ column: 0, value: 'North' }],
                values: { revenue: '100.25', profit: '10' },
                reason: null,
              },
              {
                keys: [{ column: 0, value: 'South' }],
                values: { revenue: '250', profit: '-5.5' },
                reason: null,
              },
              {
                keys: [{ column: 0, value: 'West' }],
                values: { revenue: '75', profit: null },
                reason: null,
              },
            ],
          },
        ],
      },
    });
    const html = renderToStaticMarkup(createElement(GenericV2Results, { detail }));
    expect(html).toContain('Bar chart for comparison: revenue');
    expect(html).toContain('Bar chart for comparison: profit');
    expect(html).toContain('South: -5.5');
    expect(html).toContain('Unavailable values are omitted.');
    expect(html).toContain('100.25');
    expect(html).toContain('Unavailable');
    expect(html).toContain('Region: North');
    expect(html).toContain('SUM of Profit: 3 rows considered; 1 missing');
    expect(html).toContain('SUM of Revenue by group');
  });

  it('displays grouped percentage and growth values, including missing results', () => {
    const dataset = '20000000-0000-4000-8000-000000000003';
    const detail = genericWorkflowDetailV2Schema.parse({
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: '20000000-0000-4000-8000-000000000004',
      status: 'succeeded',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      requestText: 'Show the results',
      datasetId: dataset,
      datasetName: 'Synthetic',
      errorCode: null,
      plan: {
        version: 2,
        steps: [
          {
            id: 'total',
            kind: 'aggregate',
            where: null,
            groupBy: [],
            metrics: [{ id: 'count', op: 'count_rows', where: null }],
          },
        ],
      },
      result: {
        version: 2,
        datasetId: dataset,
        sourceRows: 2,
        steps: [
          {
            id: 'share',
            kind: 'percentage',
            rows: [
              {
                keys: [{ column: 0, value: 'West' }],
                values: { percentage: '50.5' },
                reason: null,
              },
              {
                keys: [{ column: 0, value: 'East' }],
                values: { percentage: null },
                reason: 'zero_denominator',
              },
            ],
          },
          {
            id: 'growth',
            kind: 'growth',
            rows: [
              {
                keys: [{ column: 1, value: '2026-02-01' }],
                values: { growth: '10' },
                reason: null,
              },
            ],
          },
        ],
      },
    });
    const html = renderToStaticMarkup(createElement(GenericV2Results, { detail }));
    expect(html).toContain('West');
    expect(html).toContain('50.5%');
    expect(html).toContain('Unavailable (division by zero)');
    expect(html).toContain('10%');
  });
});
