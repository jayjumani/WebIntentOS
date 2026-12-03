import { describe, expect, it, vi } from 'vitest';
import { registerAccount } from '../../src/lib/registration';

const valid = {
  email: 'person@example.invalid',
  password: 'example-password',
  confirmPassword: 'example-password',
};

describe('registration', () => {
  it('validates input and matching passwords before any Auth call', async () => {
    const ready = vi.fn().mockResolvedValue(true);
    const signUp = vi.fn().mockResolvedValue(true);
    for (const input of [
      { ...valid, email: 'invalid' },
      { ...valid, password: 'short', confirmPassword: 'short' },
      { ...valid, confirmPassword: 'different' },
      { ...valid, password: '😀'.repeat(19), confirmPassword: '😀'.repeat(19) },
    ]) {
      expect(await registerAccount(input, { ready, signUp })).toEqual({ status: 'invalid' });
    }
    expect(ready).not.toHaveBeenCalled();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('never creates an Auth account when provisioning is unavailable', async () => {
    const signUp = vi.fn();
    expect(await registerAccount(valid, { ready: async () => false, signUp })).toEqual({
      status: 'unavailable',
    });
    expect(signUp).not.toHaveBeenCalled();
  });

  it('uses the same safe success for new or privacy-preserving duplicate responses', async () => {
    const signUp = vi.fn().mockResolvedValue(true);
    expect(await registerAccount(valid, { ready: async () => true, signUp })).toEqual({
      status: 'check_email',
    });
    expect(signUp).toHaveBeenCalledWith({ email: valid.email, password: valid.password });
    expect(await registerAccount(valid, { ready: async () => true, signUp })).toEqual({
      status: 'check_email',
    });
  });

  it('returns the same public status for duplicate errors and uncertain provider outcomes', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const signUp of [
      async () => false,
      async () => {
        throw new Error('private provider details');
      },
    ]) {
      expect(await registerAccount(valid, { ready: async () => true, signUp })).toEqual({
        status: 'check_email',
      });
    }
    expect(warning).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private provider details');
    expect(JSON.stringify(warning.mock.calls)).not.toContain(valid.email);
    expect(JSON.stringify(warning.mock.calls)).not.toContain(valid.password);
    warning.mockRestore();
  });
});
