import 'server-only';
import { z } from 'zod';
import {
  validateGenericPlan,
  type GenericColumn,
  type GenericPlan,
} from '@/lib/analytics/generic-plan';
import { questionSchema } from './contracts';
import { type GenericIntentProvider } from './provider';
import { WorkflowError } from '@/lib/workflows/server';

const proposed = z.strictObject({
  status: z.enum(['ready', 'clarification']),
  clarification: z.string().trim().min(1).max(300).nullable(),
  actions: z
    .array(
      z.strictObject({
        operation: z.enum(['metric', 'group_sum']),
        metric: z
          .enum(['row_count', 'non_null_count', 'sum', 'average', 'min', 'max', 'distinct_count'])
          .nullable(),
        columnIndex: z.number().int().nullable(),
        groupIndex: z.number().int().nullable(),
        valueIndex: z.number().int().nullable(),
      }),
    )
    .max(4),
});

/** Metadata must come from an authorized database read; never pass rows to the provider. */
export async function interpretGenericQuestion(
  question: string,
  businessDate: string,
  columns: GenericColumn[],
  provider: GenericIntentProvider,
  previous?: { question: string; plan: GenericPlan },
) {
  const safeQuestion = questionSchema.parse({ question }).question;
  const date = z.iso.date().parse(businessDate);
  const safeColumns = z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        type: z.enum(['text', 'boolean', 'integer', 'decimal', 'date', 'empty']),
        unavailable: z.boolean().optional(),
      }),
    )
    .max(100)
    .parse(columns);
  const metadata = safeColumns.map(({ name, type, unavailable }, index) => ({
    name,
    type,
    index,
    ...(unavailable ? { unavailable: true } : {}),
  }));
  const answer = previous
    ? await provider.proposeGeneric(safeQuestion, date, metadata, previous)
    : await provider.proposeGeneric(safeQuestion, date, metadata);
  let stage = 'provider_shape';
  try {
    const p = proposed.parse(answer);
    stage = 'plan_state';
    if (p.status === 'clarification') {
      if (!p.clarification || p.actions.length) throw new Error('Invalid clarification');
      return {
        status: 'clarification' as const,
        question: safeQuestion,
        clarification: p.clarification,
        actions: [],
      };
    }
    if (p.clarification !== null || !p.actions.length) throw new Error('Invalid plan');
    stage = 'action_shape';
    const actions = p.actions.map((item) => {
      if (item.operation === 'metric') {
        if (item.metric === null || item.groupIndex !== null || item.valueIndex !== null)
          throw new Error('Invalid metric');
        return { operation: 'metric', metric: item.metric, columnIndex: item.columnIndex };
      }
      if (
        item.metric !== null ||
        item.columnIndex !== null ||
        item.groupIndex === null ||
        item.valueIndex === null
      )
        throw new Error('Invalid grouping');
      return { operation: 'group_sum', groupIndex: item.groupIndex, valueIndex: item.valueIndex };
    });
    stage = 'dataset_validation';
    const plan = validateGenericPlan({ actions }, safeColumns);
    return { status: 'ready' as const, question: safeQuestion, actions: plan.actions };
  } catch {
    // Do not log questions, provider output, column names, or row data.
    console.warn('Generic interpretation rejected', { stage });
    throw new WorkflowError(
      502,
      'INVALID_PROVIDER_RESPONSE',
      'The proposed plan could not be validated. Try a row count, a numeric summary, or a sum by category; filters, formulas, ranking and percentages are not currently supported.',
    );
  }
}
