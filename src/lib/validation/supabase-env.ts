import { z } from 'zod';

const publicConfigSchema = z.object({
  url: z.url().refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    if (url.username || url.password) return false;
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    );
  }),
  publishableKey: z
    .string()
    .startsWith('sb_publishable_')
    .min('sb_publishable_'.length + 1),
});

export type SupabasePublicConfig = z.infer<typeof publicConfigSchema>;

export function parseSupabaseConfig(url?: string, publishableKey?: string) {
  if (!url && !publishableKey) return { status: 'not_configured' } as const;
  const result = publicConfigSchema.safeParse({ url, publishableKey });
  if (!result.success) return { status: 'invalid' } as const;
  return { status: 'configured', config: result.data } as const;
}

export function getSupabaseConfig() {
  return parseSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
