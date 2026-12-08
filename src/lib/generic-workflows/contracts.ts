import { z } from 'zod';
import { genericPlanSchema } from '@/lib/analytics/generic-plan';

const count = z.number().int().nonnegative().safe();
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const result = z.discriminatedUnion('operation', [
  z.object({
    operation: z.literal('metric'),
    metric: z.enum([
      'row_count',
      'non_null_count',
      'sum',
      'average',
      'min',
      'max',
      'distinct_count',
    ]),
    columnIndex: count.nullable(),
    columnName: z.string().nullable(),
    value: z.union([decimal, count]),
    missing: count,
  }),
  z.object({
    operation: z.literal('group_sum'),
    datasetId: z.uuid(),
    groupIndex: count,
    valueIndex: count,
    groupName: z.string(),
    valueName: z.string(),
    excludedRows: count,
    truncated: z.boolean(),
    groups: z.array(z.object({ value: z.string(), total: decimal, count })).max(100),
  }),
]);
export const genericDetailSchema = z
  .object({
    kind: z.literal('generic'),
    workflowId: z.uuid(),
    status: z.enum(['running', 'succeeded', 'failed']),
    createdAt: z.string(),
    updatedAt: z.string(),
    requestText: z.string().nullable(),
    datasetId: z.uuid().nullable(),
    datasetName: z.string().nullable(),
    plan: genericPlanSchema.shape.actions.nullable(),
    results: z.array(result).nullable(),
    errorCode: z.string().nullable(),
  })
  .superRefine((detail, ctx) => {
    if (!detail.datasetId) {
      if (
        detail.datasetName !== null ||
        detail.requestText !== null ||
        detail.plan !== null ||
        detail.results !== null
      )
        ctx.addIssue({ code: 'custom', message: 'Incomplete redaction' });
      return;
    }
    if (
      !detail.datasetName ||
      !detail.requestText ||
      !detail.plan ||
      (detail.status === 'succeeded' &&
        (!detail.results || detail.results.length !== detail.plan.length)) ||
      (detail.status !== 'succeeded' && detail.results !== null)
    ) {
      ctx.addIssue({ code: 'custom', message: 'Incomplete execution detail' });
      return;
    }
    detail.results?.forEach((entry, index) => {
      const action = detail.plan![index];
      if (
        entry.operation !== action.operation ||
        (entry.operation === 'metric' &&
          action.operation === 'metric' &&
          (entry.metric !== action.metric || entry.columnIndex !== action.columnIndex)) ||
        (entry.operation === 'group_sum' &&
          action.operation === 'group_sum' &&
          (entry.datasetId !== detail.datasetId ||
            entry.groupIndex !== action.groupIndex ||
            entry.valueIndex !== action.valueIndex))
      )
        ctx.addIssue({ code: 'custom', message: 'Result does not match approved plan' });
    });
  });
export type GenericDetail = z.infer<typeof genericDetailSchema>;
