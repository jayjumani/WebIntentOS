import { describe, expect, it, vi } from 'vitest';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase/server';

vi.mock('server-only', () => ({}));
vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/validation/supabase-env', () => ({
  getSupabaseConfig: () => ({
    status: 'configured',
    config: { url: 'http://127.0.0.1:55421', publishableKey: 'synthetic' },
  }),
}));

describe('Supabase server cookie adapter', () => {
  it('reads and writes session cookies through the Next.js cookie store', async () => {
    const set = vi.fn();
    const getAll = vi.fn().mockReturnValue([{ name: 'synthetic', value: 'session' }]);
    vi.mocked(cookies).mockResolvedValue({ set, getAll } as never);
    await createSupabaseServerClient();
    const options = vi.mocked(createServerClient).mock.calls[0][2] as unknown as {
      cookies: { getAll: () => unknown; setAll: (values: unknown[]) => void };
    };
    expect(options.cookies.getAll()).toEqual([{ name: 'synthetic', value: 'session' }]);
    options.cookies.setAll([
      { name: 'synthetic', value: 'session', options: { path: '/', sameSite: 'lax' } },
    ]);
    expect(set).toHaveBeenCalledWith('synthetic', 'session', { path: '/', sameSite: 'lax' });
  });
});
