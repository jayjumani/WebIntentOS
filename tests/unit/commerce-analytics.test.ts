import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/analytics/route';
import { actorContext, WorkflowError } from '@/lib/workflows/server';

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
}));
const actor = '60000000-0000-4000-8000-000000000001';
const rpc = vi.fn();
const summary = {
  operation: 'revenue_summary',
  currency: 'USD',
  startDate: null,
  endDate: null,
  grouping: null,
  result: {
    totalRevenue: '33.500000',
    orderCount: 3,
    unitsSold: '5.500',
    averageOrderValue: '11.166667',
  },
};
function request(body: unknown, origin = 'https://site.invalid') {
  return new Request('https://site.invalid/api/analytics', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({
    actor,
    workspace: 'session-workspace',
    role: 'analyst',
    permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
    service: { rpc },
    secret: 'synthetic',
  } as never);
  rpc.mockReturnValue({ abortSignal: async () => ({ data: summary, error: null }) });
});
describe('commerce analytics HTTP boundary', () => {
  it('uses the session actor and exposes decimal strings unchanged', async () => {
    const response = await POST(request({ operation: 'revenue_summary' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(rpc).toHaveBeenCalledWith(
      'wi_commerce_analytics',
      expect.objectContaining({ actor, operation: 'revenue_summary' }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
  });
  it.each([
    { operation: 'DROP TABLE' },
    { operation: 'revenue_summary', workspaceId: 'another-workspace' },
    { operation: 'revenue_summary', actor },
    { operation: 'revenue_trends', grouping: 'year' },
    { operation: 'revenue_trends' },
    { operation: 'revenue_summary', startDate: '2026-02-30' },
    { operation: 'revenue_summary', startDate: '2026-12-02', endDate: '2026-12-01' },
  ])('rejects unrecognized or invalid parameters: %j', async (input) => {
    expect((await POST(request(input))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('rejects foreign origins, missing sessions, viewers and revoked grants', async () => {
    expect(
      (await POST(request({ operation: 'revenue_summary' }, 'https://other.invalid'))).status,
    ).toBe(403);
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(401);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'viewer',
      permissions: new Set(),
    } as never);
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(403);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'analyst',
      permissions: new Set(['intent.execute.read', 'orders.read']),
    } as never);
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('returns an empty filtered result without fabricating an average', async () => {
    rpc.mockReturnValue({
      abortSignal: async () => ({
        data: {
          ...summary,
          result: { totalRevenue: '0', orderCount: 0, unitsSold: '0', averageOrderValue: null },
        },
        error: null,
      }),
    });
    const response = await POST(request({ operation: 'revenue_summary' }));
    expect(response.status).toBe(200);
    expect((await response.json()).result).toEqual({
      totalRevenue: '0',
      orderCount: 0,
      unitsSold: '0',
      averageOrderValue: null,
    });
  });
  it('fails closed on database rejection, malformed result, and unavailable dataset', async () => {
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'FORBIDDEN' } }),
    });
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(403);
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'NOT_FOUND' } }),
    });
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(404);
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'private database details' } }),
    });
    const failure = await POST(request({ operation: 'revenue_summary' }));
    expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain('private database details');
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({
        data: { ...summary, result: { ...summary.result, totalRevenue: 33.5 } },
        error: null,
      }),
    });
    expect((await POST(request({ operation: 'revenue_summary' }))).status).toBe(503);
  });
  it('passes only validated day, week or month grouping to the fixed function', async () => {
    const output = {
      operation: 'revenue_trends',
      currency: 'USD',
      startDate: '2026-11-01',
      endDate: null,
      grouping: 'week',
      result: { rows: [], truncated: false },
    };
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: output, error: null }) });
    expect(
      (
        await POST(
          request({ operation: 'revenue_trends', startDate: '2026-11-01', grouping: 'week' }),
        )
      ).status,
    ).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'wi_commerce_analytics',
      expect.objectContaining({ start_date: '2026-11-01', bucket: 'week' }),
    );
  });
  it.each(['revenue_by_region', 'top_products'] as const)(
    'accepts a valid %s response',
    async (operation) => {
      const result =
        operation === 'revenue_by_region' ? { rows: [], truncated: false } : { rows: [] };
      rpc.mockReturnValueOnce({
        abortSignal: async () => ({
          data: {
            operation,
            currency: 'USD',
            startDate: null,
            endDate: null,
            grouping: null,
            result,
          },
          error: null,
        }),
      });
      expect((await POST(request({ operation }))).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith(
        'wi_commerce_analytics',
        expect.objectContaining({ operation }),
      );
    },
  );
});
