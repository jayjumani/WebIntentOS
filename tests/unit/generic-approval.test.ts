import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  issueGenericApproval,
  verifyGenericApproval,
} from '@/lib/intent-planning/generic-approval';
vi.mock('server-only', () => ({}));
const context = {
  actor: '20000000-0000-4000-8000-000000000001',
  workspace: '20000000-0000-4000-8000-000000000002',
  secret: 'synthetic-test-secret',
};
const datasetId = '20000000-0000-4000-8000-000000000003';
const plan = {
  actions: [{ operation: 'metric' as const, metric: 'sum' as const, columnIndex: 2 }],
};
afterEach(() => vi.useRealTimers());
describe('dataset-bound generic approval', () => {
  it('binds the dataset and validated plan to the actor and workspace', () => {
    const token = issueGenericApproval(context, datasetId, 'Total sales', '2026-11-30', plan);
    expect(verifyGenericApproval(context, token)).toMatchObject({
      datasetId,
      question: 'Total sales',
      plan,
    });
    expect(() => verifyGenericApproval({ ...context, actor: datasetId }, token)).toThrow(
      'invalid or expired',
    );
    expect(() => verifyGenericApproval({ ...context, workspace: datasetId }, token)).toThrow(
      'invalid or expired',
    );
  });
  it('rejects altered and expired approvals', () => {
    vi.useFakeTimers();
    const token = issueGenericApproval(context, datasetId, 'Total sales', '2026-11-30', plan);
    const [payload, signature] = token.split('.');
    const altered = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
        datasetId: context.actor,
      }),
    ).toString('base64url');
    expect(() => verifyGenericApproval(context, `${altered}.${signature}`)).toThrow(
      'invalid or expired',
    );
    vi.advanceTimersByTime(30 * 60_000);
    expect(() => verifyGenericApproval(context, token)).toThrow('invalid or expired');
  });
});
