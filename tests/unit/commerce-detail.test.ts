import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CommerceExecutionDetail } from '@/components/executions/commerce-detail';
import type { CommerceDetail } from '@/lib/commerce-workflows/contracts';

it('shows the approved plan, actual result values and calculation explanation', () => {
  const detail: CommerceDetail = {
    kind: 'commerce',
    workflowId: '70000000-0000-4000-8000-000000000001',
    status: 'succeeded',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    requestText: 'Revenue and regions?',
    businessDate: '2026-11-30',
    clockMode: 'demo',
    plan: [{ operation: 'revenue_summary' }, { operation: 'revenue_by_region' }],
    results: [
      {
        operation: 'revenue_summary',
        currency: 'USD',
        startDate: null,
        endDate: null,
        grouping: null,
        result: {
          totalRevenue: '31.50',
          orderCount: 2,
          unitsSold: '3',
          averageOrderValue: '15.75',
        },
      },
      {
        operation: 'revenue_by_region',
        currency: 'USD',
        startDate: null,
        endDate: null,
        grouping: null,
        result: {
          rows: [{ region: 'North', revenue: '31.50', orderCount: 2, revenuePercentage: '100' }],
          truncated: false,
        },
      },
    ],
    errorCode: null,
  };
  const html = renderToStaticMarkup(createElement(CommerceExecutionDetail, { detail }));
  expect(html).toContain('Revenue and regions?');
  expect(html).toContain('Approval: Approved');
  expect(html).toContain('Approved plan');
  expect(html).toContain('31.50');
  expect(html).toContain('North');
  expect(html).toContain('Revenue is quantity multiplied by unit price');
  expect(html).toContain('<meter');
});
