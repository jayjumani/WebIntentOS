import { cookies } from 'next/headers';
import { CONFIRMATION_COOKIE, confirmationResponse } from '@/lib/auth-confirmation';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function GET(request: Request) {
  const store = await cookies();
  const response = await confirmationResponse(
    request,
    createSupabaseServerClient,
    store.get(CONFIRMATION_COOKIE)?.value,
  );
  if (response.headers.get('location') === '/sign-in?confirmation=success') {
    store.delete({ name: CONFIRMATION_COOKIE, path: '/' });
  }
  return response;
}
