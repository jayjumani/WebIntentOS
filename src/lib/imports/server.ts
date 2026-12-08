import 'server-only';
import { WorkflowError, actorContext } from '@/lib/workflows/server';

export async function importContext() {
  const context = await actorContext();
  if (
    context.role !== 'admin' ||
    !['workspace.manage', 'orders.read', 'customers.read'].every((p) => context.permissions.has(p))
  )
    throw new WorkflowError(
      403,
      'FORBIDDEN',
      'An administrator with data access is required to import.',
    );
  return context;
}

export function importFailure(message: string, code?: string): never {
  if (code === 'PGRST202' && message.includes('wi_generic_'))
    throw new WorkflowError(
      503,
      'GENERIC_IMPORT_RPC_UNAVAILABLE',
      'The generic dataset database function is unavailable (PGRST202). Check the required dataset migrations and the PostgREST schema cache.',
    );
  if (message === 'FORBIDDEN')
    throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission for this dataset.');
  if (message === 'NOT_FOUND')
    throw new WorkflowError(404, 'NOT_FOUND', 'This import could not be found.');
  if (message === 'INVALID_INPUT')
    throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose compatible columns.');
  if (message === 'INVALID_NUMERIC_DATA')
    throw new WorkflowError(
      422,
      'INVALID_NUMERIC_DATA',
      'The selected column contains unsupported numeric values.',
    );
  if (message === 'EXPIRED')
    throw new WorkflowError(409, 'EXPIRED', 'This preview expired. Upload the file again.');
  if (message === 'CONTENT_CONFLICT')
    throw new WorkflowError(
      409,
      'CONTENT_CONFLICT',
      'The dataset could not be safely deduplicated.',
    );
  if (message === 'WORKSPACE_NOT_EMPTY')
    throw new WorkflowError(
      409,
      'WORKSPACE_NOT_EMPTY',
      'This workspace already contains a dataset or business records.',
    );
  if (message === 'TOO_MANY_PREVIEWS')
    throw new WorkflowError(
      429,
      'TOO_MANY_PREVIEWS',
      'Too many active previews. Try again after they expire.',
    );
  throw new WorkflowError(
    503,
    'DEPENDENCY_ERROR',
    'The import could not be completed. Check your dataset before retrying.',
  );
}

export function genericImportFailure(
  operation: 'preview' | 'confirm' | 'list' | 'profile' | 'group' | 'relationship',
  error: { message: string; code?: string },
  correlation: string,
): never {
  const code =
    error.code && /^(?:PGRST\d{3}|[0-9A-Z]{5})$/.test(error.code) ? error.code : 'UNKNOWN';
  console.error('Generic dataset RPC failed', { operation, code, correlation });
  return importFailure(error.message, error.code);
}
