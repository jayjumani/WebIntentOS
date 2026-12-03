import { afterEach, describe, expect, it, vi } from 'vitest';
import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { register } from '@/app/register/actions';
import { GET } from '@/app/auth/confirm/route';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/validation/supabase-env', () => ({
  getSupabaseConfig: () => ({
    status: 'configured',
    config: { url: 'https://example.invalid', publishableKey: 'synthetic-publishable' },
  }),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('registration and confirmation route boundaries', () => {
  it('does not call Auth signup or create a state cookie when provisioning is not ready', async () => {
    vi.mocked(createClient).mockReturnValueOnce({
      rpc: () => ({ abortSignal: async () => ({ data: false, error: null }) }),
    } as never);
    vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-secret-value-not-real');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const form = new FormData();
    form.set('email', 'person@example.invalid');
    form.set('password', 'synthetic-password');
    form.set('confirmPassword', 'synthetic-password');
    expect(await register({ status: 'idle' }, form)).toEqual({ status: 'unavailable' });
    expect(createClient).toHaveBeenCalledOnce();
    expect(cookies).not.toHaveBeenCalled();
    warning.mockRestore();
  });

  it('creates an HttpOnly browser state, puts it in signup metadata and never persists the signup session', async () => {
    const set = vi.fn();
    vi.mocked(cookies).mockResolvedValue({ get: vi.fn(), set } as never);
    const signup = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient)
      .mockReturnValueOnce({
        rpc: () => ({ abortSignal: async () => ({ data: true, error: null }) }),
      } as never)
      .mockReturnValueOnce({ auth: { signUp: signup } } as never);
    vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-secret-value-not-real');
    const form = new FormData();
    form.set('email', 'person@example.invalid');
    form.set('password', 'synthetic-password');
    form.set('confirmPassword', 'synthetic-password');
    expect(await register({ status: 'idle' }, form)).toEqual({ status: 'check_email' });
    const [name, state, options] = set.mock.calls[0];
    expect(name).toBe('wi_signup_state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 3600 });
    expect(signup).toHaveBeenCalledWith(
      expect.objectContaining({ options: { data: { confirmation_state: state } } }),
    );
    expect(vi.mocked(createClient).mock.calls[1][2]).toMatchObject({
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  it('requires the initiating browser state before exchanging the token and clears it on success', async () => {
    const state = 'a'.repeat(43);
    const remove = vi.fn();
    vi.mocked(cookies).mockResolvedValue({
      get: () => ({ value: state }),
      delete: remove,
    } as never);
    const verifyOtp = vi.fn().mockResolvedValue({ data: { session: {} }, error: null });
    vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { verifyOtp } } as never);
    const response = await GET(
      new Request(
        `https://site.invalid/auth/confirm?token_hash=${'f'.repeat(64)}&type=email&state=${state}`,
      ),
    );
    expect(response.headers.get('location')).toBe('/sign-in?confirmation=success');
    expect(verifyOtp).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith({ name: 'wi_signup_state', path: '/' });
    const rejected = await GET(
      new Request(
        `https://site.invalid/auth/confirm?token_hash=${'f'.repeat(64)}&type=email&state=${'b'.repeat(43)}`,
      ),
    );
    expect(rejected.headers.get('location')).toBe('/sign-in?confirmation=failed');
    expect(verifyOtp).toHaveBeenCalledOnce();
  });
});
