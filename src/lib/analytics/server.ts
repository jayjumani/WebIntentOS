import 'server-only';
import { analyticsRequest, analyticsResponse, type AnalyticsRequest } from './contracts';
import { actorContext, WorkflowError, type Context } from '@/lib/workflows/server';

// Only these operations can be requested; SQL and workspace IDs never come from the client.
export const analyticsOperations = {
  revenue_summary: true,
  revenue_by_region: true,
  top_products: true,
  revenue_trends: true,
} as const;

export function requireAnalyticsAccess(context: Context) {
  if (
    context.role === 'viewer' ||
    !['intent.execute.read', 'orders.read', 'customers.read'].every((p) =>
      context.permissions.has(p),
    )
  )
    throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission to run analytics.');
}

export async function executeAnalytics(input: AnalyticsRequest, correlation: string) {
  input = analyticsRequest.parse(input);
  if (!Object.hasOwn(analyticsOperations, input.operation))
    throw new WorkflowError(400, 'VALIDATION_ERROR', 'This operation is not supported.');
  const context = await actorContext();
  requireAnalyticsAccess(context);
  const { data, error } = await context.service
    .rpc('wi_commerce_analytics', {
      actor: context.actor,
      operation: input.operation,
      start_date: input.startDate ?? null,
      end_date: input.endDate ?? null,
      bucket: input.operation === 'revenue_trends' ? input.grouping : null,
      correlation,
    })
    .abortSignal(AbortSignal.timeout(10000));
  if (error) {
    if (error.message === 'FORBIDDEN')
      throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission to run analytics.');
    if (error.message === 'NOT_FOUND')
      throw new WorkflowError(404, 'NOT_FOUND', 'No active commerce dataset is available.');
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Analytics could not be completed.');
  }
  const parsed = analyticsResponse.safeParse(data);
  if (
    !parsed.success ||
    parsed.data.operation !== input.operation ||
    parsed.data.startDate !== (input.startDate ?? null) ||
    parsed.data.endDate !== (input.endDate ?? null) ||
    parsed.data.grouping !== (input.operation === 'revenue_trends' ? input.grouping : null)
  )
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Analytics returned an invalid response.');
  return parsed.data;
}
