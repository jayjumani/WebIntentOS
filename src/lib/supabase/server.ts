import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

// Use from a Route Handler or Server Action where refreshed cookies can be written.
export async function createSupabaseServerClient() {
  const result = getSupabaseConfig();
  if (result.status !== 'configured')
    throw new Error('Supabase public configuration is unavailable.');
  const store = await cookies();
  return createServerClient(result.config.url, result.config.publishableKey, {
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(values) {
        values.forEach(({ name, value, options }) => store.set(name, value, options));
      },
    },
  });
}
