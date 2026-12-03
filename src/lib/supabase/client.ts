'use client';

import { createBrowserClient } from '@supabase/ssr';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

export function createSupabaseBrowserClient() {
  const result = getSupabaseConfig();
  if (result.status !== 'configured')
    throw new Error('Supabase public configuration is unavailable.');
  return createBrowserClient(result.config.url, result.config.publishableKey);
}
