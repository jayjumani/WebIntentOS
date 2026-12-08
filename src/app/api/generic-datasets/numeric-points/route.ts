import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { genericImportFailure } from '@/lib/imports/server';
import { failure } from '@/lib/workflows/http';
import { actorContext } from '@/lib/workflows/server';

const index = z
  .string()
  .regex(/^(0|[1-9][0-9]?)$/)
  .transform(Number);
const query = z.object({ id: z.uuid(), x: index, y: index }).refine((v) => v.x !== v.y);
export async function GET(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const search = new URL(request.url).searchParams;
    const input = query.parse({ id: search.get('id'), x: search.get('x'), y: search.get('y') });
    const context = await actorContext();
    const { data, error } = await context.service
      .rpc('wi_generic_numeric_points', {
        actor: context.actor,
        target_dataset: input.id,
        x_index: input.x,
        y_index: input.y,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) genericImportFailure('relationship', error, correlation);
    return apiSuccess(data, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
