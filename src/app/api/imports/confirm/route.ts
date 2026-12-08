import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { importContext, importFailure } from '@/lib/imports/server';
import { boundedJson, failure } from '@/lib/workflows/http';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const { importId } = z.strictObject({ importId: z.uuid() }).parse(await boundedJson(request));
    const context = await importContext();
    const { data, error } = await context.service
      .rpc('wi_commerce_confirm', {
        actor: context.actor,
        target_import: importId,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(30000));
    if (error) importFailure(error.message);
    return apiSuccess({ datasetId: z.uuid().parse(data) }, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
