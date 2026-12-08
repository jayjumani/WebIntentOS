import { createHash } from 'node:crypto';
import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { MAX_BYTES } from '@/lib/imports/commerce-csv';
import { parseGenericCsv } from '@/lib/imports/generic-csv';
import { genericImportFailure } from '@/lib/imports/server';
import { failure, sameOrigin } from '@/lib/workflows/http';
import { actorContext, WorkflowError } from '@/lib/workflows/server';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    if (!sameOrigin(request))
      throw new WorkflowError(403, 'FORBIDDEN', 'The request could not be verified.');
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('text/csv'))
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a CSV file.');
    const context = await actorContext();
    if (context.role !== 'admin' || !context.permissions.has('workspace.manage'))
      throw new WorkflowError(403, 'FORBIDDEN', 'An administrator is required to import.');
    const filename = decodeURIComponent(request.headers.get('x-file-name') ?? '');
    if (!filename.toLowerCase().endsWith('.csv'))
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a .csv file.');
    const name = z
      .string()
      .trim()
      .min(1)
      .max(120)
      .parse(decodeURIComponent(request.headers.get('x-dataset-name') ?? ''));
    const reader = request.body?.getReader();
    if (!reader) throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a CSV file.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void reader.cancel().catch(() => {});
    }, 15000);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (timedOut)
          throw new WorkflowError(
            408,
            'UPLOAD_TIMEOUT',
            'The upload took too long. Please try again.',
          );
        if (done) break;
        length += value.length;
        if (length > MAX_BYTES) {
          await reader.cancel();
          throw new WorkflowError(413, 'FILE_TOO_LARGE', 'The file exceeds the 1 MiB limit.');
        }
        chunks.push(value);
      }
    } finally {
      clearTimeout(timer);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let parsed;
    try {
      parsed = parseGenericCsv(bytes);
    } catch (error) {
      throw new WorkflowError(
        400,
        'INVALID_CSV',
        error instanceof Error ? error.message : 'The CSV could not be read.',
      );
    }
    const digest = createHash('sha256')
      .update(JSON.stringify([parsed.columns.map((c) => c.name), parsed.rows]))
      .digest('hex');
    const { data, error } = await context.service
      .rpc('wi_generic_preview', {
        actor: context.actor,
        dataset_name: name,
        dataset_columns: parsed.columns,
        item_rows: parsed.rows,
        duplicates: parsed.duplicateRows,
        content_digest: digest,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) genericImportFailure('preview', error, correlation);
    return apiSuccess(
      {
        importId: z.uuid().parse(data),
        columns: parsed.columns,
        rows: parsed.rows.slice(0, 20),
        rowCount: parsed.rowCount,
        duplicateRows: parsed.duplicateRows,
      },
      200,
      correlation,
    );
  } catch (error) {
    return failure(error, correlation);
  }
}
