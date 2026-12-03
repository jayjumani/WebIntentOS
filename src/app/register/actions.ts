'use server';

import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { CONFIRMATION_COOKIE } from '@/lib/auth-confirmation';
import { registerAccount, type RegistrationState } from '@/lib/registration';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

export async function register(_previous: RegistrationState, formData: FormData) {
  return registerAccount(
    {
      email: formData.get('email'),
      password: formData.get('password'),
      confirmPassword: formData.get('confirmPassword'),
    },
    {
      ready: async () => {
        const config = getSupabaseConfig();
        const secret = process.env.SUPABASE_SECRET_KEY;
        if (config.status !== 'configured' || !secret || secret.length < 20) return false;
        const service = createClient(config.config.url, secret, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        const { data, error } = await service
          .rpc('wi_registration_ready')
          .abortSignal(AbortSignal.timeout(2000));
        return !error && data === true;
      },
      signUp: async (credentials) => {
        const config = getSupabaseConfig();
        if (config.status !== 'configured') return false;
        // Never persist a session here: it could reveal a duplicate when confirmation is disabled.
        const supabase = createClient(config.config.url, config.config.publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        const store = await cookies();
        const previousState = store.get(CONFIRMATION_COOKIE)?.value;
        const state =
          previousState && /^[A-Za-z0-9_-]{43}$/.test(previousState)
            ? previousState
            : randomBytes(32).toString('base64url');
        store.set(CONFIRMATION_COOKIE, state, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge: 60 * 60,
        });
        const { error } = await supabase.auth.signUp({
          ...credentials,
          options: { data: { confirmation_state: state } },
        });
        return !error;
      },
    },
  );
}
