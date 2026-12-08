import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { MAX_BYTES, parseCommerceCsv, fields, type Mapping } from '@/lib/imports/commerce-csv';
import { importContext, importFailure } from '@/lib/imports/server';
import { failure, sameOrigin } from '@/lib/workflows/http';
import { WorkflowError } from '@/lib/workflows/server';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    if (!sameOrigin(request))
      throw new WorkflowError(403, 'FORBIDDEN', 'The request could not be verified.');
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('text/csv'))
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a CSV file.');
    const context = await importContext();
    if (
      !decodeURIComponent(request.headers.get('x-file-name') ?? '')
        .toLowerCase()
        .endsWith('.csv')
    )
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a .csv file.');
    const name = z
      .string()
      .trim()
      .min(1)
      .max(120)
      .parse(decodeURIComponent(request.headers.get('x-dataset-name') ?? ''));
    const currency = z
      .string()
      .regex(/^[A-Z]{3}$/)
      .parse(request.headers.get('x-dataset-currency'));
    const raw = request.headers.get('x-column-mapping') ?? '{}';
    if (raw.length > 4000)
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'Column mapping is too large.');
    const mapping = z
      .partialRecord(z.enum(fields), z.string().max(200))
      .parse(JSON.parse(decodeURIComponent(raw))) as Mapping;
    const reader = request.body?.getReader();
    if (!reader) throw new WorkflowError(400, 'VALIDATION_ERROR', 'Choose a CSV file.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_BYTES) {
        await reader.cancel();
        throw new WorkflowError(413, 'FILE_TOO_LARGE', 'The file exceeds the 1 MiB limit.');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let parsed;
    try {
      parsed = parseCommerceCsv(bytes, currency, mapping);
    } catch (error) {
      throw new WorkflowError(
        400,
        'INVALID_CSV',
        error instanceof Error ? error.message : 'The CSV could not be read.',
      );
    }
    if (parsed.errors.length)
      return apiSuccess(
        { headers: parsed.headers, mapping: parsed.mapping, errors: parsed.errors },
        422,
        correlation,
      );
    const { data, error } = await context.service
      .rpc('wi_commerce_preview', {
        actor: context.actor,
        dataset_name: name,
        currency_code: currency,
        column_mapping: parsed.mapping,
        item_rows: parsed.rows,
      })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) importFailure(error.message);
    return apiSuccess(
      {
        importId: z.uuid().parse(data),
        headers: parsed.headers,
        mapping: parsed.mapping,
        rowCount: parsed.rows.length,
        rows: parsed.rows.slice(0, 20),
        errors: [],
      },
      200,
      correlation,
    );
  } catch (error) {
    return failure(error, correlation);
  }
}
