'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';

const credentialsSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
});

export async function signIn(formData: FormData) {
  const credentials = credentialsSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!credentials.success) redirect('/sign-in?error=invalid');
  if (getSupabaseConfig().status !== 'configured') redirect('/sign-in?error=unavailable');

  let authenticated = false;
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword(credentials.data);
    authenticated = !error;
  } catch {
    redirect('/sign-in?error=unavailable');
  }
  if (!authenticated) redirect('/sign-in?error=invalid');
  redirect('/');
}

export async function signOut() {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut();
    if (error) redirect('/sign-in?error=unavailable');
  } catch {
    redirect('/sign-in?error=unavailable');
  }
  redirect('/sign-in');
}
