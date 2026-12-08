import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { POST as prepare } from '@/app/api/generic-interpret/route';
import { POST as execute } from '@/app/api/generic-executions/route';
import { POST as executeV2 } from '@/app/api/generic-executions/v2/route';
import { GET as retrieve } from '@/app/api/generic-executions/[id]/route';
import { actorContext, callRpc } from '@/lib/workflows/server';
import { configuredGenericProvider } from '@/lib/intent-planning/provider';
import { issueGenericApprovalV2 } from '@/lib/intent-planning/generic-approval-v2';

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
  hashKey: (value: string) => createHash('sha256').update(value).digest('hex'),
}));
vi.mock('@/lib/intent-planning/provider', () => ({ configuredGenericProvider: vi.fn() }));
const actor = '10000000-0000-4000-8000-000000000001';
const workspace = '10000000-0000-4000-8000-000000000002';
const dataset = '10000000-0000-4000-8000-000000000003';
const workflow = '10000000-0000-4000-8000-000000000004';
const other = '10000000-0000-4000-8000-000000000005';
const actions = [
  { operation: 'metric', metric: 'sum', columnIndex: 1 },
  { operation: 'group_sum', groupIndex: 0, valueIndex: 1 },
];
const detail = {
  kind: 'generic',
  workflowId: workflow,
  status: 'succeeded',
  createdAt: '2026-11-30',
  updatedAt: '2026-11-30',
  requestText: 'Total by region',
  datasetId: dataset,
  datasetName: 'Sales',
  plan: actions,
  results: [
    {
      operation: 'metric',
      metric: 'sum',
      columnIndex: 1,
      columnName: 'Sales',
      value: '10000',
      missing: 0,
    },
    {
      operation: 'group_sum',
      datasetId: dataset,
      groupIndex: 0,
      valueIndex: 1,
      groupName: 'Region',
      valueName: 'Sales',
      excludedRows: 0,
      truncated: false,
      groups: [{ value: 'West', total: '4000', count: 2 }],
    },
  ],
  errorCode: null,
};
const proposed = {
  status: 'ready',
  clarification: null,
  actions: [
    { ...actions[0], groupIndex: null, valueIndex: null },
    { ...actions[1], metric: null, columnIndex: null },
  ],
};
const proposeGeneric = vi.fn();
const rpc = vi.fn();
function context(overrides: object = {}) {
  return {
    actor,
    workspace,
    secret: 'synthetic-only-signing-key',
    role: 'analyst',
    permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
    service: { rpc },
    ...overrides,
  };
}
function post(path: string, body: unknown, origin = 'http://localhost:3000') {
  return new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
async function token() {
  const response = await prepare(
    post('/api/generic-interpret', { question: 'Total by region', datasetId: dataset }),
  );
  expect(response.status).toBe(200);
  return (await response.json()).approvalToken as string;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', '');
  vi.mocked(actorContext).mockResolvedValue(context() as never);
  vi.mocked(configuredGenericProvider).mockReturnValue({ proposeGeneric });
  proposeGeneric.mockResolvedValue(proposed);
  rpc.mockImplementation((name: string) => ({
    abortSignal: async () =>
      name === 'wi_generic_profile'
        ? {
            data: {
              id: dataset,
              name: 'Sales',
              columns: [
                { name: 'Region', type: 'text' },
                { name: 'Sales', type: 'decimal' },
              ],
            },
            error: null,
          }
        : { data: { workflowId: workflow, status: 'succeeded' }, error: null },
  }));
  vi.mocked(callRpc).mockResolvedValue(detail);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe('generic dataset workflow routes', () => {
  it('issues a dataset-bound advanced plan only with both explicit gates enabled', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
    vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', 'true');
    const plan = {
      version: 2,
      steps: [
        {
          id: 'sales',
          kind: 'aggregate',
          where: null,
          groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
          metrics: [
            { id: 'total', op: 'sum', expression: { kind: 'column', column: 1 }, where: null },
          ],
        },
      ],
    };
    const proposeGenericV2 = vi
      .fn()
      .mockResolvedValue({ status: 'ready', clarification: null, plan });
    vi.mocked(configuredGenericProvider).mockReturnValue({ proposeGeneric, proposeGenericV2 });
    const response = await prepare(
      post('/api/generic-interpret', { question: 'Total by region', datasetId: dataset }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ planVersion: 2, plan, datasetId: dataset, actions: [] });
    expect(body.approvalToken).toEqual(expect.any(String));
    expect(proposeGenericV2).toHaveBeenCalledTimes(1);
  });
  it('routes an approved advanced plan through snapshot calculation and persisted detail', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
    vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', 'true');
    const columns = [
      { name: 'Region', type: 'text' },
      { name: 'Sales', type: 'decimal' },
    ];
    const plan = {
      version: 2,
      steps: [
        {
          id: 'sales',
          kind: 'aggregate',
          where: null,
          groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
          metrics: [
            { id: 'total', op: 'sum', expression: { kind: 'column', column: 1 }, where: null },
          ],
        },
      ],
    };
    const result = {
      version: 2,
      datasetId: dataset,
      sourceRows: 2,
      steps: [
        {
          id: 'sales',
          kind: 'aggregate',
          matchedRows: 2,
          truncated: false,
          diagnostics: {
            total: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
          },
          rows: [
            { keys: [{ column: 0, value: 'East' }], values: { total: '20' }, reason: null },
            { keys: [{ column: 0, value: 'West' }], values: { total: '10' }, reason: null },
          ],
        },
      ],
    };
    vi.mocked(configuredGenericProvider).mockReturnValue({
      proposeGeneric,
      proposeGenericV2: vi.fn().mockResolvedValue({ status: 'ready', clarification: null, plan }),
    });
    rpc.mockImplementation((name: string) => ({
      abortSignal: async () =>
        name === 'wi_generic_profile'
          ? { data: { id: dataset, name: 'Sales', rowCount: 2, columns }, error: null }
          : name === 'wi_generic_snapshot_v2'
            ? {
                data: {
                  datasetId: dataset,
                  columns,
                  rowCount: 2,
                  duplicateRows: 0,
                  rows: [
                    ['West', '10'],
                    ['East', '20'],
                  ],
                  snapshotHash: 'a'.repeat(64),
                },
                error: null,
              }
            : { data: { workflowId: workflow, status: 'succeeded' }, error: null },
    }));
    vi.mocked(callRpc).mockResolvedValue({
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: workflow,
      status: 'succeeded',
      createdAt: '2026-11-30',
      updatedAt: '2026-11-30',
      requestText: 'Total by region',
      datasetId: dataset,
      datasetName: 'Sales',
      plan,
      result,
      errorCode: null,
    });
    const prepared = await prepare(
      post('/api/generic-interpret', { question: 'Total by region', datasetId: dataset }),
    );
    expect(prepared.status).toBe(200);
    const proposal = await prepared.json();
    const response = await executeV2(
      post('/api/generic-executions/v2', {
        datasetId: dataset,
        approvalToken: proposal.approvalToken,
        approved: true,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workflowId: workflow, result });
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_commit_v2',
      expect.objectContaining({
        actor,
        expected_workspace: workspace,
        target_dataset: dataset,
        calculated_result: result,
        explicitly_approved: true,
      }),
    );
  });
  it('uses only same-dataset v2 history as follow-up context', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
    vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', 'true');
    const prior = {
      version: 2,
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    const v2Detail = {
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: workflow,
      status: 'succeeded',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      requestText: 'Count rows',
      datasetId: dataset,
      datasetName: 'Sales',
      plan: prior,
      errorCode: null,
      result: {
        version: 2,
        datasetId: dataset,
        sourceRows: 1,
        encoding: 'compact-v1',
        steps: [
          {
            id: 'rows',
            kind: 'aggregate',
            matchedRows: 1,
            truncated: false,
            diagnostics: {
              n: { consideredRows: 1, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
            },
            columns: [],
            metrics: ['n'],
            rows: [['1']],
          },
        ],
      },
    };
    vi.mocked(callRpc).mockResolvedValueOnce(null).mockResolvedValueOnce(v2Detail);
    const proposeGenericV2 = vi
      .fn()
      .mockResolvedValue({ status: 'ready', clarification: null, plan: prior });
    vi.mocked(configuredGenericProvider).mockReturnValue({ proposeGeneric, proposeGenericV2 });
    const response = await prepare(
      post('/api/generic-interpret', {
        question: 'Count again',
        datasetId: dataset,
        previousWorkflowId: workflow,
      }),
    );
    expect(response.status).toBe(200);
    expect(proposeGenericV2).toHaveBeenCalledWith(
      'Count again',
      expect.any(String),
      expect.any(Array),
      { question: 'Count rows', plan: prior },
    );
    expect(JSON.stringify(proposeGenericV2.mock.calls)).not.toContain('sourceRows');
  });
  it('keeps v2 execution disabled until explicitly enabled', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', '');
    const response = await executeV2(
      post('/api/generic-executions/v2', {
        datasetId: dataset,
        approvalToken: 'untrusted',
        approved: true,
      }),
    );
    expect(response.status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('keeps supported non-count questions on v1 even when v2 is enabled', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
    const response = await prepare(
      post('/api/generic-interpret', { question: 'Total by region', datasetId: dataset }),
    );
    const proposal = await response.json();
    expect(response.status).toBe(200);
    expect(proposal.planVersion).toBeUndefined();
    expect(proposal.actions).toEqual(actions);
    expect(
      (
        await execute(
          post('/api/generic-executions', {
            approvalToken: proposal.approvalToken,
            approved: true,
          }),
        )
      ).status,
    ).toBe(200);
    expect(rpc.mock.calls.filter(([name]) => name === 'wi_generic_run_v2')).toHaveLength(0);
  });
  it('signs and executes an exact row-count v2 plan against authorized metadata', async () => {
    vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
    proposeGeneric.mockResolvedValueOnce({
      status: 'ready',
      clarification: null,
      actions: [
        {
          operation: 'metric',
          metric: 'row_count',
          columnIndex: null,
          groupIndex: null,
          valueIndex: null,
        },
      ],
    });
    const plan = {
      version: 2,
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'count', op: 'count_rows', where: null }],
        },
      ],
    };
    const v2Detail = {
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: workflow,
      status: 'succeeded',
      createdAt: '2026-11-30',
      updatedAt: '2026-11-30',
      requestText: 'Count rows',
      datasetId: dataset,
      datasetName: 'Sales',
      plan,
      result: {
        version: 2,
        datasetId: dataset,
        sourceRows: 2,
        steps: [
          {
            id: 'rows',
            kind: 'aggregate',
            matchedRows: 2,
            truncated: false,
            diagnostics: {
              count: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
            },
            rows: [{ keys: [], values: { count: '2' }, reason: null }],
          },
        ],
      },
      errorCode: null,
    };
    rpc.mockImplementation((name: string) => ({
      abortSignal: async () =>
        name === 'wi_generic_profile'
          ? {
              data: {
                id: dataset,
                name: 'Sales',
                rowCount: 2,
                columns: [{ name: 'Sales', type: 'decimal' }],
              },
              error: null,
            }
          : { data: { workflowId: workflow, status: 'succeeded' }, error: null },
    }));
    vi.mocked(callRpc).mockResolvedValue(v2Detail);
    const planned = await prepare(
      post('/api/generic-interpret', { question: 'Count rows', datasetId: dataset }),
    );
    const proposal = await planned.json();
    expect(planned.status).toBe(200);
    expect(proposal.planVersion).toBe(2);
    const input = { datasetId: dataset, approvalToken: proposal.approvalToken, approved: true };
    expect((await executeV2(post('/api/generic-executions/v2', input))).status).toBe(200);
    expect((await executeV2(post('/api/generic-executions/v2', input))).status).toBe(200);
    const calls = rpc.mock.calls.filter(([name]) => name === 'wi_generic_run_v2');
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toMatchObject({
      actor,
      expected_workspace: workspace,
      target_dataset: dataset,
      plan,
    });
    expect(calls[0][1].key_hash).toBe(calls[1][1].key_hash);
    expect(
      (
        await executeV2(
          post('/api/generic-executions/v2', {
            ...input,
            workspaceId: other,
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await executeV2(
          post('/api/generic-executions/v2', {
            ...input,
            datasetId: other,
          }),
        )
      ).status,
    ).toBe(503);
    vi.mocked(actorContext).mockResolvedValueOnce(context({ actor: other }) as never);
    expect((await executeV2(post('/api/generic-executions/v2', input))).status).toBe(400);
    expect(rpc.mock.calls.filter(([name]) => name === 'wi_generic_run_v2')).toHaveLength(2);
  });
  it('uses the version-aware detail RPC for v2 history without changing v1 results', async () => {
    const plan = {
      version: 2,
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'count', op: 'count_rows', where: null }],
        },
      ],
    };
    const v2 = {
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: workflow,
      status: 'succeeded',
      createdAt: '2026-11-30',
      updatedAt: '2026-11-30',
      requestText: 'Count rows',
      datasetId: dataset,
      datasetName: 'Sales',
      plan,
      result: {
        version: 2,
        datasetId: dataset,
        sourceRows: 2,
        steps: [
          {
            id: 'rows',
            kind: 'aggregate',
            matchedRows: 2,
            truncated: false,
            diagnostics: {
              count: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
            },
            rows: [{ keys: [], values: { count: '2' }, reason: null }],
          },
        ],
      },
      errorCode: null,
    };
    vi.mocked(callRpc).mockImplementation(async (_context, name) =>
      name === 'wi_generic_workflow_detail_v2' ? v2 : { ...detail, plan, results: v2.result },
    );
    rpc.mockImplementation(() => ({
      abortSignal: async () => ({
        data: { id: dataset, rowCount: 2, columns: [{ name: 'Sales', type: 'decimal' }] },
        error: null,
      }),
    }));
    const response = await retrieve(
      new Request(`http://localhost:3000/api/generic-executions/${workflow}`),
      { params: Promise.resolve({ id: workflow }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      kind: 'generic_v2',
      result: v2.result,
      columnNames: ['Sales'],
    });
  });
  it('decodes stored compact v2 history before validating and returning it', async () => {
    const plan = {
      version: 2,
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'count', op: 'count_rows', where: null }],
        },
      ],
    };
    const diagnostics = {
      count: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
    };
    const stored = {
      version: 2,
      datasetId: dataset,
      sourceRows: 2,
      encoding: 'compact-v1',
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          columns: [],
          metrics: ['count'],
          rows: [['2']],
          matchedRows: 2,
          truncated: false,
          diagnostics,
        },
      ],
    };
    const v2 = {
      kind: 'generic_v2',
      planVersion: 2,
      workflowId: workflow,
      status: 'succeeded',
      createdAt: '2026-11-30',
      updatedAt: '2026-11-30',
      requestText: 'Count rows',
      datasetId: dataset,
      datasetName: 'Sales',
      plan,
      result: stored,
      errorCode: null,
    };
    vi.mocked(callRpc).mockImplementation(async (_context, name) =>
      name === 'wi_generic_workflow_detail_v2' ? v2 : { ...detail, plan, results: stored },
    );
    rpc.mockImplementation(() => ({
      abortSignal: async () => ({
        data: { id: dataset, rowCount: 2, columns: [{ name: 'Sales', type: 'decimal' }] },
        error: null,
      }),
    }));
    const response = await retrieve(
      new Request(`http://localhost:3000/api/generic-executions/${workflow}`),
      { params: Promise.resolve({ id: workflow }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result).toMatchObject({
      version: 2,
      datasetId: dataset,
      sourceRows: 2,
      steps: [{ id: 'rows', rows: [{ keys: [], values: { count: '2' }, reason: null }] }],
    });
    expect(body.result.encoding).toBeUndefined();
  });
  it('does not execute version 2 approvals through the legacy workflow route', async () => {
    const plan = {
      version: 2,
      steps: [
        {
          id: 'rows',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'count', op: 'count_rows', where: null }],
        },
      ],
    };
    const approvalToken = issueGenericApprovalV2(
      context(),
      dataset,
      'How many rows?',
      '2026-11-30',
      plan,
      [],
    );
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(400);
    expect(rpc.mock.calls.filter(([name]) => name === 'wi_generic_run')).toHaveLength(0);
  });
  it('prepares a multi-step plan using authorized metadata only without executing', async () => {
    const response = await prepare(
      post('/api/generic-interpret', { question: 'Total by region', datasetId: dataset }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ready', datasetId: dataset, actions });
    expect(proposeGeneric).toHaveBeenCalledWith('Total by region', expect.any(String), [
      { name: 'Region', type: 'text', index: 0 },
      { name: 'Sales', type: 'decimal', index: 1 },
    ]);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['wi_generic_profile']);
  });
  it('requires explicit approval and reuses the dataset-bound key on retry', async () => {
    const approvalToken = await token();
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: false }))).status,
    ).toBe(400);
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(200);
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(200);
    const calls = rpc.mock.calls.filter(([name]) => name === 'wi_generic_run');
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toMatchObject({
      actor,
      expected_workspace: workspace,
      target_dataset: dataset,
      actions,
    });
    expect(calls[0][1].key_hash).toBe(calls[1][1].key_hash);
  });
  it('rejects stolen and expired approvals before execution', async () => {
    vi.useFakeTimers();
    const approvalToken = await token();
    vi.mocked(actorContext).mockResolvedValueOnce(context({ actor: other }) as never);
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(400);
    vi.mocked(actorContext).mockResolvedValueOnce(context({ workspace: other }) as never);
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(400);
    vi.advanceTimersByTime(30 * 60_000);
    expect(
      (await execute(post('/api/generic-executions', { approvalToken, approved: true }))).status,
    ).toBe(400);
    expect(rpc.mock.calls.filter(([name]) => name === 'wi_generic_run')).toHaveLength(0);
  });
  it('rejects changed datasets, unsupported actions, forged identities and revoked permissions', async () => {
    expect(
      (await prepare(post('/api/generic-interpret', { question: 'Sales', datasetId: other })))
        .status,
    ).toBe(503);
    proposeGeneric.mockResolvedValueOnce({
      status: 'ready',
      clarification: null,
      actions: [
        { operation: 'sql', metric: null, columnIndex: null, groupIndex: null, valueIndex: null },
      ],
    });
    expect(
      (await prepare(post('/api/generic-interpret', { question: 'Sales', datasetId: dataset })))
        .status,
    ).toBe(502);
    expect(
      (
        await prepare(
          post('/api/generic-interpret', {
            question: 'Sales',
            datasetId: dataset,
            workspaceId: other,
          }),
        )
      ).status,
    ).toBe(400);
    vi.mocked(actorContext).mockResolvedValueOnce(
      context({ permissions: new Set(['orders.read']) }) as never,
    );
    expect(
      (await prepare(post('/api/generic-interpret', { question: 'Sales', datasetId: dataset })))
        .status,
    ).toBe(403);
    expect(
      (
        await prepare(
          post(
            '/api/generic-interpret',
            { question: 'Sales', datasetId: dataset },
            'https://evil.invalid',
          ),
        )
      ).status,
    ).toBe(403);
  });
  it('retrieves only authorized history and validates results against the plan', async () => {
    const request = new Request(`http://localhost:3000/api/generic-executions/${workflow}`);
    expect((await retrieve(request, { params: Promise.resolve({ id: workflow }) })).status).toBe(
      200,
    );
    vi.mocked(callRpc).mockResolvedValueOnce(null);
    expect((await retrieve(request, { params: Promise.resolve({ id: workflow }) })).status).toBe(
      404,
    );
    vi.mocked(callRpc).mockResolvedValueOnce({
      ...detail,
      results: [{ ...detail.results[0], columnIndex: 0 }],
    });
    expect(
      (await retrieve(request, { params: Promise.resolve({ id: workflow }) })).status,
    ).not.toBe(200);
  });
  it('uses only an authorized prior plan from the same dataset for follow-ups', async () => {
    const response = await prepare(
      post('/api/generic-interpret', {
        question: 'And by region?',
        datasetId: dataset,
        previousWorkflowId: workflow,
      }),
    );
    expect(response.status).toBe(200);
    expect(proposeGeneric).toHaveBeenCalledWith(
      'And by region?',
      expect.any(String),
      expect.any(Array),
      { question: detail.requestText, plan: { actions } },
    );
    vi.mocked(callRpc).mockResolvedValueOnce({ ...detail, datasetId: other });
    expect(
      (
        await prepare(
          post('/api/generic-interpret', {
            question: 'And by region?',
            datasetId: dataset,
            previousWorkflowId: workflow,
          }),
        )
      ).status,
    ).toBe(404);
  });
  it('reports a failed database execution without inventing results', async () => {
    const approvalToken = await token();
    rpc.mockImplementation((name: string) => ({
      abortSignal: async () =>
        name === 'wi_generic_run'
          ? { data: { workflowId: workflow, status: 'failed' }, error: null }
          : { data: null, error: null },
    }));
    vi.mocked(callRpc).mockResolvedValueOnce({
      ...detail,
      status: 'failed',
      results: null,
      errorCode: 'ANALYTICS_FAILED',
    });
    const response = await execute(
      post('/api/generic-executions', { approvalToken, approved: true }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'failed', results: null });
  });
});
