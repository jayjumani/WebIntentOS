import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as preview } from '@/app/api/imports/preview/route';
import { POST as confirm } from '@/app/api/imports/confirm/route';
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
const csv =
  'order_id,order_date,customer_name,product_name,region,quantity,unit_price\nA,2026-11-30,Ava,Widget,West,2,12.25';
function upload(body = csv) {
  return new Request('https://site.invalid/api/imports/preview', {
    method: 'POST',
    headers: {
      origin: 'https://site.invalid',
      'content-type': 'text/csv',
      'x-file-name': 'test.csv',
      'x-dataset-name': 'Data',
      'x-dataset-currency': 'USD',
    },
    body,
  });
}
function confirmation(body: object) {
  return new Request('https://site.invalid/api/imports/confirm', {
    method: 'POST',
    headers: {
      origin: 'https://site.invalid',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(actorContext).mockResolvedValue({
    actor,
    workspace: 'server-workspace',
    role: 'admin',
    permissions: new Set(['workspace.manage', 'orders.read', 'customers.read']),
    service: { rpc },
    secret: 'synthetic',
  } as never);
  rpc.mockImplementation((name: string) => ({
    abortSignal: async () => ({
      data: name === 'wi_commerce_preview' ? importId : dataset,
      error: null,
    }),
  }));
});

describe('commerce HTTP authorization and validation', () => {
  it('previews valid rows using the session actor and no browser workspace', async () => {
    const response = await preview(upload());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ importId, rowCount: 1 });
    expect(rpc).toHaveBeenCalledWith(
      'wi_commerce_preview',
      expect.objectContaining({
        actor,
        item_rows: [expect.objectContaining({ unit_price: '12.25' })],
      }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('workspace');
  });
  it('rejects malformed data without calling the database', async () => {
    const response = await preview(upload(csv.replace('12.25', '-1')));
    expect(response.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('denies unauthenticated and non-admin uploads', async () => {
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await preview(upload())).status).toBe(401);
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'viewer',
      permissions: new Set(),
    } as never);
    expect((await preview(upload())).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('confirms using only the session actor and rejects forged workspace IDs', async () => {
    expect((await confirm(confirmation({ importId, workspaceId: 'other-workspace' }))).status).toBe(
      400,
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(
      (await confirm(confirmation({ importId, actor: '50000000-0000-4000-8000-000000000099' })))
        .status,
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    const response = await confirm(confirmation({ importId }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ datasetId: dataset });
    expect(rpc).toHaveBeenCalledWith(
      'wi_commerce_confirm',
      expect.objectContaining({ actor, target_import: importId }),
    );
  });
  it('rejects confirmation if a required permission was revoked after preview', async () => {
    vi.mocked(actorContext).mockResolvedValueOnce({
      role: 'admin',
      permissions: new Set(['workspace.manage', 'orders.read']),
    } as never);
    expect((await confirm(confirmation({ importId }))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('denies confirmation without a session and rejects foreign origins', async () => {
    vi.mocked(actorContext).mockRejectedValueOnce(
      new WorkflowError(401, 'UNAUTHENTICATED', 'Sign in.'),
    );
    expect((await confirm(confirmation({ importId }))).status).toBe(401);
    const request = new Request('https://site.invalid/api/imports/preview', {
      method: 'POST',
      headers: { origin: 'https://evil.invalid', 'content-type': 'text/csv' },
      body: csv,
    });
    expect((await preview(request)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
