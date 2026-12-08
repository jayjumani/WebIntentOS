import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { genericImportFailure } from '@/lib/imports/server';
import { failure } from '@/lib/workflows/http';
import { actorContext } from '@/lib/workflows/server';

const index = z
  .string()
  .regex(/^(0|[1-9][0-9]?)$/)
  .transform(Number);
const query = z.object({ id: z.uuid(), group: index, value: index });
export async function GET(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const search = new URL(request.url).searchParams;
    const input = query.parse({
      id: search.get('id'),
      group: search.get('group') ?? undefined,
      value: search.get('value') ?? undefined,
    });
    const context = await actorContext();
    const { data, error } = await context.service
      .rpc('wi_generic_group_totals', {
        actor: context.actor,
        target_dataset: input.id,
        group_index: input.group,
        value_index: input.value,
        correlation,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) genericImportFailure('group', error, correlation);
    return apiSuccess(data, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
