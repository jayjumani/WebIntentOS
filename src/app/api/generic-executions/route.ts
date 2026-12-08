import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { genericDetailSchema } from '@/lib/generic-workflows/contracts';
import { verifyGenericApproval } from '@/lib/intent-planning/generic-approval';
import { boundedJson, failure } from '@/lib/workflows/http';
import { actorContext, callRpc, hashKey, WorkflowError } from '@/lib/workflows/server';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = z
      .strictObject({ approvalToken: z.string().min(1).max(3500), approved: z.literal(true) })
      .parse(await boundedJson(request));
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const approval = verifyGenericApproval(context, input.approvalToken);
    const { data, error } = await context.service
      .rpc('wi_generic_run', {
        actor: context.actor,
        expected_workspace: context.workspace,
        target_dataset: approval.datasetId,
        key_hash: hashKey(`generic:${approval.nonce}`),
        request_text: approval.question,
        business_date: approval.businessDate,
        clock_mode: approval.clockMode,
        actions: approval.plan.actions,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(45000));
    if (error) {
      if (error.message === 'FORBIDDEN')
        throw new WorkflowError(
          403,
          'FORBIDDEN',
          'You do not have permission to run this analysis.',
        );
      if (error.message === 'NOT_FOUND')
        throw new WorkflowError(404, 'NOT_FOUND', 'Dataset not found.');
      if (error.message === 'IDEMPOTENCY_CONFLICT')
        throw new WorkflowError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This approval conflicts with an existing execution.',
        );
      throw new WorkflowError(
        503,
        'DEPENDENCY_ERROR',
        'The outcome is unconfirmed. Check history or retry the same approval.',
      );
    }
    const parsedResult = z
      .strictObject({ workflowId: z.uuid(), status: z.enum(['succeeded', 'failed']) })
      .safeParse(data);
    if (!parsedResult.success)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Check history before retrying.');
    const result = parsedResult.data;
    const parsedDetail = genericDetailSchema.safeParse(
      await callRpc(context, 'wi_generic_workflow_detail', {
        workflow: result.workflowId,
        correlation,
      }),
    );
    if (!parsedDetail.success)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Check history before retrying.');
    const detail = parsedDetail.data;
    if (
      detail.workflowId !== result.workflowId ||
      detail.datasetId !== approval.datasetId ||
      detail.status !== result.status ||
      JSON.stringify(detail.plan) !== JSON.stringify(approval.plan.actions)
    )
      throw new WorkflowError(
        503,
        'DEPENDENCY_ERROR',
        'The execution could not be verified. Check history before retrying.',
      );
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
