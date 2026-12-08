import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/commerce-executions/route';
import { issueApproval, verifyApproval } from '@/lib/commerce-workflows/approval';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';
import type { InterpretationPlan } from '@/lib/intent-planning/contracts';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/workflows/server', async () => {
  const { createHash } = await import('node:crypto');
  return {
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
    hashKey: (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const context = {
  actor: 'actor-a',
  workspace: 'workspace-a',
  secret: 'test-secret',
  role: 'analyst',
  permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
};
const plan: Extract<InterpretationPlan, { status: 'ready' }> = {
  status: 'ready',
  question: 'Revenue and monthly trend',
  businessDate: '2026-11-30',
  timezone: 'Asia/Kolkata',
  validation: 'validated',
  objectives: [
    { label: 'Revenue and orders', action: { operation: 'revenue_summary' } },
    {
      label: 'Revenue trend',
      action: {
        operation: 'revenue_trends',
        grouping: 'month',
        startDate: '2026-09-01',
        endDate: '2026-11-30',
      },
    },
  ],
};
const rpc = vi.fn();
const workflowId = '70000000-0000-4000-8000-000000000001';
function request(body: unknown, origin = 'https://site.invalid') {
  return new Request('https://site.invalid/api/commerce-executions', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({ ...context, service: { rpc } } as never);
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { workflowId, status: 'succeeded' }, error: null }),
  });
  vi.mocked(callRpc).mockResolvedValue({
    kind: 'commerce',
    workflowId,
    status: 'succeeded',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    requestText: plan.question,
    businessDate: plan.businessDate,
    clockMode: 'demo',
    plan: plan.objectives.map(({ action }) => action),
    errorCode: null,
    results: [
      {
        operation: 'revenue_summary',
        currency: 'USD',
        startDate: null,
        endDate: null,
        grouping: null,
        result: { totalRevenue: '27.6', orderCount: 1, unitsSold: '3', averageOrderValue: '27.6' },
      },
      {
        operation: 'revenue_trends',
        currency: 'USD',
        startDate: '2026-09-01',
        endDate: '2026-11-30',
        grouping: 'month',
        result: { rows: [], truncated: false },
      },
    ],
  });
});
describe('approved commerce execution', () => {
  it('binds approval to the exact actor, workspace, question and actions', () => {
    const token = issueApproval(context, plan, 'demo');
    expect(verifyApproval(context, token).actions).toEqual(
      plan.objectives.map(({ action }) => action),
    );
    expect(() => verifyApproval({ ...context, actor: 'actor-b' }, token)).toThrow();
    expect(() => verifyApproval({ ...context, workspace: 'workspace-b' }, token)).toThrow();
    const [payload, sig] = token.split('.');
    const edited = JSON.parse(Buffer.from(payload, 'base64url').toString());
    edited.actions[0].operation = 'top_products';
    expect(() =>
      verifyApproval(
        context,
        `${Buffer.from(JSON.stringify(edited)).toString('base64url')}.${sig}`,
      ),
    ).toThrow();
  });
  it('rejects an expired approval', () => {
    vi.useFakeTimers();
    try {
      const token = issueApproval(context, plan, 'demo');
      vi.advanceTimersByTime(30 * 60_000);
      expect(() => verifyApproval(context, token)).toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
  it('executes only after approval and sends the same idempotency key on retry', async () => {
    const token = issueApproval(context, plan, 'demo');
    const first = await POST(request({ approvalToken: token, approved: true }));
    expect(first.status).toBe(200);
    expect((await first.json()).results).toHaveLength(2);
    expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(200);
    expect(rpc.mock.calls[0][1]).toMatchObject({
      actor: 'actor-a',
      expected_workspace: 'workspace-a',
      request_text: plan.question,
      actions: plan.objectives.map(({ action }) => action),
    });
    expect(rpc.mock.calls[0][1].key_hash).toBe(rpc.mock.calls[1][1].key_hash);
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
  });
  it.each([
    { approvalToken: 'invalid', approved: true },
    { approvalToken: 'invalid', approved: false },
    { approvalToken: 'invalid', approved: true, workspaceId: 'workspace-b' },
  ])('rejects invalid approval requests', async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('rejects missing sessions, changed permissions and cross-origin requests', async () => {
    const token = issueApproval(context, plan, 'demo');
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in'),
    );
    expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(401);
    vi.mocked(actorContext).mockResolvedValueOnce({ ...context, permissions: new Set() } as never);
    expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(403);
    expect(
      (await POST(request({ approvalToken: token, approved: true }, 'https://evil.invalid')))
        .status,
    ).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('fails safely when execution outcome is unknown', async () => {
    const token = issueApproval(context, plan, 'demo');
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'private failure' } }),
    });
    const response = await POST(request({ approvalToken: token, approved: true }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private failure');
  });
  it('reuses the same approval key after a lost response', async () => {
    const token = issueApproval(context, plan, 'demo');
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'connection lost' } }),
    });
    expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(503);
    expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(200);
    expect(rpc.mock.calls[0][1].key_hash).toBe(rpc.mock.calls[1][1].key_hash);
  });
  it('reports an uncertain outcome when committed execution detail cannot be read', async () => {
    const token = issueApproval(context, plan, 'demo');
    vi.mocked(callRpc).mockRejectedValueOnce(new Error('sensitive database detail'));
    const response = await POST(request({ approvalToken: token, approved: true }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('sensitive database detail');
  });
  it('does not send an expired approval to the database', async () => {
    vi.useFakeTimers();
    try {
      const token = issueApproval(context, plan, 'demo');
      vi.advanceTimersByTime(30 * 60_000);
      expect((await POST(request({ approvalToken: token, approved: true }))).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
