import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

export class WorkflowError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const membershipSchema = z.object({
  workspace_id: z.uuid(),
  role: z.enum(['admin', 'analyst', 'viewer']),
});
const permissionSchema = z.object({ permission: z.string() });

export async function actorContext(execute = false) {
  const config = getSupabaseConfig();
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (config.status !== 'configured' || !secret || secret.length < 20) {
    throw new WorkflowError(503, 'UNAVAILABLE', 'The workspace service is not configured.');
  }
  const supabase = await createSupabaseServerClient();
  const { data: userData, error: authError } = await supabase.auth.getUser();
  if (authError && authError.name !== 'AuthSessionMissingError' && authError.status !== 401)
    throw new WorkflowError(503, 'UNAVAILABLE', 'Authentication is currently unavailable.');
  if (authError || !userData.user)
    throw new WorkflowError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  const actor = userData.user.id;
  const { data: membershipData, error: membershipError } = await supabase
    .from('workspace_memberships')
    .select('workspace_id,role')
    .eq('user_id', actor)
    .eq('status', 'active')
    .limit(2)
    .abortSignal(AbortSignal.timeout(2000));
  if (membershipError)
    throw new WorkflowError(503, 'UNAVAILABLE', 'Workspace authorization is unavailable.');
  const memberships = z.array(membershipSchema).parse(membershipData);
  if (memberships.length !== 1)
    throw new WorkflowError(403, 'FORBIDDEN', 'An active workspace is required.');
  const membership = memberships[0];
  const { data: grantsData, error: grantsError } = await supabase
    .from('workspace_permissions')
    .select('permission')
    .eq('workspace_id', membership.workspace_id)
    .eq('user_id', actor)
    .abortSignal(AbortSignal.timeout(2000));
  if (grantsError)
    throw new WorkflowError(503, 'UNAVAILABLE', 'Workspace authorization is unavailable.');
  const permissions = new Set(
    z
      .array(permissionSchema)
      .parse(grantsData)
      .map((item) => item.permission),
  );
  if (
    execute &&
    (membership.role === 'viewer' ||
      !['intent.execute.read', 'orders.read', 'payments.read'].every((grant) =>
        permissions.has(grant),
      ))
  ) {
    throw new WorkflowError(403, 'FORBIDDEN', 'You do not have permission to run this request.');
  }
  return {
    actor,
    workspace: membership.workspace_id,
    role: membership.role,
    permissions,
    secret,
    service: createClient(config.config.url, secret, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  };
}

export type Context = Awaited<ReturnType<typeof actorContext>>;
export async function callRpc(
  context: Context,
  name:
    | 'wi_begin'
    | 'wi_start'
    | 'wi_execute'
    | 'wi_detail'
    | 'wi_history'
    | 'wi_commerce_history'
    | 'wi_commerce_detail'
    | 'wi_commerce_reconcile'
    | 'wi_generic_workflow_detail'
    | 'wi_generic_workflow_detail_v2',
  params: Record<string, unknown>,
) {
  const { data, error } = await context.service
    .rpc(name, { actor: context.actor, ...params })
    .abortSignal(AbortSignal.timeout(2000));
  if (error) {
    const mapping: Record<string, [number, string, string]> = {
      FORBIDDEN: [403, 'FORBIDDEN', 'You do not have permission for this request.'],
      NOT_FOUND: [404, 'NOT_FOUND', 'The execution was not found.'],
      INVALID_CURSOR: [400, 'INVALID_CURSOR', 'This results page is no longer available.'],
      INVALID_INPUT: [400, 'VALIDATION_ERROR', 'Check the request and try again.'],
      IDEMPOTENCY_CONFLICT: [
        409,
        'IDEMPOTENCY_CONFLICT',
        'This request key was already used for a different request.',
      ],
      CLAIM_EXPIRED: [
        409,
        'CLAIM_EXPIRED',
        'This execution expired. Check its history before starting another.',
      ],
      RATE_LIMITED: [429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'],
      WORKSPACE_UNAVAILABLE: [403, 'FORBIDDEN', 'An active workspace is required.'],
    };
    const match = mapping[error.message];
    if (match) throw new WorkflowError(...match);
    throw new WorkflowError(
      503,
      'DEPENDENCY_ERROR',
      'The service could not complete the request. Check execution history before retrying.',
    );
  }
  return data as unknown;
}

export function hashKey(key: string) {
  return createHash('sha256').update(key).digest('hex');
}
