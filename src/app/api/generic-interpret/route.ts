import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { genericPlanSchema, validateGenericPlan } from '@/lib/analytics/generic-plan';
import { validateGenericPlanV2 } from '@/lib/analytics/generic-plan-v2';
import { genericDetailSchema } from '@/lib/generic-workflows/contracts';
import { genericWorkflowDetailV2Schema } from '@/lib/generic-workflows/workflow-detail-v2';
import { decodeGenericV2Detail } from '@/lib/generic-workflows/result-storage-v2';
import { issueGenericApproval } from '@/lib/intent-planning/generic-approval';
import { issueGenericApprovalV2 } from '@/lib/intent-planning/generic-approval-v2';
import { genericAdvancedEnabled, genericV2Enabled } from '@/lib/generic-workflows/feature-v2';
import { interpretGenericQuestion } from '@/lib/intent-planning/generic-interpret';
import { interpretGenericQuestionV2 } from '@/lib/intent-planning/generic-interpret-v2';
import { configuredGenericProvider } from '@/lib/intent-planning/provider';
import { getBusinessClock } from '@/lib/validation/business-clock';
import { boundedJson, failure } from '@/lib/workflows/http';
import { actorContext, callRpc, WorkflowError } from '@/lib/workflows/server';

const inputSchema = z.strictObject({
  question: z.string().trim().min(1).max(500),
  datasetId: z.uuid(),
  previousWorkflowId: z.uuid().optional(),
});
const profileSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  columns: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(['text', 'boolean', 'integer', 'decimal', 'date', 'empty']),
        unavailable: z.boolean().optional(),
      }),
    )
    .max(100),
});
export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = inputSchema.parse(await boundedJson(request));
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const response = await context.service
      .rpc('wi_generic_profile', {
        actor: context.actor,
        target_dataset: input.datasetId,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (response.error) {
      if (response.error.message === 'NOT_FOUND')
        throw new WorkflowError(404, 'NOT_FOUND', 'Dataset not found.');
      if (response.error.message === 'FORBIDDEN')
        throw new WorkflowError(403, 'FORBIDDEN', 'Dataset access denied.');
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Dataset profile is unavailable.');
    }
    const parsedProfile = profileSchema.safeParse(response.data);
    if (!parsedProfile.success)
      throw new WorkflowError(
        503,
        'DEPENDENCY_ERROR',
        'The dataset profile could not be verified.',
      );
    const profile = parsedProfile.data;
    if (profile.id !== input.datasetId)
      throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The dataset could not be verified.');
    let previous: { question: string; plan: z.infer<typeof genericPlanSchema> } | undefined;
    let previousV2: { question: string; plan: unknown } | undefined;
    if (input.previousWorkflowId) {
      const parsed = genericDetailSchema.safeParse(
        await callRpc(context, 'wi_generic_workflow_detail', {
          workflow: input.previousWorkflowId,
          correlation,
        }),
      );
      if (
        parsed.success &&
        parsed.data.datasetId === input.datasetId &&
        parsed.data.requestText &&
        parsed.data.plan &&
        parsed.data.status === 'succeeded'
      ) {
        previous = {
          question: parsed.data.requestText,
          plan: validateGenericPlan({ actions: parsed.data.plan }, profile.columns),
        };
        previousV2 = previous;
      } else if (genericAdvancedEnabled()) {
        const v2 = genericWorkflowDetailV2Schema.safeParse(
          decodeGenericV2Detail(
            await callRpc(context, 'wi_generic_workflow_detail_v2', {
              workflow: input.previousWorkflowId,
              correlation,
            }),
          ),
        );
        if (
          !v2.success ||
          v2.data.datasetId !== input.datasetId ||
          !v2.data.requestText ||
          !v2.data.plan ||
          v2.data.status !== 'succeeded'
        )
          throw new WorkflowError(404, 'NOT_FOUND', 'Previous dataset analysis not found.');
        previousV2 = {
          question: v2.data.requestText,
          plan: validateGenericPlanV2(v2.data.plan, profile.columns),
        };
      } else throw new WorkflowError(404, 'NOT_FOUND', 'Previous dataset analysis not found.');
    }
    const clock = getBusinessClock({
      mode: process.env.WEBINTENTOS_CLOCK_MODE,
      demoDate: process.env.WEBINTENTOS_DEMO_DATE,
    });
    if (genericAdvancedEnabled()) {
      const advanced = await interpretGenericQuestionV2(
        input.question,
        clock.businessDate,
        profile.columns,
        configuredGenericProvider(),
        previousV2,
      );
      const approvalToken =
        advanced.status === 'ready'
          ? issueGenericApprovalV2(
              context,
              input.datasetId,
              advanced.question,
              clock.businessDate,
              advanced.plan,
              profile.columns,
              clock.mode,
            )
          : null;
      return apiSuccess(
        {
          ...advanced,
          actions: [],
          datasetId: input.datasetId,
          datasetName: profile.name,
          approvalToken,
          planVersion: 2,
        },
        200,
        correlation,
      );
    }
    const plan = await interpretGenericQuestion(
      input.question,
      clock.businessDate,
      profile.columns,
      configuredGenericProvider(),
      previous,
    );
    const v2RowCount =
      genericV2Enabled() &&
      plan.status === 'ready' &&
      plan.actions.length === 1 &&
      plan.actions[0].operation === 'metric' &&
      plan.actions[0].metric === 'row_count' &&
      plan.actions[0].columnIndex === null;
    const approvalToken =
      plan.status === 'ready'
        ? v2RowCount
          ? issueGenericApprovalV2(
              context,
              input.datasetId,
              plan.question,
              clock.businessDate,
              {
                version: 2,
                steps: [
                  {
                    id: 'rows',
                    kind: 'aggregate',
                    where: null,
                    groupBy: [],
                    metrics: [{ id: 'count', op: 'count_rows', where: null }],
                  },
                ],
              },
              profile.columns,
              clock.mode,
            )
          : issueGenericApproval(
              context,
              input.datasetId,
              plan.question,
              clock.businessDate,
              { actions: plan.actions },
              clock.mode,
            )
        : null;
    return apiSuccess(
      {
        ...plan,
        datasetId: input.datasetId,
        datasetName: profile.name,
        approvalToken,
        ...(v2RowCount ? { planVersion: 2 } : {}),
      },
      200,
      correlation,
    );
  } catch (error) {
    return failure(error, correlation);
  }
}
