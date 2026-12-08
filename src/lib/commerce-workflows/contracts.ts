import { z } from 'zod';
import { analyticsRequest, analyticsResponse } from '@/lib/analytics/contracts';

export const commerceDetailSchema = z
  .strictObject({
    kind: z.literal('commerce'),
    workflowId: z.uuid(),
    status: z.enum(['running', 'succeeded', 'failed']),
    createdAt: z.string(),
    updatedAt: z.string(),
    requestText: z.string().nullable(),
    businessDate: z.iso.date(),
    clockMode: z.enum(['demo', 'real']),
    plan: z.array(analyticsRequest).min(1).max(4).nullable(),
    results: z.array(analyticsResponse).max(4).nullable(),
    errorCode: z.string().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.plan && value.status === 'succeeded') {
      if (!value.results || value.results.length !== value.plan.length) {
        ctx.addIssue({ code: 'custom', message: 'Incomplete results' });
        return;
      }
      value.plan.forEach((action, i) => {
        const result = value.results![i];
        if (
          action.operation !== result.operation ||
          (action.startDate ?? null) !== result.startDate ||
          (action.endDate ?? null) !== result.endDate ||
          ('grouping' in action ? action.grouping : null) !== result.grouping
        )
          ctx.addIssue({ code: 'custom', message: 'Result does not match plan' });
      });
    }
    if (value.status !== 'succeeded' && value.results !== null)
      ctx.addIssue({ code: 'custom', message: 'Unexpected results' });
  });
export type CommerceDetail = z.infer<typeof commerceDetailSchema>;
