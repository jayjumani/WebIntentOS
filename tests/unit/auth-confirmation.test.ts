import { describe, expect, it, vi } from 'vitest';
import { confirmEmail, confirmationResponse } from '../../src/lib/auth-confirmation';

const hash = '0123456789abcdef'.repeat(4);
const state = 'a'.repeat(43);

describe('email confirmation', () => {
  it('exchanges a valid email token using the cookie-backed client', async () => {
    const verifyOtp = vi
      .fn()
      .mockResolvedValue({ data: { session: { synthetic: true } }, error: null });
    expect(
      await confirmEmail(
        new URLSearchParams({ token_hash: hash, type: 'email', state }),
        async () => ({
          auth: { verifyOtp },
        }),
        state,
      ),
    ).toBe(true);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: hash, type: 'email' });
  });

  it('rejects malformed tokens, duplicates, unexpected parameters and redirects before exchange', async () => {
    const client = vi.fn();
    for (const query of [
      '',
      `token_hash=${hash}&type=recovery&state=${state}`,
      `token_hash=bad&type=email&state=${state}`,
      `token_hash=${hash}&type=email&type=email&state=${state}`,
      `token_hash=${hash}&type=email&state=${state}&next=https%3A%2F%2Fevil.invalid`,
      `token_hash=${hash}&type=email&state=${state}&next=%2F%2Fevil.invalid`,
      `code=${hash}`,
      `token_hash=${hash}&type=email&state=${state}&unexpected=x`,
      `token_hash=${hash}&type=email`,
      `token_hash=${hash}&type=email&state=${state}&state=${state}`,
    ]) {
      expect(await confirmEmail(new URLSearchParams(query), client, state)).toBe(false);
    }
    const valid = new URLSearchParams({ token_hash: hash, type: 'email', state });
    expect(await confirmEmail(valid, client, undefined)).toBe(false);
    expect(await confirmEmail(valid, client, 'b'.repeat(43))).toBe(false);
    expect(client).not.toHaveBeenCalled();
  });

  it('rejects expired or invalid links, missing sessions and provider failures', async () => {
    const params = new URLSearchParams({ token_hash: hash, type: 'email', state });
    for (const response of [
      { data: { session: null }, error: null },
      { data: { session: null }, error: { message: 'expired' } },
    ]) {
      expect(
        await confirmEmail(
          params,
          async () => ({ auth: { verifyOtp: async () => response } }),
          state,
        ),
      ).toBe(false);
    }
    expect(
      await confirmEmail(
        params,
        async () => {
          throw new Error('private');
        },
        state,
      ),
    ).toBe(false);
  });

  it('uses fixed relative redirects without echoing tokens or attacker-controlled destinations', async () => {
    const client = async () => ({
      auth: { verifyOtp: async () => ({ data: { session: {} }, error: null }) },
    });
    const success = await confirmationResponse(
      new Request(`https://site.invalid/auth/confirm?token_hash=${hash}&type=email&state=${state}`),
      client,
      state,
    );
    expect(success.status).toBe(303);
    expect(success.headers.get('location')).toBe('/sign-in?confirmation=success');
    expect(success.headers.get('cache-control')).toBe('no-store');
    expect(success.headers.get('referrer-policy')).toBe('no-referrer');
    const failure = await confirmationResponse(
      new Request(
        `https://site.invalid/auth/confirm?token_hash=${hash}&type=email&state=${state}&next=//evil.invalid`,
      ),
      client,
      state,
    );
    expect(failure.headers.get('location')).toBe('/sign-in?confirmation=failed');
    expect(JSON.stringify([...failure.headers])).not.toContain(hash);
    expect(JSON.stringify([...failure.headers])).not.toContain('evil.invalid');
  });
});
