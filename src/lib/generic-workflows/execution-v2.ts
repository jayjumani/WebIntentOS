import 'server-only';
import { z } from 'zod';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { genericPlansV2Equal } from '@/lib/analytics/generic-plan-v2';
import { calculateGenericV2 } from '@/lib/analytics/generic-engine-v2';
import type { GenericColumn } from '@/lib/analytics/generic-plan';
import { verifyGenericApprovalV2 } from '@/lib/intent-planning/generic-approval-v2';
import { validateGenericResultV2 } from '@/lib/generic-workflows/contracts-v2';
import { callRpc, hashKey, WorkflowError, type Context } from '@/lib/workflows/server';
import { genericWorkflowDetailV2Schema } from './workflow-detail-v2';
import { genericAdvancedEnabled } from './feature-v2';
import { decodeGenericV2Detail, encodeGenericResultV2 } from './result-storage-v2';

// Internal only. The caller must load this metadata for the authorized dataset on the server.
type AuthorizedDataset = { id: string; columns: GenericColumn[]; rowCount: number };
const snapshotSchema = z.strictObject({
  datasetId: z.uuid(),
  columns: z.array(z.object({ name: z.string(), type: z.string() })).max(100),
  rowCount: z.number().int().min(1).max(10000),
  duplicateRows: z.number().int().nonnegative().max(10000),
  rows: z.array(z.array(z.string().nullable()).max(100)).max(10000),
  snapshotHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function executeGenericV2(
  context: Context,
  input: { approvalToken: string; approved: boolean },
  dataset: AuthorizedDataset,
  correlation: string,
) {
  requireAnalyticsAccess(context);
  if (input.approved !== true)
    throw new WorkflowError(400, 'INVALID_APPROVAL', 'Explicit approval is required.');
  z.uuid().parse(correlation);
  z.uuid().parse(dataset.id);
  z.number().int().min(1).max(10000).parse(dataset.rowCount);
  const approval = verifyGenericApprovalV2(
    context,
    input.approvalToken,
    dataset.id,
    dataset.columns,
  );
  const [step] = approval.plan.steps;
  const simpleRowCount = !(
    approval.plan.steps.length !== 1 ||
    step.kind !== 'aggregate' ||
    step.where !== null ||
    step.groupBy.length !== 0 ||
    step.metrics.some((metric) => metric.op !== 'count_rows' || metric.where !== null)
  );
  if (!simpleRowCount && !genericAdvancedEnabled())
    throw new WorkflowError(503, 'UNAVAILABLE', 'Advanced analysis is not enabled.');
  let rpcName = 'wi_generic_run_v2';
  let rpcParams: Record<string, unknown> = {
    actor: context.actor,
    expected_workspace: context.workspace,
    target_dataset: dataset.id,
    key_hash: hashKey(`generic-v2:${approval.nonce}`),
    request_text: approval.question,
    business_date: approval.businessDate,
    clock_mode: approval.clockMode,
    plan: approval.plan,
    explicitly_approved: true,
    correlation,
  };
  if (!simpleRowCount) {
    const response = await context.service
      .rpc('wi_generic_snapshot_v2', {
        actor: context.actor,
        expected_workspace: context.workspace,
        target_dataset: dataset.id,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (response.error) {
      if (response.error.message === 'FORBIDDEN')
        throw new WorkflowError(403, 'FORBIDDEN', 'Dataset access denied.');
      if (response.error.message === 'NOT_FOUND')
        throw new WorkflowError(404, 'NOT_FOUND', 'Dataset not found.');
      if (response.error.message === 'STATEMENT_TIMEOUT_REQUIRED')
        throw new WorkflowError(
          503,
          'TIMEOUT_NOT_CONFIGURED',
          'Database execution is not configured safely.',
        );
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The dataset snapshot is unavailable.');
    }
    const parsed = snapshotSchema.safeParse(response.data);
    if (
      !parsed.success ||
      parsed.data.datasetId !== dataset.id ||
      parsed.data.rowCount !== dataset.rowCount ||
      parsed.data.rows.length !== dataset.rowCount ||
      parsed.data.columns.length !== dataset.columns.length ||
      parsed.data.duplicateRows > dataset.rowCount ||
      parsed.data.columns.some(
        (column, i) =>
          column.name !== dataset.columns[i].name || column.type !== dataset.columns[i].type,
      )
    )
      throw new WorkflowError(
        503,
        'DEPENDENCY_ERROR',
        'The dataset snapshot could not be verified.',
      );
    let calculated;
    try {
      calculated = encodeGenericResultV2(
        calculateGenericV2(dataset.id, dataset.columns, parsed.data.rows, approval.plan),
      );
    } catch (error) {
      if (error instanceof Error && error.message === 'Result exceeds the byte limit')
        throw new WorkflowError(
          422,
          'RESULT_TOO_LARGE',
          'The complete result is too large to save. Narrow the filters or grouping and try again.',
        );
      throw new WorkflowError(
        422,
        'ANALYSIS_FAILED',
        'The approved analysis could not be calculated for this dataset.',
      );
    }
    rpcName = 'wi_generic_commit_v2';
    verifyGenericApprovalV2(context, input.approvalToken, dataset.id, dataset.columns);
    rpcParams = {
      ...rpcParams,
      snapshot_hash: parsed.data.snapshotHash,
      calculated_result: calculated,
      approval_expires: approval.expires,
    };
  }
  const { data, error } = await context.service
    .rpc(rpcName, rpcParams)
    .abortSignal(AbortSignal.timeout(45000));
  if (error) {
    if (error.code === '57014')
      throw new WorkflowError(
        503,
        'EXECUTION_CANCELLED',
        'The analysis was cancelled. Check history or retry the same approval.',
      );
    if (error.message === 'STATEMENT_TIMEOUT_REQUIRED')
      throw new WorkflowError(
        503,
        'TIMEOUT_NOT_CONFIGURED',
        'Database execution is not configured safely.',
      );
    if (error.message === 'FORBIDDEN')
      throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission to run this analysis.');
    if (error.message === 'NOT_FOUND')
      throw new WorkflowError(404, 'NOT_FOUND', 'Dataset not found.');
    if (error.message === 'IDEMPOTENCY_CONFLICT')
      throw new WorkflowError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'This approval conflicts with an existing execution.',
      );
    if (error.message === 'DATASET_CHANGED')
      throw new WorkflowError(
        409,
        'DATASET_CHANGED',
        'The dataset changed during analysis. Prepare a new plan.',
      );
    if (error.message === 'INVALID_APPROVAL')
      throw new WorkflowError(
        400,
        'INVALID_APPROVAL',
        'This plan is invalid or expired. Prepare it again.',
      );
    throw new WorkflowError(
      503,
      'DEPENDENCY_ERROR',
      'The outcome is unconfirmed. Check history or retry the same approval.',
    );
  }
  const outcome = z
    .strictObject({ workflowId: z.uuid(), status: z.enum(['succeeded', 'failed']) })
    .parse(data);
  const detail = genericWorkflowDetailV2Schema.parse(
    decodeGenericV2Detail(
      await callRpc(context, 'wi_generic_workflow_detail_v2', {
        workflow: outcome.workflowId,
        correlation,
      }),
    ),
  );
  if (
    detail.workflowId !== outcome.workflowId ||
    detail.datasetId !== dataset.id ||
    detail.requestText !== approval.question ||
    detail.status !== outcome.status ||
    !detail.plan ||
    !genericPlansV2Equal(detail.plan, approval.plan, dataset.columns)
  )
    throw new WorkflowError(
      503,
      'DEPENDENCY_ERROR',
      'The execution could not be verified. Check history before retrying.',
    );
  if (detail.status === 'succeeded')
    validateGenericResultV2(
      detail.result,
      approval.plan,
      dataset.columns,
      dataset.id,
      dataset.rowCount,
    );
  return { ...detail, columnNames: dataset.columns.map((column) => column.name) };
}
