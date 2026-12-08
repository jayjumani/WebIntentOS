'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

const credentialsSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
});

const safeAuthCodes = new Set([
  'invalid_credentials',
  'email_not_confirmed',
  'user_banned',
  'over_request_rate_limit',
  'request_timeout',
  'unexpected_failure',
  'validation_failed',
  'email_provider_disabled',
  'bad_jwt',
  'no_authorization',
  'invalid_api_key',
  'email_address_invalid',
]);

function reportAuthFailure(error: { code?: string; status?: number } | null, stage: string) {
  const code = error?.code && safeAuthCodes.has(error.code) ? error.code : 'unclassified';
  const status =
    Number.isInteger(error?.status) && error!.status! >= 100 && error!.status! <= 599
      ? error!.status
      : null;
  // Never log raw provider messages, credentials, cookies, or tokens.
  console.warn('Supabase authentication failed', { stage, code, status });
  return code;
}

export async function signIn(formData: FormData) {
  const credentials = credentialsSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!credentials.success) redirect('/sign-in?error=invalid');
  if (getSupabaseConfig().status !== 'configured') redirect('/sign-in?error=unavailable');

  let failure: 'invalid' | 'unavailable' | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword(credentials.data);
    if (error) {
      const code = reportAuthFailure(error, 'password_sign_in');
      failure = ['invalid_credentials', 'email_not_confirmed', 'user_banned'].includes(code)
        ? 'invalid'
        : 'unavailable';
    } else if (!data.session || !data.user) {
      reportAuthFailure(null, 'missing_session');
      failure = 'unavailable';
    }
  } catch {
    reportAuthFailure(null, 'client_or_cookie_error');
    failure = 'unavailable';
  }
  if (failure) redirect(`/sign-in?error=${failure}`);
  redirect('/');
}

export async function signOut() {
  let failed = false;
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut();
    if (error) {
      reportAuthFailure(error, 'sign_out');
      failed = true;
    }
  } catch {
    reportAuthFailure(null, 'sign_out_exception');
    failed = true;
  }
  if (failed) redirect('/sign-in?error=unavailable');
  redirect('/sign-in');
}
