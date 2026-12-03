import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

type CursorContext = { actor: string; workspace: string; secret: string };
export class InvalidHistoryCursor extends Error {}

export function encodeHistoryCursor(
  context: CursorContext,
  scope: string,
  createdAt: string,
  id: string,
) {
  const payload = Buffer.from(
    JSON.stringify({
      actor: context.actor,
      workspace: context.workspace,
      scope,
      createdAt,
      id,
      expires: Date.now() + 30 * 60_000,
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', context.secret)
    .update(`history-v1:${payload}`)
    .digest('base64url');
  return `${payload}.${signature}`;
}
export function decodeHistoryCursor(context: CursorContext, scope: string, cursor: string) {
  try {
    if (cursor.length > 1500) throw new Error('Invalid cursor');
    const parts = cursor.split('.');
    if (parts.length !== 2) throw new Error('Invalid cursor');
    const expected = createHmac('sha256', context.secret).update(`history-v1:${parts[0]}`).digest();
    const actual = Buffer.from(parts[1], 'base64url');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      throw new Error('Invalid cursor');
    const schema = z.object({
      actor: z.uuid(),
      workspace: z.uuid(),
      scope: z.string(),
      createdAt: z.iso.datetime({ offset: true }),
      id: z.uuid(),
      expires: z.number(),
    });
    const value = schema.parse(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')));
    if (
      value.actor !== context.actor ||
      value.workspace !== context.workspace ||
      value.scope !== scope ||
      value.expires < Date.now()
    )
      throw new Error('Invalid cursor');
    return value;
  } catch {
    throw new InvalidHistoryCursor();
  }
}
