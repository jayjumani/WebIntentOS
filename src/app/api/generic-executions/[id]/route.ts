import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { genericDetailSchema } from '@/lib/generic-workflows/contracts';
import { genericWorkflowDetailV2Schema } from '@/lib/generic-workflows/workflow-detail-v2';
import { loadGenericV2Dataset } from '@/lib/generic-workflows/dataset-v2';
import { validateGenericResultV2 } from '@/lib/generic-workflows/contracts-v2';
import { decodeGenericV2Detail } from '@/lib/generic-workflows/result-storage-v2';
import { failure } from '@/lib/workflows/http';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const correlation = crypto.randomUUID();
  try {
    if (new URL(request.url).search)
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Check the request.');
    const id = z.uuid().parse((await params).id);
    const context = await actorContext();
    const value = await callRpc(context, 'wi_generic_workflow_detail', {
      workflow: id,
      correlation,
    });
    if (value === null) throw new WorkflowError(404, 'NOT_FOUND', 'Execution not found.');
    const parsed = genericDetailSchema.safeParse(value);
    if (!parsed.success) {
      const v2 = genericWorkflowDetailV2Schema.safeParse(
        decodeGenericV2Detail(
          await callRpc(context, 'wi_generic_workflow_detail_v2', { workflow: id, correlation }),
        ),
      );
      if (!v2.success || v2.data.workflowId !== id)
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The execution could not be verified.');
      const detail = v2.data;
      if (detail.datasetId && detail.plan && detail.result) {
        const dataset = await loadGenericV2Dataset(context, detail.datasetId, correlation);
        validateGenericResultV2(
          detail.result,
          detail.plan,
          dataset.columns,
          dataset.id,
          dataset.rowCount,
        );
        return apiSuccess(
          { ...detail, columnNames: dataset.columns.map((column) => column.name) },
          200,
          correlation,
        );
      }
      return apiSuccess(detail, 200, correlation);
    }
    const detail = parsed.data;
    if (detail.workflowId !== id)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The execution could not be verified.');
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
