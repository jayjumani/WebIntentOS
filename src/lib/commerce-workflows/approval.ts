import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { analyticsRequest } from '@/lib/analytics/contracts';
import type { InterpretationPlan } from '@/lib/intent-planning/contracts';
import { WorkflowError, type Context } from '@/lib/workflows/server';

const approvalSchema = z
  .strictObject({
    nonce: z.uuid(),
    question: z.string().trim().min(1).max(500),
    businessDate: z.iso.date(),
    clockMode: z.enum(['demo', 'real']),
    actions: z.array(analyticsRequest).min(1).max(4),
    expires: z.number().int(),
  })
  .refine(
    (value) =>
      new Set(value.actions.map((action) => action.operation)).size === value.actions.length,
  );
export type Approval = z.infer<typeof approvalSchema>;
type SigningContext = Pick<Context, 'actor' | 'workspace' | 'secret'>;
function signature(context: SigningContext, payload: string) {
  return createHmac('sha256', context.secret)
    .update(`commerce-approval-v1:${context.actor}:${context.workspace}:${payload}`)
    .digest();
}
export function issueApproval(
  context: SigningContext,
  plan: Extract<InterpretationPlan, { status: 'ready' }>,
  clockMode: 'demo' | 'real',
) {
  const value = approvalSchema.parse({
    nonce: randomUUID(),
    question: plan.question,
    businessDate: plan.businessDate,
    clockMode,
    actions: plan.objectives.map(({ action }) => action),
    expires: Date.now() + 30 * 60_000,
  });
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${signature(context, payload).toString('base64url')}`;
}
export function verifyApproval(context: SigningContext, token: string): Approval {
  try {
    if (token.length > 3500) throw new Error('Invalid token');
    const parts = token.split('.');
    if (parts.length !== 2) throw new Error('Invalid token');
    const expected = signature(context, parts[0]);
    const actual = Buffer.from(parts[1], 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new Error('Invalid token');
    const value = approvalSchema.parse(
      JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')),
    );
    if (value.expires <= Date.now()) throw new Error('Expired token');
    return value;
  } catch {
    throw new WorkflowError(
      400,
      'INVALID_APPROVAL',
      'This plan is invalid or expired. Prepare it again.',
    );
  }
}
