import { describe, expect, it } from 'vitest';
import { objectiveSchema, verifyDetail } from '../../src/lib/workflows/contracts';

const detail = {
  workflowId: '00000000-0000-4000-8000-000000000001',
  status: 'succeeded',
  actionLabel: 'Orders with pending payments',
  requestText: 'Find orders with pending payments.',
  question: null,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:01Z',
  errorCode: null,
  dateRange: { start: '2026-11-24', endExclusive: '2026-12-01', timezone: 'Asia/Kolkata' },
  clock: { mode: 'demo', businessDate: '2026-11-30' },
  steps: [{ stepId: 'step-1', status: 'succeeded' }],
  verification: 'verified',
  result: {
    rows: [
      {
        orderId: 'synthetic',
        orderDate: '2026-11-30',
        orderStatus: 'shipped',
        total: '9999999999999999.01',
        currency: 'INR',
        paymentStatus: 'pending',
        pendingPaymentAmount: '0.30',
        customer: null,
      },
    ],
    nextCursor: null,
    matchingOrders: 1,
    pendingTotals: [{ currency: 'INR', amount: '0.30', orders: 1 }],
    source: 'orders and payments',
    verification: 'verified',
  },
};

describe('workflow request and result verification', () => {
  it('rejects unknown authorization fields and empty requests', () => {
    expect(() => objectiveSchema.parse({ text: 'x', workspace: 'other' })).toThrow();
    expect(() => objectiveSchema.parse({ text: 'x', workspaceId: 'other' })).toThrow();
    expect(() => objectiveSchema.parse({ text: 'x', actorId: 'other' })).toThrow();
    expect(() => objectiveSchema.parse({ text: ' ' })).toThrow();
  });
  it('preserves exact decimal strings and accepts order status independent of payment status', () => {
    expect(verifyDetail(detail).result?.rows[0].total).toBe('9999999999999999.01');
    expect(verifyDetail(detail).result?.rows[0].orderStatus).toBe('shipped');
  });
  it('removes payment amounts and inferred currency totals before returning results', () => {
    const result = verifyDetail(detail).result;
    expect(result).not.toHaveProperty('pendingTotals');
    expect(result?.rows[0]).not.toHaveProperty('pendingPaymentAmount');
    expect(result?.rows[0].currency).toBe('INR');
  });
  it('rejects floats, duplicate rows, out-of-window dates and unverified results', () => {
    const row = detail.result.rows[0];
    expect(() =>
      verifyDetail({ ...detail, result: { ...detail.result, rows: [{ ...row, total: 1.25 }] } }),
    ).toThrow();
    expect(() =>
      verifyDetail({ ...detail, result: { ...detail.result, rows: [row, row] } }),
    ).toThrow();
    expect(() =>
      verifyDetail({
        ...detail,
        result: { ...detail.result, rows: [{ ...row, orderDate: '2026-12-01' }] },
      }),
    ).toThrow();
    expect(() => verifyDetail({ ...detail, status: 'received' })).toThrow();
  });
});
