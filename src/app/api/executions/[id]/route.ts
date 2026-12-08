import { apiSuccess } from '@/lib/api-response';
import { commerceDetailSchema } from '@/lib/commerce-workflows/contracts';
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
    const commerce = await callRpc(context, 'wi_commerce_detail', { workflow: id, correlation });
    if (commerce !== null) {
      const parsed = commerceDetailSchema.safeParse(commerce);
      if (!parsed.success)
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The execution could not be verified.');
      return apiSuccess(parsed.data, 200, correlation);
    }
    const detail = verifyDetail(
      await callRpc(context, 'wi_detail', { workflow: id, correlation, cursor_token: null }),
    );
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
