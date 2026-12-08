import { apiSuccess } from '@/lib/api-response';
import { analyticsRequest } from '@/lib/analytics/contracts';
import { executeAnalytics } from '@/lib/analytics/server';
import { boundedJson, failure } from '@/lib/workflows/http';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = analyticsRequest.parse(await boundedJson(request));
    return apiSuccess(await executeAnalytics(input, correlation), 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
