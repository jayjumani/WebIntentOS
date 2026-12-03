import 'server-only';
import { NextResponse } from 'next/server';

function headers(correlationId: string) {
  return { 'X-Correlation-ID': correlationId, 'Cache-Control': 'private, no-store' };
}

export function apiSuccess<T>(data: T, status = 200, correlationId = crypto.randomUUID()) {
  return NextResponse.json(data, { status, headers: headers(correlationId) });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  correlationId = crypto.randomUUID(),
) {
  return NextResponse.json(
    { error: { code, message, correlationId } },
    { status, headers: headers(correlationId) },
  );
}
