import { z } from 'zod';
import { genericPlanSchema } from '@/lib/analytics/generic-plan';
import { genericPlanV2Schema } from '@/lib/analytics/generic-plan-v2';

const proposalSchema = z
  .object({
    status: z.enum(['ready', 'clarification']),
    datasetId: z.uuid(),
    datasetName: z.string().min(1),
    question: z.string().trim().min(1).max(500),
    clarification: z.string().nullable().optional(),
    actions: z.array(genericPlanSchema.shape.actions.element).max(4),
    approvalToken: z.string().nullable(),
    planVersion: z.literal(2).optional(),
    plan: genericPlanV2Schema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.status === 'ready' &&
      ((!value.actions.length && !(value.planVersion === 2 && value.plan)) ||
        !value.approvalToken ||
        value.clarification)
    )
      ctx.addIssue({ code: 'custom', message: 'Incomplete plan' });
    if (
      value.status === 'clarification' &&
      (!value.clarification || value.actions.length || value.approvalToken || value.plan)
    )
      ctx.addIssue({ code: 'custom', message: 'Invalid clarification' });
    if (value.plan && (value.planVersion !== 2 || value.actions.length))
      ctx.addIssue({ code: 'custom', message: 'Invalid version 2 plan' });
  });

export type GenericProposal = z.infer<typeof proposalSchema>;
export function checkGenericProposal(
  input: unknown,
  datasetId: string,
  question: string,
): GenericProposal {
  const parsed = proposalSchema.safeParse(input);
  if (!parsed.success) throw new Error('The proposed plan could not be verified.');
  if (parsed.data.datasetId !== datasetId || parsed.data.question !== question.trim())
    throw new Error('The plan does not match the current question and dataset.');
  return parsed.data;
}

export function genericQuestionRequest(
  question: string,
  datasetId: string,
  usePrevious: boolean,
  previousWorkflowId?: string,
) {
  if (usePrevious && !z.uuid().safeParse(previousWorkflowId).success)
    throw new Error('Open a previous analysis before using it as context.');
  return { question, datasetId, ...(usePrevious ? { previousWorkflowId } : {}) };
}
