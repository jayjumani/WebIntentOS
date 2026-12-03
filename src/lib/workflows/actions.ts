import 'server-only';
import { z } from 'zod';
import { callRpc, type Context } from './server';
import { verifyDetail } from './contracts';

const actionInput = z.strictObject({
  workflowId: z.uuid(),
  claim: z.uuid(),
  correlation: z.uuid(),
});

// Registry contains one fixed backend handler; interpreted text cannot add code or SQL.
export const actionRegistry = {
  'orders.find_with_pending_payments': async (
    context: Context,
    input: z.infer<typeof actionInput>,
  ) => {
    const { workflowId, claim, correlation } = actionInput.parse(input);
    await callRpc(context, 'wi_start', { workflow: workflowId, claim, correlation });
    await callRpc(context, 'wi_execute', { workflow: workflowId, claim, correlation });
    return verifyDetail(
      await callRpc(context, 'wi_detail', {
        workflow: workflowId,
        correlation,
        cursor_token: null,
      }),
    );
  },
} as const;
