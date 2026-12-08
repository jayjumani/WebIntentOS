import { apiSuccess } from '@/lib/api-response';
import { questionSchema } from '@/lib/intent-planning/contracts';
import { interpretQuestion } from '@/lib/intent-planning/interpret';
import { configuredProvider } from '@/lib/intent-planning/provider';
import { requireAnalyticsAccess } from '@/lib/analytics/server';
import { issueApproval, verifyApproval } from '@/lib/commerce-workflows/approval';
import { getBusinessClock } from '@/lib/validation/business-clock';
import { actorContext } from '@/lib/workflows/server';
import { boundedJson, failure } from '@/lib/workflows/http';

export async function POST(request: Request) {
  const correlation = crypto.randomUUID();
  try {
    const { question } = questionSchema.parse(await boundedJson(request));
    const context = await actorContext();
    requireAnalyticsAccess(context);
    const clock = getBusinessClock({
      mode: process.env.WEBINTENTOS_CLOCK_MODE,
      demoDate: process.env.WEBINTENTOS_DEMO_DATE,
    });
    const plan = await interpretQuestion(question, clock.businessDate, configuredProvider());
    const approvalToken = plan.status === 'ready' ? issueApproval(context, plan, clock.mode) : null;
    return apiSuccess(
      approvalToken
        ? { ...plan, approvalToken, recoveryId: verifyApproval(context, approvalToken).nonce }
        : plan,
      200,
      correlation,
    );
  } catch (error) {
    return failure(error, correlation);
  }
}
