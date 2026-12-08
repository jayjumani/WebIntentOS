import { afterEach, describe, expect, it, vi } from 'vitest';
import { cookies } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase/server';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/validation/supabase-env', () => ({
  getSupabaseConfig: () => ({
    status: 'configured',
    config: { url: 'http://127.0.0.1:55421', publishableKey: 'sb_publishable_synthetic' },
  }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Supabase SSR session persistence with a synthetic Auth service', () => {
  it('persists a signed-in session across server clients and removes it on sign-out', async () => {
    const jar = new Map<string, string>();
    vi.mocked(cookies).mockResolvedValue({
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string) => (value ? jar.set(name, value) : jar.delete(name)),
    } as never);
    const user = {
      id: '50000000-0000-4000-8000-000000000001',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'person@example.invalid',
      created_at: '2026-01-01T00:00:00Z',
    };
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.synthetic`;
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname.endsWith('/token'))
        return Response.json({
          access_token: token,
          refresh_token: 'synthetic',
          expires_in: 3600,
          token_type: 'bearer',
          user,
        });
      if (url.pathname.endsWith('/user')) return Response.json(user);
      if (url.pathname.endsWith('/logout')) return new Response(null, { status: 204 });
      throw new Error(`Unexpected synthetic Auth request: ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetcher);
    const initial = await createSupabaseServerClient();
    const login = await initial.auth.signInWithPassword({
      email: user.email,
      password: 'synthetic-password',
    });
    expect(login.error).toBeNull();
    expect(jar.size).toBeGreaterThan(0);
    const nextRequest = await createSupabaseServerClient();
    expect((await nextRequest.auth.getUser()).data.user?.id).toBe(user.id);
    expect((await nextRequest.auth.signOut()).error).toBeNull();
    expect(jar.size).toBe(0);
    const afterLogout = await createSupabaseServerClient();
    expect((await afterLogout.auth.getUser()).data.user).toBeNull();
  });
});
