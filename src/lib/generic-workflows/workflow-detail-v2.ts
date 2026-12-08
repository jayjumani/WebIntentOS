import { z } from 'zod';
import { genericPlanV2Schema } from '@/lib/analytics/generic-plan-v2';
import { genericResultV2Schema } from './contracts-v2';

export const genericWorkflowDetailV2Schema = z
  .strictObject({
    kind: z.literal('generic_v2'),
    planVersion: z.literal(2),
    workflowId: z.uuid(),
    status: z.enum(['running', 'succeeded', 'failed']),
    createdAt: z.string(),
    updatedAt: z.string(),
    requestText: z.string().nullable(),
    datasetId: z.uuid().nullable(),
    datasetName: z.string().nullable(),
    columnNames: z.array(z.string().min(1).max(200)).max(100).optional(),
    plan: genericPlanV2Schema.nullable(),
    result: genericResultV2Schema.nullable(),
    errorCode: z.string().nullable(),
  })
  .superRefine((detail, ctx) => {
    if (!detail.datasetId) {
      if (
        detail.requestText !== null ||
        detail.datasetName !== null ||
        detail.plan !== null ||
        detail.result !== null ||
        detail.columnNames !== undefined
      )
        ctx.addIssue({ code: 'custom', message: 'Incomplete redaction' });
    } else if (
      !detail.requestText ||
      !detail.datasetName ||
      !detail.plan ||
      (detail.status === 'succeeded' ? !detail.result : detail.result !== null) ||
      (detail.result && detail.result.datasetId !== detail.datasetId)
    )
      ctx.addIssue({ code: 'custom', message: 'Incomplete execution detail' });
  });
export type GenericWorkflowDetailV2 = z.infer<typeof genericWorkflowDetailV2Schema>;
