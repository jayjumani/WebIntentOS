import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as preview } from '@/app/api/generic-datasets/preview/route';
import { POST as confirm } from '@/app/api/generic-datasets/confirm/route';
import { GET as list } from '@/app/api/generic-datasets/route';
import { GET as profile } from '@/app/api/generic-datasets/profile/route';
import { GET as numericPoints } from '@/app/api/generic-datasets/numeric-points/route';
import { GET as groupTotals } from '@/app/api/generic-datasets/group-totals/route';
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
const actor = '50000000-0000-4000-8000-000000000001';
const importId = '50000000-0000-4000-8000-000000000002';
const dataset = '50000000-0000-4000-8000-000000000003';
const rpc = vi.fn();
function upload(body = 'Campaign,Visitors\n"East, A",12') {
  return new Request('https://site.invalid/api/generic-datasets/preview', {
    method: 'POST',
    headers: {
      origin: 'https://site.invalid',
      'content-type': 'text/csv',
      'x-file-name': 'test.csv',
      'x-dataset-name': 'Campaigns',
    },
    body,
  });
}
function confirmation(body: object) {
  return new Request('https://site.invalid/api/generic-datasets/confirm', {
    method: 'POST',
    headers: { origin: 'https://site.invalid', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({
    actor,
    workspace: 'server-only',
    role: 'admin',
    permissions: new Set(['workspace.manage']),
    service: { rpc },
    secret: 'synthetic',
  } as never);
  rpc.mockImplementation((name: string) => ({
    abortSignal: async () => ({
      data: name === 'wi_generic_preview' ? importId : name === 'wi_generic_confirm' ? dataset : [],
      error: null,
    }),
  }));
});
describe('generic dataset API', () => {
  it('previews arbitrary data and confirms only the session actor', async () => {
    const response = await preview(upload());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      importId,
      rowCount: 1,
      rows: [['East, A', '12']],
    });
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_preview',
      expect.objectContaining({ actor, item_rows: [['East, A', '12']] }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
    expect((await confirm(confirmation({ importId }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_confirm',
      expect.objectContaining({ actor, target_import: importId }),
    );
  });
  it('rejects forged actor or workspace IDs', async () => {
    expect((await confirm(confirmation({ importId, workspace: 'other' }))).status).toBe(400);
    expect((await confirm(confirmation({ importId, actor }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('rejects malformed and oversized files before calling the database', async () => {
    expect((await preview(upload('x\n"unterminated'))).status).toBe(400);
    expect((await preview(upload('x\n' + 'x'.repeat(1024 * 1024)))).status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('requires authentication and administrative permission to import', async () => {
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await preview(upload())).status).toBe(401);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'viewer',
      permissions: new Set(),
    } as never);
    expect((await confirm(confirmation({ importId }))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uses the authenticated actor for listing', async () => {
    expect((await list(new Request('https://site.invalid/api/generic-datasets'))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('wi_generic_datasets', { actor, target_dataset: null });
  });
  it('requests analytics only for the selected dataset and authenticated actor', async () => {
    expect(
      (
        await profile(
          new Request(`https://site.invalid/api/generic-datasets/profile?id=${dataset}`),
        )
      ).status,
    ).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_profile',
      expect.objectContaining({ actor, target_dataset: dataset }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
    expect(
      (await profile(new Request('https://site.invalid/api/generic-datasets/profile?id=invalid')))
        .status,
    ).toBe(400);
  });
  it('validates grouped total column indexes and uses the session actor', async () => {
    const url = `https://site.invalid/api/generic-datasets/group-totals?id=${dataset}&group=1&value=2`;
    expect((await groupTotals(new Request(url))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_group_totals',
      expect.objectContaining({ actor, target_dataset: dataset, group_index: 1, value_index: 2 }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
    expect(
      (
        await groupTotals(
          new Request(
            `https://site.invalid/api/generic-datasets/group-totals?id=${dataset}&group=-1&value=2`,
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await groupTotals(
          new Request(
            `https://site.invalid/api/generic-datasets/group-totals?id=${dataset}&value=2`,
          ),
        )
      ).status,
    ).toBe(400);
  });
  it('authorizes numeric relationship queries using the session actor', async () => {
    const url = `https://site.invalid/api/generic-datasets/numeric-points?id=${dataset}&x=2&y=3`;
    expect((await numericPoints(new Request(url))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'wi_generic_numeric_points',
      expect.objectContaining({ actor, target_dataset: dataset, x_index: 2, y_index: 3 }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
    expect(
      (
        await numericPoints(
          new Request(
            `https://site.invalid/api/generic-datasets/numeric-points?id=${dataset}&x=2&y=2`,
          ),
        )
      ).status,
    ).toBe(400);
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await numericPoints(new Request(url))).status).toBe(401);
  });
  it('reports an unavailable generic RPC without exposing server details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({
        data: null,
        error: {
          code: 'PGRST202',
          message: 'Could not find public.wi_generic_preview in the schema cache. private detail',
        },
      }),
    });
    const response = await preview(upload());
    expect(response.status).toBe(503);
    const result = await response.json();
    expect(result.error.code).toBe('GENERIC_IMPORT_RPC_UNAVAILABLE');
    expect(result.error.message).toContain('PGRST202');
    expect(result.error.message).not.toContain('private detail');
    expect(log).toHaveBeenCalledWith(
      'Generic dataset RPC failed',
      expect.objectContaining({ operation: 'preview', code: 'PGRST202' }),
    );
    log.mockRestore();
  });
});
