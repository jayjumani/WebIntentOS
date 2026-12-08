import { apiSuccess } from '@/lib/api-response';
import { importFailure } from '@/lib/imports/server';
import { failure } from '@/lib/workflows/http';
import { actorContext } from '@/lib/workflows/server';

export async function GET() {
  const correlation = crypto.randomUUID();
  try {
    const context = await actorContext();
    const { data, error } = await context.service
      .rpc('wi_commerce_dataset', { actor: context.actor, correlation })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) importFailure(error.message);
    return apiSuccess({ dataset: data }, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
