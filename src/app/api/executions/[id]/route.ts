import { apiSuccess } from '@/lib/api-response';
import { uuidSchema, verifyDetail } from '@/lib/workflows/contracts';
import { failure } from '@/lib/workflows/http';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const correlation = crypto.randomUUID();
  try {
    if (new URL(request.url).search)
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Check the request and try again.');
    const id = uuidSchema.parse((await params).id);
    const context = await actorContext();
    const detail = verifyDetail(
      await callRpc(context, 'wi_detail', { workflow: id, correlation, cursor_token: null }),
    );
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
