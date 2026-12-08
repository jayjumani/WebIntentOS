import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/executions/[id]/route';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/workflows/server', () => ({
  WorkflowError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
  actorContext: vi.fn(),
  callRpc: vi.fn(),
}));
const id = '70000000-0000-4000-8000-000000000001';
const args = { params: Promise.resolve({ id }) };
const request = () => new Request(`https://site.invalid/api/executions/${id}`);
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({ actor: 'a', workspace: 'w' } as never);
});
it('returns validated commerce results from authorized history', async () => {
  vi.mocked(callRpc).mockResolvedValue({
    kind: 'commerce',
    workflowId: id,
    status: 'succeeded',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    requestText: 'Revenue',
    businessDate: '2026-11-30',
    clockMode: 'demo',
    plan: [{ operation: 'revenue_summary' }],
    results: [
      {
        operation: 'revenue_summary',
        currency: 'USD',
        startDate: null,
        endDate: null,
        grouping: null,
        result: { totalRevenue: '27.60', orderCount: 1, unitsSold: '3', averageOrderValue: '27.6' },
      },
    ],
    errorCode: null,
  });
  const response = await GET(request(), args);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    kind: 'commerce',
    results: [{ result: { totalRevenue: '27.60' } }],
  });
});
it('falls back to the existing pending-payment detail function', async () => {
  vi.mocked(callRpc)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({
      workflowId: id,
      status: 'needs_clarification',
      actionLabel: null,
      requestText: 'Recent orders',
      question: 'Which orders?',
      createdAt: '2026-11-30T00:00:00Z',
      updatedAt: '2026-11-30T00:00:00Z',
      errorCode: null,
      dateRange: { start: '2026-11-24', endExclusive: '2026-12-01', timezone: 'Asia/Kolkata' },
      clock: { mode: 'demo', businessDate: '2026-11-30' },
      steps: [],
      verification: null,
      result: null,
    });
  expect((await GET(request(), args)).status).toBe(200);
  expect(vi.mocked(callRpc).mock.calls.map((call) => call[1])).toEqual([
    'wi_commerce_detail',
    'wi_detail',
  ]);
});
it('does not return results after authorization is revoked', async () => {
  vi.mocked(callRpc).mockRejectedValue(new WorkflowError(403, 'FORBIDDEN', 'Denied'));
  expect((await GET(request(), args)).status).toBe(403);
});
it('returns redacted metadata for an authorized non-owner', async () => {
  vi.mocked(callRpc).mockResolvedValue({
    kind: 'commerce',
    workflowId: id,
    status: 'succeeded',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    requestText: null,
    businessDate: '2026-11-30',
    clockMode: 'demo',
    plan: null,
    results: null,
    errorCode: null,
  });
  const response = await GET(request(), args);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ requestText: null, plan: null, results: null });
});
