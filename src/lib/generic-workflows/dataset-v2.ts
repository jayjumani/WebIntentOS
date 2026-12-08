import 'server-only';
import { z } from 'zod';
import { WorkflowError, type Context } from '@/lib/workflows/server';

const profileSchema = z.object({
  id: z.uuid(),
  rowCount: z.number().int().min(1).max(10000),
  columns: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(['text', 'boolean', 'integer', 'decimal', 'date', 'empty']),
        unavailable: z.boolean().optional(),
      }),
    )
    .max(100),
});

export async function loadGenericV2Dataset(
  context: Context,
  datasetId: string,
  correlation: string,
) {
  const { data, error } = await context.service
    .rpc('wi_generic_profile', {
      actor: context.actor,
      target_dataset: datasetId,
      correlation,
    })
    .abortSignal(AbortSignal.timeout(15000));
  if (error) {
    if (error.message === 'FORBIDDEN')
      throw new WorkflowError(403, 'FORBIDDEN', 'Dataset access denied.');
    if (error.message === 'NOT_FOUND')
      throw new WorkflowError(404, 'NOT_FOUND', 'Dataset not found.');
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Dataset profile is unavailable.');
  }
  const profile = profileSchema.safeParse(data);
  if (!profile.success || profile.data.id !== datasetId)
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The dataset could not be verified.');
  return profile.data;
}
