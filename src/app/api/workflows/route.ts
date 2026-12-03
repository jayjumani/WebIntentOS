import { z } from 'zod';
import { apiSuccess } from '@/lib/api-response';
import { interpretIntent } from '@/lib/intents/interpret';
import { getBusinessClock } from '@/lib/validation/business-clock';
import { actionRegistry } from '@/lib/workflows/actions';
import { objectiveSchema, verifyDetail } from '@/lib/workflows/contracts';
import { boundedJson, failure } from '@/lib/workflows/http';
import { actorContext, callRpc, hashKey, WorkflowError } from '@/lib/workflows/server';

const begunSchema = z.object({
  workflowId: z.uuid(),
  status: z.string(),
  claimToken: z.uuid().nullable(),
  question: z.string().nullable(),
});

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const input = objectiveSchema.parse(await boundedJson(request));
    const key = request.headers.get('Idempotency-Key');
    if (!key || !/^[A-Za-z0-9._~-]{16,128}$/.test(key))
      throw new WorkflowError(400, 'VALIDATION_ERROR', 'A valid request key is required.');
    const context = await actorContext(true);
    const intent = interpretIntent(input);
    const clock = getBusinessClock({
      mode: process.env.WEBINTENTOS_CLOCK_MODE,
      demoDate: process.env.WEBINTENTOS_DEMO_DATE,
    });
    const begunResponse = begunSchema.safeParse(
      await callRpc(context, 'wi_begin', {
        key_hash: hashKey(key),
        request_text: input.text,
        intent_kind: intent.kind,
        question: intent.kind === 'needs_clarification' ? intent.question : null,
        business_date: clock.businessDate,
        clock_mode: clock.mode,
        correlation,
      }),
    );
    if (!begunResponse.success) throw new Error('Invalid workflow response');
    const begun = begunResponse.data;
    if (begun.claimToken) {
      const detail = await actionRegistry['orders.find_with_pending_payments'](context, {
        workflowId: begun.workflowId,
        claim: begun.claimToken,
        correlation,
      });
      return apiSuccess(detail, 200, correlation);
    }
    const detail = verifyDetail(
      await callRpc(context, 'wi_detail', {
        workflow: begun.workflowId,
        correlation,
        cursor_token: null,
      }),
    );
    return apiSuccess(detail, 200, correlation);
  } catch (error) {
    return failure(error, correlation);
  }
}
