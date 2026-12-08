import 'server-only';
import { ZodError } from 'zod';
import { apiError } from '@/lib/api-response';
import { WorkflowError } from './server';
import { InvalidHistoryCursor } from './history-cursor';

export function failure(error: unknown, correlation: string) {
  if (error instanceof InvalidHistoryCursor)
    return apiError(
      400,
      'INVALID_CURSOR',
      'This history page is invalid or has expired.',
      correlation,
    );
  if (error instanceof WorkflowError)
    return apiError(error.status, error.code, error.message, correlation);
  if (error instanceof ZodError || error instanceof SyntaxError)
    return apiError(400, 'VALIDATION_ERROR', 'Check the request and try again.', correlation);
  return apiError(
    503,
    'DEPENDENCY_ERROR',
    'The request could not be completed. Check execution history before retrying.',
    correlation,
  );
}

export function sameOrigin(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  // NextRequest normalizes loopback hosts to localhost; retain the actual Host's origin.
  const host = request.headers.get('host');
  if (url.hostname === 'localhost' && host) {
    try {
      const actual = new URL(`${url.protocol}//${host}`);
      const loopback =
        actual.hostname === 'localhost' ||
        actual.hostname === '[::1]' ||
        /^127(?:\.\d{1,3}){3}$/.test(actual.hostname);
      if (
        !loopback ||
        actual.port !== url.port ||
        actual.username ||
        actual.password ||
        actual.pathname !== '/' ||
        actual.search ||
        actual.hash
      )
        return false;
      return origin === actual.origin;
    } catch {
      return false;
    }
  }
  return origin === url.origin;
}

export async function boundedJson(request: Request) {
  if (!sameOrigin(request))
    throw new WorkflowError(403, 'FORBIDDEN', 'The request could not be verified.');
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new WorkflowError(400, 'VALIDATION_ERROR', 'A JSON request is required.');
  const reader = request.body?.getReader();
  if (!reader) throw new WorkflowError(400, 'VALIDATION_ERROR', 'A request is required.');
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'The request is too large.');
    }
    parts.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
  } catch {
    throw new WorkflowError(400, 'VALIDATION_ERROR', 'The request must contain valid UTF-8 JSON.');
  }
}
