import { apiSuccess } from '@/lib/api-response';
import { uuidSchema, verifyDetail } from '@/lib/workflows/contracts';
import { failure } from '@/lib/workflows/http';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const correlation = crypto.randomUUID();
  try {
    const id = uuidSchema.parse((await params).id);
    const search = new URL(request.url).searchParams;
    if ([...search.keys()].some((key) => key !== 'cursor' || search.getAll(key).length !== 1))
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Check the request and try again.');
    const cursor = search.get('cursor');
    if (cursor !== null) uuidSchema.parse(cursor);
    const context = await actorContext();
    const detail = verifyDetail(
      await callRpc(context, 'wi_detail', { workflow: id, correlation, cursor_token: cursor }),
    );
    if (detail.status !== 'succeeded')
      throw new WorkflowError(409, 'NOT_READY', 'Results are not available for this execution.');
    if (!detail.result)
      throw new WorkflowError(
        403,
        'FORBIDDEN',
        'You do not have permission to view these results.',
      );
    return apiSuccess({ workflowId: id, status: 'succeeded', ...detail.result }, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
