import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { genericImportFailure } from '@/lib/imports/server';
import { boundedJson, failure } from '@/lib/workflows/http';
import { actorContext, WorkflowError } from '@/lib/workflows/server';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const { importId } = z.strictObject({ importId: z.uuid() }).parse(await boundedJson(request));
    const context = await actorContext();
    if (context.role !== 'admin' || !context.permissions.has('workspace.manage'))
      throw new WorkflowError(403, 'FORBIDDEN', 'An administrator is required to import.');
    const { data, error } = await context.service
      .rpc('wi_generic_confirm', { actor: context.actor, target_import: importId, correlation })
      .abortSignal(AbortSignal.timeout(30000));
    if (error) genericImportFailure('confirm', error, correlation);
    return apiSuccess({ datasetId: z.uuid().parse(data) }, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
