import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signIn, signOut } from '@/app/sign-in/actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';

vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
vi.mock('@/lib/validation/supabase-env', () => ({
  getSupabaseConfig: () => ({ status: 'configured' }),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));

const credentials = () => {
  const form = new FormData();
  form.set('email', 'person@example.invalid');
  form.set('password', 'synthetic-password');
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('sign-in server actions', () => {
  it('sends the submitted credentials to Supabase and redirects after a session is returned', async () => {
    const password = vi.fn().mockResolvedValue({
      data: { user: { id: 'u' }, session: { access_token: 'synthetic' } },
      error: null,
    });
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: { signInWithPassword: password },
    } as never);
    await expect(signIn(credentials())).rejects.toThrow('REDIRECT /');
    expect(password).toHaveBeenCalledWith({
      email: 'person@example.invalid',
      password: 'synthetic-password',
    });
  });
  it('rejects invalid input before creating an Auth client', async () => {
    const form = credentials();
    form.set('email', 'invalid');
    await expect(signIn(form)).rejects.toThrow('REDIRECT /sign-in?error=invalid');
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it('keeps invalid-credential messages safe while logging only an allowlisted code and status', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        signInWithPassword: async () => ({
          data: {},
          error: { code: 'invalid_credentials', status: 400, message: 'private provider detail' },
        }),
      },
    } as never);
    await expect(signIn(credentials())).rejects.toThrow('REDIRECT /sign-in?error=invalid');
    expect(warning).toHaveBeenCalledWith('Supabase authentication failed', {
      stage: 'password_sign_in',
      code: 'invalid_credentials',
      status: 400,
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private provider detail');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('synthetic-password');
  });
  it('does not misreport service, malformed session or cookie failures as invalid credentials', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const value of [
      { data: {}, error: { code: 'unexpected_failure', status: 503 } },
      { data: { user: null, session: null }, error: null },
    ]) {
      vi.mocked(createSupabaseServerClient).mockResolvedValueOnce({
        auth: { signInWithPassword: async () => value },
      } as never);
      await expect(signIn(credentials())).rejects.toThrow('REDIRECT /sign-in?error=unavailable');
    }
    vi.mocked(createSupabaseServerClient).mockRejectedValueOnce(new Error('secret cookie details'));
    await expect(signIn(credentials())).rejects.toThrow('REDIRECT /sign-in?error=unavailable');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('secret cookie details');
  });
  it('does not print untrusted provider codes or messages', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        signInWithPassword: async () => ({
          data: {},
          error: { code: 'synthetic-password', status: 401, message: 'private provider detail' },
        }),
      },
    } as never);
    await expect(signIn(credentials())).rejects.toThrow('REDIRECT /sign-in?error=unavailable');
    expect(warning).toHaveBeenCalledWith('Supabase authentication failed', {
      stage: 'password_sign_in',
      code: 'unclassified',
      status: 401,
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('synthetic-password');
  });
  it('signs out and redirects without exposing a provider error', async () => {
    const logout = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { signOut: logout } } as never);
    await expect(signOut()).rejects.toThrow('REDIRECT /sign-in');
    expect(logout).toHaveBeenCalledOnce();
  });
  it('reports sign-out service failure without leaking provider messages', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        signOut: async () => ({
          error: { code: 'unexpected_failure', status: 503, message: 'private provider detail' },
        }),
      },
    } as never);
    await expect(signOut()).rejects.toThrow('REDIRECT /sign-in?error=unavailable');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private provider detail');
  });
});
