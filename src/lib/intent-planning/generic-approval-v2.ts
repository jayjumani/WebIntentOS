import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { genericPlanV2Schema, validateGenericPlanV2 } from '@/lib/analytics/generic-plan-v2';
import type { GenericColumn } from '@/lib/analytics/generic-plan';
import { WorkflowError, type Context } from '@/lib/workflows/server';

// Version 2 approvals are bound to the authenticated actor, workspace and dataset.
const payloadSchema = z.strictObject({
  version: z.literal(2),
  nonce: z.uuid(),
  datasetId: z.uuid(),
  question: z.string().trim().min(1).max(500),
  businessDate: z.iso.date(),
  clockMode: z.enum(['demo', 'real']),
  plan: genericPlanV2Schema,
  expires: z.number().int(),
});
type SigningContext = Pick<Context, 'actor' | 'workspace' | 'secret'>;
function signature(context: SigningContext, payload: string) {
  z.uuid().parse(context.actor);
  z.uuid().parse(context.workspace);
  z.string().min(20).parse(context.secret);
  return createHmac('sha256', context.secret)
    .update(`generic-approval-v2:${context.actor}:${context.workspace}:${payload}`)
    .digest();
}

/** Caller must authenticate, authorize the dataset and load its metadata server-side first. */
export function issueGenericApprovalV2(
  context: SigningContext,
  datasetId: string,
  question: string,
  businessDate: string,
  plan: unknown,
  columns: GenericColumn[],
  clockMode: 'demo' | 'real' = 'demo',
) {
  const value = payloadSchema.parse({
    version: 2,
    nonce: randomUUID(),
    datasetId,
    question,
    businessDate,
    clockMode,
    plan: validateGenericPlanV2(plan, columns),
    expires: Date.now() + 30 * 60_000,
  });
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${payload}.${signature(context, payload).toString('base64url')}`;
  if (
    token.length > 3500 ||
    new TextEncoder().encode(JSON.stringify({ approvalToken: token, approved: true, datasetId }))
      .length > 4096
  )
    throw new Error('Approval exceeds the request size limit');
  return token;
}

/** Metadata supplied to this validator must be read from the authorized dataset. */
export function verifyGenericApprovalV2(
  context: SigningContext,
  token: string,
  authorizedDatasetId: string,
  columns: GenericColumn[],
) {
  try {
    if (token.length > 3500) throw new Error('Invalid token');
    const parts = token.split('.');
    if (parts.length !== 2) throw new Error('Invalid token');
    const expected = signature(context, parts[0]);
    const actual = Buffer.from(parts[1], 'base64url');
    if (
      actual.length !== expected.length ||
      actual.toString('base64url') !== parts[1] ||
      !timingSafeEqual(actual, expected)
    )
      throw new Error('Invalid token');
    const decoded = Buffer.from(parts[0], 'base64url');
    if (decoded.toString('base64url') !== parts[0]) throw new Error('Invalid token');
    const value = payloadSchema.parse(JSON.parse(decoded.toString('utf8')));
    if (value.expires <= Date.now() || value.datasetId !== authorizedDatasetId)
      throw new Error('Expired token or dataset mismatch');
    return { ...value, plan: validateGenericPlanV2(value.plan, columns) };
  } catch {
    throw new WorkflowError(
      400,
      'INVALID_APPROVAL',
      'This plan is invalid or expired. Prepare it again.',
    );
  }
}
