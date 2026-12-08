import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { executeGenericV2 } from '@/lib/generic-workflows/execution-v2';
import { genericV2Enabled } from '@/lib/generic-workflows/feature-v2';
import { loadGenericV2Dataset } from '@/lib/generic-workflows/dataset-v2';
import { boundedJson, failure } from '@/lib/workflows/http';
import { actorContext, WorkflowError } from '@/lib/workflows/server';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = z
      .strictObject({
        datasetId: z.uuid(),
        approvalToken: z.string().min(1).max(3500),
        approved: z.literal(true),
      })
      .parse(await boundedJson(request));
    if (!genericV2Enabled())
      throw new WorkflowError(503, 'UNAVAILABLE', 'Version 2 analysis is not enabled.');
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const dataset = await loadGenericV2Dataset(context, input.datasetId, correlation);
    const detail = await executeGenericV2(context, input, dataset, correlation);
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
