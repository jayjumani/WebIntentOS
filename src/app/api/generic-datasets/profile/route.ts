import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { genericImportFailure } from '@/lib/imports/server';
import { failure } from '@/lib/workflows/http';
import { actorContext } from '@/lib/workflows/server';

export async function GET(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const id = z.uuid().parse(new URL(request.url).searchParams.get('id'));
    const context = await actorContext();
    const { data, error } = await context.service
      .rpc('wi_generic_profile', { actor: context.actor, target_dataset: id, correlation })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) genericImportFailure('profile', error, correlation);
    return apiSuccess(data, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
