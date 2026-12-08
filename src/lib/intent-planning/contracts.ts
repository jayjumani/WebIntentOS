import { z } from 'zod';
import { analyticsRequest } from '@/lib/analytics/contracts';

export const questionSchema = z.strictObject({ question: z.string().trim().min(1).max(500) });
const proposedObjective = z.strictObject({
  operation: z.enum(['revenue_summary', 'revenue_by_region', 'top_products', 'revenue_trends']),
  grouping: z.enum(['day', 'week', 'month']).nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  lastMonths: z.number().int().min(1).max(120).nullable(),
});
export const providerPlanSchema = z.strictObject({
  status: z.enum(['ready', 'clarification']),
  clarification: z.string().trim().min(1).max(300).nullable(),
  objectives: z.array(proposedObjective).max(4),
});
export type ProviderPlan = z.infer<typeof providerPlanSchema>;
export type PlannedObjective = { label: string; action: z.infer<typeof analyticsRequest> };
export type InterpretationPlan =
  | {
      status: 'ready';
      question: string;
      businessDate: string;
      timezone: 'Asia/Kolkata';
      objectives: PlannedObjective[];
      validation: 'validated';
    }
  | {
      status: 'clarification';
      question: string;
      businessDate: string;
      timezone: 'Asia/Kolkata';
      clarification: string;
      objectives: [];
      validation: 'not_executable';
    };

const labels = {
  revenue_summary: 'Revenue and orders',
  revenue_by_region: 'Revenue by region',
  top_products: 'Top five products by revenue',
  revenue_trends: 'Revenue trend',
} as const;

export function validatePlan(
  question: string,
  businessDate: string,
  proposed: unknown,
): InterpretationPlan {
  question = questionSchema.parse({ question }).question;
  const clockDate = z.iso.date().parse(businessDate);
  const plan = providerPlanSchema.parse(proposed);
  if (plan.status === 'clarification') {
    if (!plan.clarification || plan.objectives.length) throw new Error('Invalid clarification');
    return {
      status: 'clarification',
      question,
      businessDate: clockDate,
      timezone: 'Asia/Kolkata',
      clarification: plan.clarification,
      objectives: [],
      validation: 'not_executable',
    };
  }
  if (plan.clarification !== null || plan.objectives.length === 0) throw new Error('Invalid plan');
  const seen = new Set<string>();
  const objectives = plan.objectives.map((item) => {
    if (seen.has(item.operation)) throw new Error('Duplicate operation');
    seen.add(item.operation);
    if (item.lastMonths !== null && (item.startDate !== null || item.endDate !== null))
      throw new Error('Conflicting date range');
    if ((item.operation === 'revenue_trends') !== (item.grouping !== null))
      throw new Error('Invalid grouping');
    let startDate = item.startDate ?? undefined;
    let endDate = item.endDate ?? undefined;
    if (item.lastMonths !== null) {
      const [year, month] = clockDate.split('-').map(Number);
      const first = new Date(Date.UTC(year, month - item.lastMonths, 1));
      startDate = first.toISOString().slice(0, 10);
      endDate = clockDate;
    }
    const action = analyticsRequest.parse({
      operation: item.operation,
      ...(startDate !== undefined ? { startDate } : {}),
      ...(endDate !== undefined ? { endDate } : {}),
      ...(item.grouping ? { grouping: item.grouping } : {}),
    });
    return { label: labels[item.operation], action };
  });
  return {
    status: 'ready',
    question,
    businessDate: clockDate,
    timezone: 'Asia/Kolkata',
    objectives,
    validation: 'validated',
  };
}
