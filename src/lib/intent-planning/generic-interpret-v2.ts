import 'server-only';
import { z } from 'zod';
import { validateGenericPlanV2 } from '@/lib/analytics/generic-plan-v2';
import type { GenericColumn } from '@/lib/analytics/generic-plan';
import { WorkflowError } from '@/lib/workflows/server';
import { questionSchema } from './contracts';
import type { GenericIntentProvider } from './provider';

const answerSchema = z.strictObject({
  status: z.enum(['ready', 'clarification']),
  clarification: z.string().trim().min(1).max(300).nullable(),
  plan: z.unknown().nullable(),
});

/** Dataset metadata is server-authorized. Dataset rows are never sent to the provider. */
export async function interpretGenericQuestionV2(
  question: string,
  businessDate: string,
  columns: GenericColumn[],
  provider: GenericIntentProvider,
  previous?: { question: string; plan: unknown },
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
  if (!provider.proposeGenericV2)
    throw new WorkflowError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Advanced interpretation is not configured.',
    );
  const metadata = safeColumns.map((column, index) => ({ ...column, index }));
  const response = previous
    ? await provider.proposeGenericV2(safeQuestion, date, metadata, previous)
    : await provider.proposeGenericV2(safeQuestion, date, metadata);
  try {
    const parsed = answerSchema.parse(response);
    if (parsed.status === 'clarification') {
      if (!parsed.clarification || parsed.plan !== null) throw new Error('Invalid clarification');
      return {
        status: 'clarification' as const,
        question: safeQuestion,
        clarification: parsed.clarification,
        plan: null,
      };
    }
    if (parsed.clarification !== null || parsed.plan === null) throw new Error('Invalid plan');
    const plan = validateGenericPlanV2(parsed.plan, safeColumns);
    const suppliedText = `${safeQuestion}\n${previous?.question ?? ''}`.toLowerCase();
    const isWord = (character: string | undefined) =>
      character !== undefined && /[\p{L}\p{N}_]/u.test(character);
    function containsLiteral(value: string): boolean {
      if (!value.trim()) return false;
      for (
        let index = suppliedText.indexOf(value);
        index !== -1;
        index = suppliedText.indexOf(value, index + 1)
      ) {
        const before = suppliedText[index - 1];
        const after = suppliedText[index + value.length];
        if (
          (!isWord(value[0]) || !isWord(before)) &&
          (!isWord(value[value.length - 1]) || !isWord(after))
        )
          return true;
      }
      return false;
    }
    function hasUngroundedTextFilter(predicate: unknown): boolean {
      if (!predicate || typeof predicate !== 'object') return false;
      if ('conditions' in predicate && Array.isArray(predicate.conditions))
        return predicate.conditions.some(hasUngroundedTextFilter);
      if (
        'kind' in predicate &&
        predicate.kind === 'compare' &&
        'value' in predicate &&
        predicate.value &&
        typeof predicate.value === 'object' &&
        'type' in predicate.value &&
        predicate.value.type === 'text' &&
        'value' in predicate.value &&
        typeof predicate.value.value === 'string'
      ) {
        const value = predicate.value.value.toLowerCase();
        return !containsLiteral(value);
      }
      return false;
    }
    if (
      plan.steps.some(
        (step) =>
          step.kind === 'aggregate' &&
          (hasUngroundedTextFilter(step.where) ||
            step.metrics.some((metric) => hasUngroundedTextFilter(metric.where))),
      )
    )
      return {
        status: 'clarification' as const,
        question: safeQuestion,
        clarification:
          'I could not verify a proposed text filter from your question. Please specify the exact value to filter.',
        plan: null,
      };
    // A grouped summary alone cannot answer a request to identify opposing trends.
    const asksForOpposingTrends =
      /\b(which|find|identify|list)\b/i.test(safeQuestion) &&
      /\b(decreas\w*|declin\w*|fall\w*|lower|drop\w*)\b/i.test(safeQuestion) &&
      /\b(increas\w*|ris\w*|higher|grow\w*)\b/i.test(safeQuestion);
    if (
      asksForOpposingTrends &&
      !plan.steps.some(
        (step) =>
          step.kind === 'period_compare' &&
          step.conditions.some((condition) => condition.direction === 'increase') &&
          step.conditions.some((condition) => condition.direction === 'decrease'),
      )
    )
      return {
        status: 'clarification' as const,
        question: safeQuestion,
        clarification:
          'I could not prepare both trend conditions. Please specify two periods and the metrics to compare.',
        plan: null,
      };
    const asksForPercentageChange =
      /\b(?:percentage|percent)\s+(?:changes?|growth|increases?|decreases?)\b/i.test(
        safeQuestion,
      ) ||
      /\b(?:changes?|growth|increases?|decreases?)\s+in\s+(?:percentage|percent)\b/i.test(
        safeQuestion,
      );
    if (
      asksForOpposingTrends &&
      asksForPercentageChange &&
      !plan.steps.some((step) => step.kind === 'period_change')
    )
      return {
        status: 'clarification' as const,
        question: safeQuestion,
        clarification:
          'I could not prepare the requested percentage change. Please specify which metric needs it.',
        plan: null,
      };
    return {
      status: 'ready' as const,
      question: safeQuestion,
      clarification: null,
      plan,
    };
  } catch {
    console.warn('Advanced generic interpretation rejected', { stage: 'validation' });
    throw new WorkflowError(
      502,
      'INVALID_PROVIDER_RESPONSE',
      'The proposed analysis could not be validated. Try a more specific question.',
    );
  }
}
