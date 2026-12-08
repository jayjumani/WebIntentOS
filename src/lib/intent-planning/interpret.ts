import 'server-only';
import { questionSchema, validatePlan } from './contracts';
import { type IntentProvider } from './provider';
import { WorkflowError } from '@/lib/workflows/server';

export async function interpretQuestion(
  question: string,
  businessDate: string,
  provider: IntentProvider,
) {
  const input = questionSchema.parse({ question }).question;
  const proposed = await provider.propose(input, businessDate);
  try {
    return validatePlan(input, businessDate, proposed);
  } catch {
    throw new WorkflowError(
      502,
      'INVALID_PROVIDER_RESPONSE',
      'The proposed plan could not be validated.',
    );
  }
}
