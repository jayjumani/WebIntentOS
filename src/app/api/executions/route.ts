import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { failure } from '@/lib/workflows/http';
import { decodeHistoryCursor, encodeHistoryCursor } from '@/lib/workflows/history-cursor';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

const itemSchema = z.object({
  workflowId: z.uuid(),
  status: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  requestText: z.string().nullable(),
  actionLabel: z.string().nullable(),
});

export async function GET(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const context = await actorContext();
    const search = new URL(request.url).searchParams;
    if (
      [...search.keys()].some(
        (key) => !['scope', 'limit', 'cursor'].includes(key) || search.getAll(key).length !== 1,
      )
    )
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Check the request and try again.');
    const scope = z
      .enum(['mine', 'shared', 'workspace'])
      .parse(search.get('scope') ?? (context.role === 'viewer' ? 'shared' : 'mine'));
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(search.get('limit') ?? '20');
    if (scope === 'shared' && !context.permissions.has('history.read.shared'))
      throw new WorkflowError(
        403,
        'FORBIDDEN',
        'You do not have permission to view shared history.',
      );
    if (
      scope === 'workspace' &&
      (context.role !== 'admin' || !context.permissions.has('history.read.workspace'))
    )
      throw new WorkflowError(
        403,
        'FORBIDDEN',
        'You do not have permission to view workspace history.',
      );
    const rawCursor = search.get('cursor');
    const cursor = rawCursor ? decodeHistoryCursor(context, scope, rawCursor) : null;
    const parsedResponse = z.object({ items: z.array(itemSchema).max(101) }).safeParse(
      await callRpc(context, 'wi_commerce_history', {
        scope,
        page_limit: limit + 1,
        before_time: cursor?.createdAt ?? null,
        before_id: cursor?.id ?? null,
        correlation,
      }),
    );
    if (!parsedResponse.success) throw new Error('Invalid history response');
    const response = parsedResponse.data;
    const items = response.items.slice(0, limit);
    const last = items.at(-1);
    const nextCursor =
      response.items.length > limit && last
        ? encodeHistoryCursor(context, scope, last.createdAt, last.workflowId)
        : null;
    return apiSuccess({ items, nextCursor }, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
