import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/interpret/route';
import { actorContext, WorkflowError } from '@/lib/workflows/server';
import { configuredProvider } from '@/lib/intent-planning/provider';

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
vi.mock('@/lib/intent-planning/provider', () => ({ configuredProvider: vi.fn() }));
const propose = vi.fn();
const objective = (operation: string, grouping: string | null = null) => ({
  operation,
  grouping,
  startDate: null,
  endDate: null,
  lastMonths: null,
});
function request(body: unknown, origin = 'https://site.invalid') {
  return new Request('https://site.invalid/api/interpret', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({
    actor: 'session-actor',
    workspace: 'session-workspace',
    secret: 'synthetic-test-secret',
    role: 'analyst',
    permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
  } as never);
  vi.mocked(configuredProvider).mockReturnValue({ propose });
  propose.mockResolvedValue({
    status: 'ready',
    clarification: null,
    objectives: [objective('revenue_summary')],
  });
});
describe('interpretation API', () => {
  it('authenticates, validates and returns a plan without executing analytics', async () => {
    const result = await POST(request({ question: 'What is my revenue?' }));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      status: 'ready',
      validation: 'validated',
      objectives: [{ action: { operation: 'revenue_summary' } }],
    });
    expect(result.headers.get('cache-control')).toContain('no-store');
    expect(propose).toHaveBeenCalledWith('What is my revenue?', expect.any(String));
  });
  it('supports multi-objective and clarification responses', async () => {
    propose.mockResolvedValueOnce({
      status: 'ready',
      clarification: null,
      objectives: [
        objective('revenue_summary'),
        objective('revenue_by_region'),
        objective('top_products'),
        objective('revenue_trends', 'month'),
      ],
    });
    const plan = await POST(request({ question: 'Revenue, regions, products and monthly trends' }));
    expect((await plan.json()).objectives).toHaveLength(4);
    propose.mockResolvedValueOnce({
      status: 'clarification',
      clarification: 'Please clarify the metric.',
      objectives: [],
    });
    const clarification = await POST(request({ question: 'Show my best products' }));
    expect(await clarification.json()).toMatchObject({ status: 'clarification', objectives: [] });
  });
  it.each([
    { question: '' },
    { question: 'Revenue', workspaceId: 'other' },
    { question: 'Revenue', actor: 'other' },
    { question: 'x'.repeat(501) },
  ])('rejects invalid request data', async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(propose).not.toHaveBeenCalled();
  });
  it('rejects unauthenticated, viewer, revoked and cross-origin requests before invoking provider', async () => {
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(401);
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(403, 'FORBIDDEN', 'An active workspace is required.'),
    );
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(403);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'viewer',
      permissions: new Set(),
    } as never);
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(403);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'analyst',
      permissions: new Set(['intent.execute.read', 'orders.read']),
    } as never);
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(403);
    expect((await POST(request({ question: 'Revenue' }, 'https://evil.invalid'))).status).toBe(403);
    expect(propose).not.toHaveBeenCalled();
  });
  it('fails safely on malformed model output and provider timeout', async () => {
    propose.mockResolvedValueOnce({
      status: 'ready',
      clarification: null,
      objectives: [objective('execute_sql')],
    });
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(502);
    propose.mockRejectedValueOnce(
      new WorkflowError(503, 'PROVIDER_UNAVAILABLE', 'The service timed out.'),
    );
    expect((await POST(request({ question: 'Revenue' }))).status).toBe(503);
  });
});
