import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateGenericPlan } from '@/lib/analytics/generic-plan';
import { executeGenericPlan } from '@/lib/analytics/generic-executor';

vi.mock('server-only', () => ({}));
const actor = '20000000-0000-4000-8000-000000000001';
const datasetId = '20000000-0000-4000-8000-000000000002';
const correlation = '20000000-0000-4000-8000-000000000003';
const columns = [
  { name: 'Customer', type: 'text', missing: 0, uniqueValues: 4 },
  { name: 'Region', type: 'text', missing: 0, uniqueValues: 3 },
  {
    name: 'Sales',
    type: 'integer',
    missing: 0,
    count: 4,
    sum: '10000',
    average: '2500.0000000000000000',
    min: '1000',
    max: '4000',
  },
  {
    name: 'Quantity',
    type: 'integer',
    missing: 1,
    count: 3,
    sum: '12',
    average: '4',
    min: '2',
    max: '6',
  },
];
const profile = { id: datasetId, name: 'Synthetic', rowCount: 4, duplicateRows: 0, columns };
const groups = {
  datasetId,
  groupIndex: 1,
  valueIndex: 2,
  groupName: 'Region',
  valueName: 'Sales',
  excludedRows: 0,
  truncated: false,
  groups: [
    { value: 'West', total: '4000', count: 2 },
    { value: 'North', total: '4000', count: 1 },
    { value: 'East', total: '2000', count: 1 },
  ],
};
const rpc = vi.fn();
const context = {
  actor,
  workspace: 'server-workspace',
  role: 'analyst',
  permissions: new Set(['intent.execute.read', 'orders.read', 'customers.read']),
  service: { rpc },
  secret: 'synthetic',
} as never;
const action = (metric: string, columnIndex: number | null) => ({
  operation: 'metric',
  metric,
  columnIndex,
});
beforeEach(() => {
  vi.resetAllMocks();
  rpc.mockImplementation((name: string) => ({
    abortSignal: async () => ({
      data: name === 'wi_generic_profile' ? profile : groups,
      error: null,
    }),
  }));
});
describe('generic analyst validated primitives', () => {
  it('uses database results for exact totals, counts, averages and grouping', async () => {
    const plan = {
      actions: [
        action('sum', 2),
        action('average', 2),
        action('non_null_count', 3),
        { operation: 'group_sum', groupIndex: 1, valueIndex: 2 },
      ],
    };
    const result = await executeGenericPlan(context, datasetId, plan, correlation);
    expect(result.results).toMatchObject([
      { value: '10000', columnName: 'Sales', missing: 0 },
      { value: '2500.0000000000000000' },
      { value: 3, missing: 1 },
      {
        groups: [
          { value: 'West', total: '4000' },
          { value: 'North', total: '4000' },
          { value: 'East', total: '2000' },
        ],
      },
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledWith('wi_generic_profile', {
      actor,
      target_dataset: datasetId,
      correlation,
    });
    expect(rpc).toHaveBeenCalledWith('wi_generic_group_totals', {
      actor,
      target_dataset: datasetId,
      group_index: 1,
      value_index: 2,
      correlation,
    });
  });
  it('supports row counts and supported distinct counts without treating duplicates as missing', async () => {
    const result = await executeGenericPlan(
      context,
      datasetId,
      { actions: [action('row_count', null), action('distinct_count', 1)] },
      correlation,
    );
    expect(result.results).toMatchObject([{ value: 4 }, { value: 3 }]);
  });
  it.each([
    { actions: [action('sum', 1)] },
    { actions: [action('distinct_count', 2)] },
    { actions: [action('sum', 99)] },
    { actions: [action('row_count', 0)] },
    { actions: [{ operation: 'group_sum', groupIndex: 2, valueIndex: 1 }] },
    { actions: [action('sum', 2), action('sum', 2)] },
    { actions: [{ ...action('sum', 2), sql: 'select 1' }] },
    { actions: [{ operation: 'arbitrary_sql', sql: 'select 1' }] },
  ])('rejects invalid or unsupported plans', (plan) =>
    expect(() => validateGenericPlan(plan, columns)).toThrow(),
  );
  it('rejects a profile from another dataset and incorrect grouped responses', async () => {
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: { ...profile, id: actor }, error: null }),
    });
    await expect(
      executeGenericPlan(context, datasetId, { actions: [action('sum', 2)] }, correlation),
    ).rejects.toThrow('profile');
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: profile, error: null }) });
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: { ...groups, datasetId: actor }, error: null }),
    });
    await expect(
      executeGenericPlan(
        context,
        datasetId,
        { actions: [{ operation: 'group_sum', groupIndex: 1, valueIndex: 2 }] },
        correlation,
      ),
    ).rejects.toThrow('could not be verified');
  });
  it('rejects incomplete grouped results even when the RPC says they are not truncated', async () => {
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: profile, error: null }) });
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({
        data: { ...groups, groups: groups.groups.slice(0, 1) },
        error: null,
      }),
    });
    await expect(
      executeGenericPlan(
        context,
        datasetId,
        { actions: [{ operation: 'group_sum', groupIndex: 1, valueIndex: 2 }] },
        correlation,
      ),
    ).rejects.toThrow('could not be verified');
  });
  it('requires execution permission before touching the database', async () => {
    const viewer = { ...(context as object), role: 'viewer', permissions: new Set() } as never;
    await expect(
      executeGenericPlan(viewer, datasetId, { actions: [action('row_count', null)] }, correlation),
    ).rejects.toThrow('permission');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('fails safely on database errors rather than fabricating values', async () => {
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: { message: 'private detail' } }),
    });
    await expect(
      executeGenericPlan(context, datasetId, { actions: [action('sum', 2)] }, correlation),
    ).rejects.toThrow('unavailable');
  });
});
