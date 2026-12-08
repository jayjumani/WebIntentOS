import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/commerce-executions/reconcile/route';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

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
const recoveryId = '73000000-0000-4000-8000-000000000001';
const workflowId = '73000000-0000-4000-8000-000000000002';
const context = {
  actor: 'actor-a',
  workspace: 'workspace-a',
  role: 'analyst',
  permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
};
function request(body: unknown, origin = 'https://site.invalid') {
  return new Request('https://site.invalid/api/commerce-executions/reconcile', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue(context as never);
  vi.mocked(callRpc).mockResolvedValue({ status: 'unknown' });
});
it('returns unknown without interpreting absence as failure', async () => {
  const response = await POST(request({ recoveryId }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'unknown' });
  expect(vi.mocked(callRpc).mock.calls[0][2]).toMatchObject({ expected_workspace: 'workspace-a' });
  expect(vi.mocked(callRpc).mock.calls[0][2]).not.toHaveProperty('recoveryId');
});
it('returns the exact committed workflow without executing it', async () => {
  vi.mocked(callRpc).mockResolvedValue({ status: 'succeeded', workflowId });
  const response = await POST(request({ recoveryId }));
  expect(await response.json()).toEqual({ status: 'succeeded', workflowId });
  expect(vi.mocked(callRpc).mock.calls.map((call) => call[1])).toEqual(['wi_commerce_reconcile']);
});
it('rejects untrusted identifiers, missing authentication and revoked permission', async () => {
  expect((await POST(request({ recoveryId, workspace: 'workspace-b' }))).status).toBe(400);
  expect((await POST(request({ recoveryId: 'invalid' }))).status).toBe(400);
  expect((await POST(request({ recoveryId }, 'https://evil.invalid'))).status).toBe(403);
  vi.mocked(actorContext).mockRejectedValueOnce(
    new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in'),
  );
  expect((await POST(request({ recoveryId }))).status).toBe(401);
  vi.mocked(actorContext).mockResolvedValueOnce({ ...context, permissions: new Set() } as never);
  expect((await POST(request({ recoveryId }))).status).toBe(403);
  expect(callRpc).not.toHaveBeenCalled();
});
it('fails closed on malformed results and database failure', async () => {
  vi.mocked(callRpc).mockResolvedValueOnce({ status: 'succeeded' });
  expect((await POST(request({ recoveryId }))).status).toBe(503);
  vi.mocked(callRpc).mockRejectedValueOnce(new Error('sensitive database detail'));
  const response = await POST(request({ recoveryId }));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('sensitive database detail');
});
