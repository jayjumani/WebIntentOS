import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { issueGenericApprovalV2 } from '@/lib/intent-planning/generic-approval-v2';
import { executeGenericV2 } from '@/lib/generic-workflows/execution-v2';
import { genericWorkflowDetailV2Schema } from '@/lib/generic-workflows/workflow-detail-v2';
import { callRpc } from '@/lib/workflows/server';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GenericV2Results } from '@/components/executions/generic-v2-results';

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
  callRpc: vi.fn(),
  hashKey: (value: string) => createHash('sha256').update(value).digest('hex'),
}));
const actor = '20000000-0000-4000-8000-000000000001';
const workspace = '20000000-0000-4000-8000-000000000002';
const datasetId = '20000000-0000-4000-8000-000000000003';
const workflowId = '20000000-0000-4000-8000-000000000004';
const correlation = '20000000-0000-4000-8000-000000000005';
const dataset = { id: datasetId, columns: [{ name: 'Sales', type: 'integer' }], rowCount: 2 };
const plan = {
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
const result = {
  version: 2,
  datasetId,
  sourceRows: 2,
  steps: [
    {
      id: 'rows',
      kind: 'aggregate',
      matchedRows: 2,
      truncated: false,
      diagnostics: {
        n: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
      },
      rows: [{ keys: [], values: { n: '2' }, reason: null }],
    },
  ],
};
const detail = {
  kind: 'generic_v2',
  planVersion: 2,
  workflowId,
  status: 'succeeded',
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
  requestText: 'Count rows',
  datasetId,
  datasetName: 'Synthetic',
  plan,
  result,
  errorCode: null,
};
const rpc = vi.fn();
function context() {
  return {
    actor,
    workspace,
    role: 'analyst' as const,
    secret: 'synthetic-signing-secret',
    permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
    service: { rpc },
  };
}
function approval() {
  return issueGenericApprovalV2(
    context() as never,
    datasetId,
    'Count rows',
    '2026-11-30',
    plan,
    dataset.columns,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('WEBINTENTOS_GENERIC_V2_ENABLED', 'true');
  vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', 'true');
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { workflowId, status: 'succeeded' }, error: null }),
  });
  vi.mocked(callRpc).mockResolvedValue(detail);
});
afterEach(() => vi.unstubAllEnvs());

