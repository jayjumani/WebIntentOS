import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { genericPlanSchema, type GenericPlan } from '@/lib/analytics/generic-plan';
import { WorkflowError, type Context } from '@/lib/workflows/server';

const approvalSchema = z.strictObject({
  nonce: z.uuid(),
  datasetId: z.uuid(),
  question: z.string().trim().min(1).max(500),
  businessDate: z.iso.date(),
  clockMode: z.enum(['demo', 'real']),
  plan: genericPlanSchema,
  expires: z.number().int(),
});
type SigningContext = Pick<Context, 'actor' | 'workspace' | 'secret'>;
function signature(context: SigningContext, payload: string) {
  return createHmac('sha256', context.secret)
    .update(`generic-approval-v1:${context.actor}:${context.workspace}:${payload}`)
    .digest();
}

/** The caller must authorize the dataset and validate its plan before issuing approval. */
export function issueGenericApproval(
  context: SigningContext,
  datasetId: string,
  question: string,
  businessDate: string,
  plan: GenericPlan,
  clockMode: 'demo' | 'real' = 'demo',
) {
  const value = approvalSchema.parse({
    nonce: randomUUID(),
    datasetId,
    question,
    businessDate,
    clockMode,
    plan,
    expires: Date.now() + 30 * 60_000,
  });
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${signature(context, payload).toString('base64url')}`;
}

export function verifyGenericApproval(context: SigningContext, token: string) {
  try {
    if (token.length > 5000) throw new Error('Invalid token');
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
