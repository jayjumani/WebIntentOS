import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { verifyApproval } from '@/lib/commerce-workflows/approval';
import { commerceDetailSchema } from '@/lib/commerce-workflows/contracts';
import { actorContext, callRpc, hashKey, WorkflowError } from '@/lib/workflows/server';
import { boundedJson, failure } from '@/lib/workflows/http';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = z
      .strictObject({ approvalToken: z.string().min(1).max(3500), approved: z.literal(true) })
      .parse(await boundedJson(request));
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const plan = verifyApproval(context, input.approvalToken);
    const { data, error } = await context.service
      .rpc('wi_commerce_run', {
        actor: context.actor,
        expected_workspace: context.workspace,
        key_hash: hashKey(`commerce:${plan.nonce}`),
        request_text: plan.question,
        business_date: plan.businessDate,
        clock_mode: plan.clockMode,
        actions: plan.actions,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(45000));
    if (error) {
      if (error.message === 'FORBIDDEN')
        throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission to run analytics.');
      if (error.message === 'IDEMPOTENCY_CONFLICT')
        throw new WorkflowError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This approval conflicts with an existing execution.',
        );
      throw new WorkflowError(
        503,
        'DEPENDENCY_ERROR',
        'The execution could not be confirmed. Check history before retrying.',
      );
    }
    const parsedResult = z
      .strictObject({ workflowId: z.uuid(), status: z.enum(['succeeded', 'failed']) })
      .safeParse(data);
    if (!parsedResult.success)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Check execution history before retrying.');
    const result = parsedResult.data;
    const parsedDetail = commerceDetailSchema.safeParse(
      await callRpc(context, 'wi_commerce_detail', { workflow: result.workflowId, correlation }),
    );
    if (!parsedDetail.success)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Check execution history before retrying.');
    const detail = parsedDetail.data;
    if (detail.workflowId !== result.workflowId || detail.status !== result.status)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Check execution history before retrying.');
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
