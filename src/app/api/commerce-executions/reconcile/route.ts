import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { actorContext, callRpc, hashKey, WorkflowError } from '@/lib/workflows/server';
import { boundedJson, failure } from '@/lib/workflows/http';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const { recoveryId } = z
      .strictObject({ recoveryId: z.uuid() })
      .parse(await boundedJson(request));
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const result = z
      .discriminatedUnion('status', [
        z.strictObject({ status: z.literal('unknown') }),
        z.strictObject({ status: z.enum(['succeeded', 'failed']), workflowId: z.uuid() }),
      ])
      .safeParse(
        await callRpc(context, 'wi_commerce_reconcile', {
          expected_workspace: context.workspace,
          key_hash: hashKey(`commerce:${recoveryId}`),
          correlation,
        }),
      );
    if (!result.success)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The outcome could not be checked.');
    return apiSuccess(result.data, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