describe('internal version 2 execution foundation', () => {
  it('revalidates explicit approval and binds RPC arguments to server context and signed plan', async () => {
    const token = approval();
    expect(
      await executeGenericV2(
        context() as never,
        { approvalToken: token, approved: true },
        dataset,
        correlation,
      ),
    ).toEqual({ ...detail, columnNames: dataset.columns.map((column) => column.name) });
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_run_v2',
      expect.objectContaining({
        actor,
        expected_workspace: workspace,
        target_dataset: datasetId,
        explicitly_approved: true,
        plan,
      }),
    );
    const first = rpc.mock.calls[0][1].key_hash;
    await executeGenericV2(
      context() as never,
      { approvalToken: token, approved: true },
      dataset,
      correlation,
    );
    expect(rpc.mock.calls[1][1].key_hash).toBe(first);
  });
  it('rejects unapproved, tampered, wrong actor, dataset and permission requests before the RPC', async () => {
    const token = approval();
    for (const [ctx, input, selected] of [
      [context(), { approvalToken: token, approved: false }, dataset],
      [context(), { approvalToken: token + 'x', approved: true }, dataset],
      [{ ...context(), actor: datasetId }, { approvalToken: token, approved: true }, dataset],
      [context(), { approvalToken: token, approved: true }, { ...dataset, id: workflowId }],
      [{ ...context(), permissions: new Set() }, { approvalToken: token, approved: true }, dataset],
    ] as const)
      await expect(executeGenericV2(ctx as never, input, selected, correlation)).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('fails closed when an advanced snapshot cannot be verified', async () => {
    const unsupported = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'n', op: 'sum', expression: { kind: 'column', column: 0 }, where: null }],
        },
      ],
    };
    const token = issueGenericApprovalV2(
      context() as never,
      datasetId,
      'Sum',
      '2026-11-30',
      unsupported,
      dataset.columns,
    );
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: token, approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow('snapshot could not be verified');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe('wi_generic_snapshot_v2');
    rpc.mockClear();
    vi.stubEnv('WEBINTENTOS_GENERIC_ADVANCED_ENABLED', '');
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: token, approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow('Advanced analysis is not enabled.');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('calculates only from an authorized snapshot and binds the commit to it', async () => {
    const advanced = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'n', op: 'sum', expression: { kind: 'column', column: 0 }, where: null }],
        },
      ],
    };
    const token = issueGenericApprovalV2(
      context() as never,
      datasetId,
      'Sum',
      '2026-11-30',
      advanced,
      dataset.columns,
    );
    const snapshot = {
      datasetId,
      columns: dataset.columns,
      rowCount: 2,
      duplicateRows: 0,
      rows: [['10'], ['20']],
      snapshotHash: 'a'.repeat(64),
    };
    const calculated = {
      version: 2,
      datasetId,
      sourceRows: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          matchedRows: 2,
          truncated: false,
          diagnostics: {
            n: { consideredRows: 2, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
          },
          rows: [{ keys: [], values: { n: '30' }, reason: null }],
        },
      ],
    };
    rpc.mockImplementation((name: string) => ({
      abortSignal: async () =>
        name === 'wi_generic_snapshot_v2'
          ? { data: snapshot, error: null }
          : { data: { workflowId, status: 'succeeded' }, error: null },
    }));
    vi.mocked(callRpc).mockResolvedValue({
      ...detail,
      requestText: 'Sum',
      plan: advanced,
      result: calculated,
    });
    await executeGenericV2(
      context() as never,
      { approvalToken: token, approved: true },
      dataset,
      correlation,
    );
    expect(rpc).toHaveBeenNthCalledWith(1, 'wi_generic_snapshot_v2', {
      actor,
      expected_workspace: workspace,
      target_dataset: datasetId,
      correlation,
    });
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'wi_generic_commit_v2',
      expect.objectContaining({
        actor,
        expected_workspace: workspace,
        target_dataset: datasetId,
        snapshot_hash: 'a'.repeat(64),
        calculated_result: calculated,
        plan: advanced,
      }),
    );
  });
  it('commits and restores a complete large result deterministically on retry', async () => {
    const large = {
      id: datasetId,
      columns: [
        { name: 'Order', type: 'text' },
        { name: 'Sales', type: 'decimal' },
      ],
      rowCount: 5000,
    };
    const advanced = {
      version: 2,
      steps: [
        {
          id: 'grouped',
          kind: 'aggregate',
          where: null,
          groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
          metrics: [
            { id: 'sum', op: 'sum', expression: { kind: 'column', column: 1 }, where: null },
          ],
        },
        {
          id: 'top',
          kind: 'rank',
          source: 'grouped',
          sortBy: { kind: 'metric', metric: 'sum' },
          direction: 'desc',
          limit: 5,
          tieBreak: 'group_keys_ascending_nulls_last',
        },
      ],
    };
    const token = issueGenericApprovalV2(
      context() as never,
      datasetId,
      'Top orders',
      '2026-11-30',
      advanced,
      large.columns,
    );
    let persisted: unknown;
    const commits: unknown[] = [];
    rpc.mockImplementation((name: string, params: { calculated_result?: unknown }) => ({
      abortSignal: async () => {
        if (name === 'wi_generic_snapshot_v2')
          return {
            data: {
              datasetId,
              columns: large.columns,
              rowCount: 5000,
              duplicateRows: 0,
              rows: Array.from({ length: 5000 }, (_, n) => [String(n).padStart(4, '0'), String(n)]),
              snapshotHash: 'a'.repeat(64),
            },
            error: null,
          };
        persisted = params.calculated_result;
        commits.push(persisted);
        return { data: { workflowId, status: 'succeeded' }, error: null };
      },
    }));
    vi.mocked(callRpc).mockImplementation(async () => ({
      ...detail,
      requestText: 'Top orders',
      plan: advanced,
      result: persisted,
    }));
    const first = await executeGenericV2(
      context() as never,
      { approvalToken: token, approved: true },
      large,
      correlation,
    );
    const second = await executeGenericV2(
      context() as never,
      { approvalToken: token, approved: true },
      large,
      correlation,
    );
    expect(commits[0]).toMatchObject({ encoding: 'compact-v1' });
    expect(commits[1]).toEqual(commits[0]);
    expect(first).toEqual(second);
    expect(first.result?.steps[0].rows).toHaveLength(5000);
    expect(first.result?.steps[1].rows[0]).toMatchObject({
      keys: [{ column: 0, value: '4999' }],
      values: { sum: '4999' },
    });
  });
  it('does not commit a snapshot belonging to another dataset', async () => {
    const advanced = {
      version: 2,
      steps: [
        {
          id: 's',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'n', op: 'sum', expression: { kind: 'column', column: 0 }, where: null }],
        },
      ],
    };
    const token = issueGenericApprovalV2(
      context() as never,
      datasetId,
      'Sum',
      '2026-11-30',
      advanced,
      dataset.columns,
    );
    rpc.mockReturnValue({
      abortSignal: async () => ({
        data: {
          datasetId: workflowId,
          columns: dataset.columns,
          rowCount: 2,
          duplicateRows: 0,
          rows: [['10'], ['20']],
          snapshotHash: 'a'.repeat(64),
        },
        error: null,
      }),
    });
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: token, approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow('snapshot could not be verified');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('wi_generic_snapshot_v2', expect.any(Object));
  });
  it('fails closed if the database timeout is not configured', async () => {
    rpc.mockReturnValue({
      abortSignal: async () => ({ data: null, error: { message: 'STATEMENT_TIMEOUT_REQUIRED' } }),
    });
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: approval(), approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow('not configured safely');
    expect(callRpc).not.toHaveBeenCalled();
  });
  it('maps a database cancellation safely and preserves the idempotency key for retry', async () => {
    const token = approval();
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({
        data: null,
        error: { code: '57014', message: 'sensitive database detail' },
      }),
    });
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: token, approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toMatchObject({
      code: 'EXECUTION_CANCELLED',
      status: 503,
      message: 'The analysis was cancelled. Check history or retry the same approval.',
    });
    expect(callRpc).not.toHaveBeenCalled();
    const first = rpc.mock.calls[0][1].key_hash;
    await executeGenericV2(
      context() as never,
      { approvalToken: token, approved: true },
      dataset,
      correlation,
    );
    expect(rpc.mock.calls[1][1].key_hash).toBe(first);
  });
  it('rejects persisted results that do not match the approved dataset or plan', async () => {
    vi.mocked(callRpc).mockResolvedValueOnce({
      ...detail,
      result: { ...result, datasetId: actor },
    });
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: approval(), approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow();
    vi.mocked(callRpc).mockResolvedValueOnce({
      ...detail,
      plan: { version: 2, steps: [{ ...plan.steps[0], id: 'changed' }] },
    });
    await expect(
      executeGenericV2(
        context() as never,
        { approvalToken: approval(), approved: true },
        dataset,
        correlation,
      ),
    ).rejects.toThrow('could not be verified');
  });
  it('accepts redacted non-owner history without leaking a plan, dataset, question or result', () => {
    const redacted = {
      ...detail,
      requestText: null,
      datasetId: null,
      datasetName: null,
      plan: null,
      result: null,
    };
    expect(genericWorkflowDetailV2Schema.safeParse(redacted).success).toBe(true);
    expect(
      genericWorkflowDetailV2Schema.safeParse({ ...redacted, requestText: 'private' }).success,
    ).toBe(false);
    expect(genericWorkflowDetailV2Schema.safeParse({ ...redacted, result }).success).toBe(false);
    expect(
      genericWorkflowDetailV2Schema.safeParse({ ...redacted, columnNames: ['Private'] }).success,
    ).toBe(false);
  });
  it('renders persisted version 2 values and the approved operation in history', () => {
    const checked = genericWorkflowDetailV2Schema.parse(detail);
    const html = renderToStaticMarkup(createElement(GenericV2Results, { detail: checked }));
    expect(html).toContain('count rows');
    expect(html).toContain('>2<');
    expect(html).toContain('Synthetic');
  });
});
